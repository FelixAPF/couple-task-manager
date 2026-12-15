package com.couple.taskmanager.model.dto.admin;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class AdminGeminiMonitorDto {
    private long totalRequests;
    private long successCount;
    private long errorCount;
    private long requestsLast24h;
    private long totalTokens;
    private long promptTokens;
    private long candidatesTokens;
    private long tokensLast24h;
    private List<UserUsageSummary> userSummaries;
    private List<GeminiRequestLogItem> logs;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class UserUsageSummary {
        private Long userId;
        private String userName;
        private String userEmail;
        private long requestCount;
        private long totalTokens;
        private Instant lastRequestAt;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class GeminiRequestLogItem {
        private Long id;
        private Instant createdAt;
        private Long userId;
        private String userName;
        private String userEmail;
        private String householdName;
        private String feature;
        private String modelName;
        private String promptSummary;
        private Integer promptTokens;
        private Integer candidatesTokens;
        private Integer totalTokens;
        private Integer httpStatus;
        private boolean success;
        private Long durationMs;
        private String errorMessage;
    }
}
