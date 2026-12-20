package com.couple.taskmanager.service;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.IThrowableProxy;
import ch.qos.logback.classic.spi.StackTraceElementProxy;
import ch.qos.logback.core.AppenderBase;
import com.couple.taskmanager.model.dto.admin.AdminServerLogEntryDto;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Pattern;

@Service
public class ServerLogBufferService {

    static final int MAX_ENTRIES = 500;
    private static final int MAX_MESSAGE_LENGTH = 1500;
    private static final int MAX_DETAIL_LENGTH = 2500;
    private static final int MAX_STACK_FRAMES = 12;

    private static final Pattern BEARER_PATTERN =
            Pattern.compile("(?i)(Bearer\\s+)[A-Za-z0-9\\-._~+/]+=*");
    private static final Pattern JWT_PATTERN =
            Pattern.compile("eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{4,}");
    private static final Pattern PASSWORD_KV_PATTERN =
            Pattern.compile("(?i)(\"?password\"?\\s*[:=]\\s*\"?)[^\"\\s,;]+");

    private final Deque<AdminServerLogEntryDto> buffer = new ArrayDeque<>(MAX_ENTRIES);
    private final AtomicLong idGenerator = new AtomicLong(1);
    private AppenderBase<ILoggingEvent> appender;

    @PostConstruct
    public void attachAppender() {
        var factory = LoggerFactory.getILoggerFactory();
        if (!(factory instanceof LoggerContext context)) {
            return;
        }
        Logger root = context.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        appender = new AppenderBase<>() {
            @Override
            protected void append(ILoggingEvent event) {
                recordEvent(event);
            }
        };
        appender.setName("ADMIN_LOG_BUFFER");
        appender.setContext(context);
        appender.start();
        root.addAppender(appender);
    }

    @PreDestroy
    public void detachAppender() {
        if (appender == null) {
            return;
        }
        var factory = LoggerFactory.getILoggerFactory();
        if (factory instanceof LoggerContext context) {
            Logger root = context.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
            root.detachAppender(appender);
        }
        appender.stop();
        appender = null;
    }

    void recordEvent(ILoggingEvent event) {
        if (event == null) {
            return;
        }
        String level = event.getLevel() != null ? event.getLevel().toString() : "INFO";
        String logger = shortenLoggerName(event.getLoggerName());
        String thread = event.getThreadName() != null ? event.getThreadName() : "";
        String message = event.getFormattedMessage() != null ? event.getFormattedMessage() : "";
        String timestamp = Instant.ofEpochMilli(event.getTimeStamp()).toString();
        String detail = formatThrowable(event.getThrowableProxy());
        appendEntry(timestamp, level, logger, thread, message, detail);
    }

    public void appendEntry(
            String timestamp,
            String level,
            String logger,
            String thread,
            String message,
            String detail
    ) {
        String safeLevel = level != null ? level.toUpperCase(Locale.ROOT) : "INFO";
        String safeMessage = truncate(redactSensitive(message != null ? message : ""), MAX_MESSAGE_LENGTH);
        String safeDetail = detail != null && !detail.isBlank()
                ? truncate(redactSensitive(detail), MAX_DETAIL_LENGTH)
                : null;

        AdminServerLogEntryDto entry = new AdminServerLogEntryDto(
                idGenerator.getAndIncrement(),
                timestamp != null ? timestamp : Instant.now().toString(),
                safeLevel,
                logger != null ? logger : "server",
                thread != null ? thread : "",
                safeMessage,
                safeDetail
        );

        synchronized (buffer) {
            while (buffer.size() >= MAX_ENTRIES) {
                buffer.removeFirst();
            }
            buffer.addLast(entry);
        }
    }

    public List<AdminServerLogEntryDto> getLogs(String level, String search, int limit) {
        int clampedLimit = Math.max(1, Math.min(limit, MAX_ENTRIES));
        String levelFilter = level != null && !level.isBlank() && !"ALL".equalsIgnoreCase(level)
                ? level.trim().toUpperCase(Locale.ROOT)
                : null;
        String searchFilter = search != null && !search.isBlank()
                ? search.trim().toLowerCase(Locale.ROOT)
                : null;

        List<AdminServerLogEntryDto> snapshot;
        synchronized (buffer) {
            snapshot = new ArrayList<>(buffer);
        }

        List<AdminServerLogEntryDto> result = new ArrayList<>();
        for (int i = snapshot.size() - 1; i >= 0 && result.size() < clampedLimit; i--) {
            AdminServerLogEntryDto entry = snapshot.get(i);
            if (levelFilter != null && !levelFilter.equals(entry.getLevel())) {
                continue;
            }
            if (searchFilter != null && !matchesSearch(entry, searchFilter)) {
                continue;
            }
            result.add(entry);
        }
        return result;
    }

    public int clear() {
        synchronized (buffer) {
            int count = buffer.size();
            buffer.clear();
            return count;
        }
    }

    static String redactSensitive(String input) {
        if (input == null || input.isEmpty()) {
            return "";
        }
        String out = BEARER_PATTERN.matcher(input).replaceAll("$1[REDACTED]");
        out = JWT_PATTERN.matcher(out).replaceAll("[REDACTED_JWT]");
        out = PASSWORD_KV_PATTERN.matcher(out).replaceAll("$1[REDACTED]");
        return out;
    }

    private boolean matchesSearch(AdminServerLogEntryDto entry, String query) {
        return containsIgnoreCase(entry.getMessage(), query)
                || containsIgnoreCase(entry.getLogger(), query)
                || containsIgnoreCase(entry.getDetail(), query)
                || containsIgnoreCase(entry.getThread(), query);
    }

    private boolean containsIgnoreCase(String value, String lowerQuery) {
        return value != null && value.toLowerCase(Locale.ROOT).contains(lowerQuery);
    }

    private String shortenLoggerName(String loggerName) {
        if (loggerName == null || loggerName.isBlank()) {
            return "server";
        }
        int lastDot = loggerName.lastIndexOf('.');
        return lastDot >= 0 && lastDot < loggerName.length() - 1
                ? loggerName.substring(lastDot + 1)
                : loggerName;
    }

    private String formatThrowable(IThrowableProxy proxy) {
        if (proxy == null) {
            return null;
        }
        StringBuilder sb = new StringBuilder();
        sb.append(proxy.getClassName());
        if (proxy.getMessage() != null && !proxy.getMessage().isBlank()) {
            sb.append(": ").append(proxy.getMessage());
        }
        StackTraceElementProxy[] frames = proxy.getStackTraceElementProxyArray();
        if (frames != null) {
            int count = Math.min(frames.length, MAX_STACK_FRAMES);
            for (int i = 0; i < count; i++) {
                sb.append("\n  at ").append(frames[i].getSTEAsString());
            }
            if (frames.length > count) {
                sb.append("\n  ... (").append(frames.length - count).append(" more)");
            }
        }
        return sb.toString();
    }

    private String truncate(String value, int maxLen) {
        if (value == null || value.length() <= maxLen) {
            return value;
        }
        return value.substring(0, maxLen) + "...";
    }
}
