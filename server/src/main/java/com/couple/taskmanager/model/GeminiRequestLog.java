package com.couple.taskmanager.model;

import jakarta.persistence.*;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;

@Data
@NoArgsConstructor
@Entity
@Table(
        name = "gemini_request_logs",
        indexes = {
                @Index(name = "idx_gemini_log_created_at", columnList = "createdAt"),
                @Index(name = "idx_gemini_log_user_id", columnList = "userId")
        }
)
public class GeminiRequestLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private Instant createdAt;

    private Long userId;

    @Column(length = 160)
    private String userName;

    @Column(length = 190)
    private String userEmail;

    private Long householdId;

    @Column(length = 160)
    private String householdName;

    @Column(nullable = false, length = 80)
    private String feature;

    @Column(nullable = false, length = 120)
    private String modelName;

    @Column(length = 255)
    private String endpoint;

    @Column(length = 255)
    private String promptSummary;

    private Integer promptTokens = 0;

    private Integer candidatesTokens = 0;

    private Integer totalTokens = 0;

    private Integer httpStatus;

    private boolean success;

    private Long durationMs;

    @Column(length = 500)
    private String errorMessage;
}
