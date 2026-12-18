package com.couple.taskmanager.config;

import com.couple.taskmanager.utils.JwtUtils;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerMapping;
import java.time.Clock;
import java.util.Base64;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class AuthRateLimiterTest {
    @Test
    void accountWindowIsCaseInsensitiveAndExpires() {
        Clock clock = mock(Clock.class);
        AuthRateLimiter limiter = new AuthRateLimiter(clock);
        for (int i = 0; i < 8; i++) limiter.checkLogin("member@example.org");
        var limit = assertThrows(ResponseStatusException.class, () -> limiter.checkLogin(" MEMBER@example.org "));
        assertEquals(429, limit.getStatusCode().value());
        limiter.checkLogin("other@example.org");
        when(clock.millis()).thenReturn(60000L);
        limiter.checkLogin("member@example.org");
    }

    @Test
    void registrationIgnoresClientForwardingHeaders() {
        var limiter = new AuthRateLimiter(Clock.fixed(java.time.Instant.EPOCH, java.time.ZoneOffset.UTC));
        var request = new MockHttpServletRequest("POST", "/auth/register");
        request.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, "/auth/register");
        var response = new MockHttpServletResponse();
        for (int i = 0; i < 5; i++) {
            request.addHeader("X-Forwarded-For", "192.0.2." + i);
            assertTrue(limiter.preHandle(request, response, this));
        }
        assertThrows(ResponseStatusException.class, () -> limiter.preHandle(request, response, this));
    }

    @Test
    void signingRejectsInvalidKeysAtStartupAndSupportsExistingLongKeys() {
        assertThrows(IllegalArgumentException.class, () -> new JwtUtils("not valid", 60000));
        assertThrows(IllegalArgumentException.class, () -> new JwtUtils(Base64.getEncoder().encodeToString(new byte[31]), 60000));
        assertThrows(IllegalArgumentException.class, () -> new JwtUtils(Base64.getEncoder().encodeToString(new byte[32]), 60000));
        byte[] key = new byte[64];
        new java.security.SecureRandom().nextBytes(key);
        var jwt = new JwtUtils(Base64.getEncoder().encodeToString(key), 60000);
        assertEquals("member", jwt.extractUsername(jwt.generateToken("member", "USER")));
    }
}
