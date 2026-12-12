package com.couple.taskmanager.config;

import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class SecurityConfigTest {

    @Test
    void allowsValidDeployKeyAndTrimsWhitespace() {
        assertTrue(SecurityConfig.isVersionUpdateAuthorized(null, "secret-123", "secret-123"));
        assertTrue(SecurityConfig.isVersionUpdateAuthorized(null, " secret-123\n", "secret-123 "));
    }

    @Test
    void rejectsMissingOrMismatchedDeployKeyWithoutAdmin() {
        assertFalse(SecurityConfig.isVersionUpdateAuthorized(null, "wrong", "secret-123"));
        assertFalse(SecurityConfig.isVersionUpdateAuthorized(null, "", ""));
        assertFalse(SecurityConfig.isVersionUpdateAuthorized(null, "secret-123", "   "));
        assertFalse(SecurityConfig.isVersionUpdateAuthorized(null, null, "secret-123"));
    }

    @Test
    void allowsBothAdminAndRoleAdminAuthorities() {
        var adminAuth = new UsernamePasswordAuthenticationToken(
                "admin@test.com", null, List.of(new SimpleGrantedAuthority("ADMIN")));
        var roleAdminAuth = new UsernamePasswordAuthenticationToken(
                "admin@test.com", null, List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        var userAuth = new UsernamePasswordAuthenticationToken(
                "user@test.com", null, List.of(new SimpleGrantedAuthority("USER")));

        assertTrue(SecurityConfig.isVersionUpdateAuthorized(adminAuth, null, ""));
        assertTrue(SecurityConfig.isVersionUpdateAuthorized(roleAdminAuth, null, ""));
        assertFalse(SecurityConfig.isVersionUpdateAuthorized(userAuth, null, "secret-123"));
    }
}
