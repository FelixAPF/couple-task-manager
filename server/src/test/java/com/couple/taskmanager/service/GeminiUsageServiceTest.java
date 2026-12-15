package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.GeminiRequestLog;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.admin.AdminGeminiMonitorDto;
import com.couple.taskmanager.repository.GeminiRequestLogRepository;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

import java.time.Instant;
import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class GeminiUsageServiceTest {

    @Mock
    private GeminiRequestLogRepository logRepository;

    @InjectMocks
    private GeminiUsageService geminiUsageService;

    private final ObjectMapper objectMapper = new ObjectMapper();

    @AfterEach
    void clearSecurityContext() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void recordRequest_extractsActorModelTokensAndStripsApiKey() throws Exception {
        Household household = new Household();
        household.setId(2L);
        household.setName("Foyer Pelletier");

        CTMUser user = new CTMUser();
        user.setId(42L);
        user.setName("Felix");
        user.setEmail("felix@example.com");
        user.setHousehold(household);
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(user, null, Collections.emptyList())
        );

        JsonNode root = objectMapper.readTree("""
                {
                  "modelVersion": "gemini-3.1-flash-image-preview",
                  "usageMetadata": {
                    "promptTokenCount": 58,
                    "candidatesTokenCount": 1290,
                    "totalTokenCount": 1348
                  }
                }
                """);

        geminiUsageService.recordRequest(
                "RECIPE_SINGLE_IMAGE",
                "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent?key=SECRET123",
                "Saumon teriyaki",
                root,
                200,
                true,
                1420L,
                null
        );

        ArgumentCaptor<GeminiRequestLog> captor = ArgumentCaptor.forClass(GeminiRequestLog.class);
        verify(logRepository).save(captor.capture());

        GeminiRequestLog saved = captor.getValue();
        assertEquals(42L, saved.getUserId());
        assertEquals("Felix", saved.getUserName());
        assertEquals("felix@example.com", saved.getUserEmail());
        assertEquals("Foyer Pelletier", saved.getHouseholdName());
        assertEquals("RECIPE_SINGLE_IMAGE", saved.getFeature());
        assertEquals("gemini-3.1-flash-image-preview", saved.getModelName());
        assertEquals("/v1beta/models/gemini-3.1-flash-image-preview:generateContent", saved.getEndpoint());
        assertFalse(saved.getEndpoint().contains("SECRET123"));
        assertEquals("Saumon teriyaki", saved.getPromptSummary());
        assertEquals(58, saved.getPromptTokens());
        assertEquals(1290, saved.getCandidatesTokens());
        assertEquals(1348, saved.getTotalTokens());
        assertEquals(200, saved.getHttpStatus());
        assertTrue(saved.isSuccess());
        assertEquals(1420L, saved.getDurationMs());
    }

    @Test
    void getMonitorSummary_aggregatesCountersAndRecentLogs() {
        GeminiRequestLog log = new GeminiRequestLog();
        log.setId(9L);
        log.setCreatedAt(Instant.now());
        log.setUserId(42L);
        log.setUserName("Felix");
        log.setUserEmail("felix@example.com");
        log.setHouseholdName("Foyer Pelletier");
        log.setFeature("RECIPE_BULK_IMAGE");
        log.setModelName("gemini-3.1-flash-image-preview");
        log.setPromptSummary("Pâtes pesto");
        log.setPromptTokens(50);
        log.setCandidatesTokens(1200);
        log.setTotalTokens(1250);
        log.setHttpStatus(200);
        log.setSuccess(true);
        log.setDurationMs(950L);

        when(logRepository.count()).thenReturn(3L);
        when(logRepository.countBySuccessTrue()).thenReturn(2L);
        when(logRepository.countByCreatedAtAfter(any())).thenReturn(2L);
        when(logRepository.sumTotalTokens()).thenReturn(2500L);
        when(logRepository.sumPromptTokens()).thenReturn(100L);
        when(logRepository.sumCandidatesTokens()).thenReturn(2400L);
        when(logRepository.sumTotalTokensSince(any())).thenReturn(1250L);
        when(logRepository.summarizeUsageByUser()).thenReturn(
                List.<Object[]>of(new Object[]{42L, "Felix", "felix@example.com", 3L, 2500L, log.getCreatedAt()})
        );
        when(logRepository.findTop200ByOrderByCreatedAtDesc()).thenReturn(List.of(log));

        AdminGeminiMonitorDto summary = geminiUsageService.getMonitorSummary();
        assertEquals(3L, summary.getTotalRequests());
        assertEquals(2L, summary.getSuccessCount());
        assertEquals(1L, summary.getErrorCount());
        assertEquals(2500L, summary.getTotalTokens());
        assertEquals(1, summary.getUserSummaries().size());
        assertEquals("Felix", summary.getUserSummaries().get(0).getUserName());
        assertEquals(1, summary.getLogs().size());
        assertEquals("Pâtes pesto", summary.getLogs().get(0).getPromptSummary());
    }
}
