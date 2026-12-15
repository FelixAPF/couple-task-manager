package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.GeminiRequestLog;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;

@Repository
public interface GeminiRequestLogRepository extends JpaRepository<GeminiRequestLog, Long> {

    List<GeminiRequestLog> findTop200ByOrderByCreatedAtDesc();

    long countBySuccessTrue();

    long countByCreatedAtAfter(Instant since);

    @Query("SELECT COALESCE(SUM(g.totalTokens), 0) FROM GeminiRequestLog g")
    long sumTotalTokens();

    @Query("SELECT COALESCE(SUM(g.promptTokens), 0) FROM GeminiRequestLog g")
    long sumPromptTokens();

    @Query("SELECT COALESCE(SUM(g.candidatesTokens), 0) FROM GeminiRequestLog g")
    long sumCandidatesTokens();

    @Query("SELECT COALESCE(SUM(g.totalTokens), 0) FROM GeminiRequestLog g WHERE g.createdAt >= :since")
    long sumTotalTokensSince(@Param("since") Instant since);

    @Query("""
            SELECT g.userId,
                   COALESCE(g.userName, g.userEmail, 'Système'),
                   g.userEmail,
                   COUNT(g),
                   COALESCE(SUM(g.totalTokens), 0),
                   MAX(g.createdAt)
            FROM GeminiRequestLog g
            GROUP BY g.userId, g.userName, g.userEmail
            ORDER BY COALESCE(SUM(g.totalTokens), 0) DESC, COUNT(g) DESC
            """)
    List<Object[]> summarizeUsageByUser();
}
