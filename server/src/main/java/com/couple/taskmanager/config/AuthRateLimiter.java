package com.couple.taskmanager.config;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

import java.time.Clock;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

@Component
public final class AuthRateLimiter implements WebMvcConfigurer, HandlerInterceptor {
    private static final Logger LOG = LoggerFactory.getLogger(AuthRateLimiter.class);
    private final Clock clock;
    private final Map<String, Integer> counts = new HashMap<>();
    private long minute = -1;
    private boolean warned;

    public AuthRateLimiter() {
        this(Clock.systemUTC());
    }

    AuthRateLimiter(Clock clock) {
        this.clock = clock;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/auth/**");
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) {
        if (!"POST".equals(request.getMethod())) return true;
        String route = String.valueOf(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE));
        int limit = switch (route) {
            case "/auth/login" -> 30;
            case "/auth/register" -> 5;
            case "/auth/refresh" -> 120;
            default -> 0;
        };
        // Only use the servlet address. Never parse client-supplied forwarding headers.
        if (limit > 0) consume(route + ":" + request.getRemoteAddr(), limit);
        return true;
    }

    public void checkLogin(String email) {
        String normalized = email == null ? "" : email.strip().toLowerCase(Locale.ROOT);
        consume("account:" + (normalized.length() > 320 ? "invalid" : normalized), 8);
    }

    // One bounded, per-instance window. A shared gateway must also limit multi-replica deployments.
    private synchronized void consume(String key, int limit) {
        long now = clock.millis() / 60_000;
        if (now != minute) {
            minute = now;
            counts.clear();
            warned = false;
        }
        int count = counts.getOrDefault(key, 0);
        if (count >= limit || (count == 0 && counts.size() >= 10000)) {
            if (!warned) {
                LOG.warn("Authentication rate limit reached");
                warned = true;
            }
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS);
        }
        counts.put(key, count + 1);
    }
}
