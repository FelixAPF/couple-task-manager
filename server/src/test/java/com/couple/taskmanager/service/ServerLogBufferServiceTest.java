package com.couple.taskmanager.service;

import com.couple.taskmanager.model.dto.admin.AdminServerLogEntryDto;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

class ServerLogBufferServiceTest {

    @Test
    void enforcesRingBufferLimitAndReturnsNewestFirst() {
        ServerLogBufferService buffer = new ServerLogBufferService();
        for (int i = 1; i <= ServerLogBufferService.MAX_ENTRIES + 25; i++) {
            buffer.appendEntry("2026-12-19T00:00:00Z", "INFO", "TestLogger", "main", "msg-" + i, null);
        }

        List<AdminServerLogEntryDto> logs = buffer.getLogs("ALL", "", ServerLogBufferService.MAX_ENTRIES);
        assertEquals(ServerLogBufferService.MAX_ENTRIES, logs.size());
        assertEquals("msg-" + (ServerLogBufferService.MAX_ENTRIES + 25), logs.get(0).getMessage());
        assertEquals("msg-26", logs.get(logs.size() - 1).getMessage());
    }

    @Test
    void filtersByLevelAndSearchQuery() {
        ServerLogBufferService buffer = new ServerLogBufferService();
        buffer.appendEntry("2026-12-19T00:00:01Z", "INFO", "MealService", "http-1", "Loaded meals", null);
        buffer.appendEntry("2026-12-19T00:00:02Z", "ERROR", "FoodIntakeService", "http-2", "Goal save failed", "boom");
        buffer.appendEntry("2026-12-19T00:00:03Z", "WARN", "AuthService", "http-3", "Slow token refresh", null);

        List<AdminServerLogEntryDto> errors = buffer.getLogs("ERROR", "", 50);
        assertEquals(1, errors.size());
        assertEquals("FoodIntakeService", errors.get(0).getLogger());

        List<AdminServerLogEntryDto> search = buffer.getLogs("ALL", "boom", 50);
        assertEquals(1, search.size());
        assertEquals("Goal save failed", search.get(0).getMessage());
    }

    @Test
    void redactsBearerJwtAndPasswords() {
        ServerLogBufferService buffer = new ServerLogBufferService();
        buffer.appendEntry(
                "2026-12-19T00:00:00Z",
                "ERROR",
                "Auth",
                "main",
                "Auth failed Bearer abc.def.ghi token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig12345 password=mySecretValue",
                "{\"password\":\"anotherSecret\"}"
        );

        AdminServerLogEntryDto entry = buffer.getLogs("ALL", "", 10).get(0);
        assertFalse(entry.getMessage().contains("abc.def.ghi"));
        assertFalse(entry.getMessage().contains("eyJhbGciOiJIUzI1NiJ9"));
        assertFalse(entry.getMessage().contains("mySecretValue"));
        assertFalse(entry.getDetail().contains("anotherSecret"));
        assertTrue(entry.getMessage().contains("[REDACTED]"));
        assertTrue(entry.getMessage().contains("[REDACTED_JWT]"));
    }

    @Test
    void clearsBufferAndReturnsRemovedCount() {
        ServerLogBufferService buffer = new ServerLogBufferService();
        buffer.appendEntry("2026-12-19T00:00:00Z", "INFO", "A", "main", "one", null);
        buffer.appendEntry("2026-12-19T00:00:01Z", "INFO", "B", "main", "two", null);

        assertEquals(2, buffer.clear());
        assertTrue(buffer.getLogs("ALL", "", 50).isEmpty());
    }
}
