package com.couple.taskmanager.config;

import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import javax.sql.DataSource;
import java.sql.Connection;

/**
 * Drops the legacy single-column UNIQUE constraint on user_refresh_tokens(user_id)
 * so one user can maintain concurrent sessions across multiple devices (Android + Web).
 * Hibernate ddl-auto=update adds new indexes/columns but does not drop old unique constraints.
 */
@Component
public class RefreshTokenSchemaMigration {

    private final JdbcTemplate jdbcTemplate;
    private final DataSource dataSource;

    public RefreshTokenSchemaMigration(JdbcTemplate jdbcTemplate, DataSource dataSource) {
        this.jdbcTemplate = jdbcTemplate;
        this.dataSource = dataSource;
    }

    @EventListener(ApplicationReadyEvent.class)
    public void dropLegacySingleUserUniqueConstraint() {
        try (Connection conn = dataSource.getConnection()) {
            String product = conn.getMetaData().getDatabaseProductName();
            if (product == null || !product.toLowerCase().contains("postgresql")) {
                return;
            }
            String sql = """
                    DO $$
                    DECLARE
                        constraint_name text;
                    BEGIN
                        SELECT c.conname INTO constraint_name
                        FROM pg_constraint c
                        JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
                        WHERE c.conrelid = 'user_refresh_tokens'::regclass
                          AND c.contype = 'u'
                          AND array_length(c.conkey, 1) = 1
                          AND a.attname = 'user_id';
                        IF constraint_name IS NOT NULL THEN
                            EXECUTE 'ALTER TABLE user_refresh_tokens DROP CONSTRAINT ' || quote_ident(constraint_name);
                        END IF;
                    END $$;
                    """;
            jdbcTemplate.execute(sql);
        } catch (Exception ignored) {
            // Safe no-op if table/constraint doesn't exist yet
        }
    }
}
