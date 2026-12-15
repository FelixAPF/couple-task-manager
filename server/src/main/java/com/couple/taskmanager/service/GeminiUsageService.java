package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.GeminiRequestLog;
import com.couple.taskmanager.model.dto.admin.AdminGeminiMonitorDto;
import com.couple.taskmanager.repository.GeminiRequestLogRepository;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Persists and aggregates Google Gemini API requests (caller, timestamp, feature, token cost, and status)
 * so admins can audit actual token-consuming Gemini calls.
 */
@Service
public class GeminiUsageService {

    private static final Pattern MODEL_IN_URL_PATTERN = Pattern.compile("/models/([^/:?]+)");

    private final GeminiRequestLogRepository logRepository;

    public GeminiUsageService(GeminiRequestLogRepository logRepository) {
        this.logRepository = logRepository;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void recordRequest(
            String feature,
            String rawEndpointUrl,
            String promptSummary,
            JsonNode responseRoot,
            Integer httpStatus,
            boolean success,
            long durationMs,
            String errorMessage
    ) {
        try {
            CTMUser actor = resolveCurrentActor();
            GeminiRequestLog log = new GeminiRequestLog();
            log.setCreatedAt(Instant.now());

            if (actor != null) {
                log.setUserId(actor.getId());
                log.setUserName(truncate(actor.getName(), 160));
                log.setUserEmail(truncate(actor.getEmail(), 190));
                if (actor.getHousehold() != null) {
                    log.setHouseholdId(actor.getHousehold().getId());
                    log.setHouseholdName(truncate(actor.getHousehold().getName(), 160));
                }
            } else {
                log.setUserName("Système");
            }

            log.setFeature(truncate(feature != null && !feature.isBlank() ? feature : "GEMINI_API", 80));
            log.setEndpoint(sanitizeEndpoint(rawEndpointUrl));
            log.setPromptSummary(truncate(promptSummary, 255));
            log.setHttpStatus(httpStatus);
            log.setSuccess(success);
            log.setDurationMs(Math.max(0L, durationMs));
            log.setErrorMessage(truncate(errorMessage, 500));

            String modelName = extractModelFromUrl(rawEndpointUrl);
            int promptTokens = 0;
            int candidatesTokens = 0;
            int totalTokens = 0;

            if (responseRoot != null) {
                String responseModel = responseRoot.path("modelVersion").asText("").trim();
                if (!responseModel.isEmpty()) {
                    modelName = responseModel;
                }
                JsonNode usage = responseRoot.path("usageMetadata");
                if (!usage.isMissingNode() && !usage.isNull()) {
                    promptTokens = Math.max(0, usage.path("promptTokenCount").asInt(0));
                    candidatesTokens = Math.max(0, usage.path("candidatesTokenCount").asInt(0));
                    totalTokens = Math.max(0, usage.path("totalTokenCount").asInt(promptTokens + candidatesTokens));
                }
            }

            log.setModelName(truncate(modelName, 120));
            log.setPromptTokens(promptTokens);
            log.setCandidatesTokens(candidatesTokens);
            log.setTotalTokens(totalTokens);

            logRepository.save(log);
        } catch (Exception e) {
            System.err.println("Failed to persist Gemini request log: " + e.getMessage());
        }
    }

    @Transactional(readOnly = true)
    public AdminGeminiMonitorDto getMonitorSummary() {
        Instant since24h = Instant.now().minus(24, ChronoUnit.HOURS);

        long totalRequests = logRepository.count();
        long successCount = logRepository.countBySuccessTrue();
        long errorCount = Math.max(0L, totalRequests - successCount);
        long requestsLast24h = logRepository.countByCreatedAtAfter(since24h);
        long totalTokens = logRepository.sumTotalTokens();
        long promptTokens = logRepository.sumPromptTokens();
        long candidatesTokens = logRepository.sumCandidatesTokens();
        long tokensLast24h = logRepository.sumTotalTokensSince(since24h);

        List<AdminGeminiMonitorDto.UserUsageSummary> userSummaries = logRepository.summarizeUsageByUser().stream()
                .map(row -> new AdminGeminiMonitorDto.UserUsageSummary(
                        row[0] instanceof Number n ? n.longValue() : null,
                        row[1] != null ? row[1].toString() : "Système",
                        row[2] != null ? row[2].toString() : null,
                        row[3] instanceof Number n ? n.longValue() : 0L,
                        row[4] instanceof Number n ? n.longValue() : 0L,
                        row[5] instanceof Instant inst ? inst : null
                ))
                .toList();

        List<AdminGeminiMonitorDto.GeminiRequestLogItem> logs = logRepository.findTop200ByOrderByCreatedAtDesc().stream()
                .map(this::toLogItem)
                .toList();

        return new AdminGeminiMonitorDto(
                totalRequests,
                successCount,
                errorCount,
                requestsLast24h,
                totalTokens,
                promptTokens,
                candidatesTokens,
                tokensLast24h,
                userSummaries,
                logs
        );
    }

    private AdminGeminiMonitorDto.GeminiRequestLogItem toLogItem(GeminiRequestLog log) {
        return new AdminGeminiMonitorDto.GeminiRequestLogItem(
                log.getId(),
                log.getCreatedAt(),
                log.getUserId(),
                log.getUserName(),
                log.getUserEmail(),
                log.getHouseholdName(),
                log.getFeature(),
                log.getModelName(),
                log.getPromptSummary(),
                log.getPromptTokens(),
                log.getCandidatesTokens(),
                log.getTotalTokens(),
                log.getHttpStatus(),
                log.isSuccess(),
                log.getDurationMs(),
                log.getErrorMessage()
        );
    }

    protected CTMUser resolveCurrentActor() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth != null && auth.getPrincipal() instanceof CTMUser user) {
            return user;
        }
        return null;
    }

    protected String extractModelFromUrl(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return "gemini-unknown";
        }
        Matcher matcher = MODEL_IN_URL_PATTERN.matcher(rawUrl);
        if (matcher.find()) {
            return matcher.group(1);
        }
        return "gemini-api";
    }

    protected String sanitizeEndpoint(String rawUrl) {
        if (rawUrl == null || rawUrl.isBlank()) {
            return "";
        }
        try {
            URI uri = URI.create(rawUrl.trim());
            return truncate(uri.getPath(), 255);
        } catch (Exception e) {
            int q = rawUrl.indexOf('?');
            String stripped = q >= 0 ? rawUrl.substring(0, q) : rawUrl;
            return truncate(stripped, 255);
        }
    }

    private String truncate(String s, int maxLen) {
        if (s == null) return null;
        String trimmed = s.trim();
        return trimmed.length() <= maxLen ? trimmed : trimmed.substring(0, maxLen);
    }
}
