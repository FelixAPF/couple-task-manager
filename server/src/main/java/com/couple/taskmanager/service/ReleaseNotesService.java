package com.couple.taskmanager.service;

import com.couple.taskmanager.model.ReleaseNote;
import com.couple.taskmanager.model.dto.ReleaseNotesDto;
import com.couple.taskmanager.repository.ReleaseNoteRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Arrays;
import java.util.List;
import java.util.Optional;
import java.util.regex.Pattern;

@Service
public class ReleaseNotesService {

    static final int MAX_HIGHLIGHTS = 10;
    static final int MAX_IMAGE_CHARS = 2_500_000;
    private static final Pattern SAFE_DATA_IMAGE =
            Pattern.compile("^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\\s]+$", Pattern.CASE_INSENSITIVE);
    private static final Pattern SAFE_RELATIVE_PATH =
            Pattern.compile("^[A-Za-z0-9/_.-]+\\.(jpg|jpeg|png|webp)$", Pattern.CASE_INSENSITIVE);

    private final ReleaseNoteRepository repository;

    public ReleaseNotesService(ReleaseNoteRepository repository) {
        this.repository = repository;
    }

    public Optional<ReleaseNotesDto> getLatest() {
        return repository.findById(ReleaseNote.SINGLETON_ID).map(this::toDto);
    }

    @Transactional
    public ReleaseNotesDto publish(ReleaseNotesDto dto) {
        if (dto == null) {
            throw new IllegalArgumentException("Release notes payload is required.");
        }
        String version = trimToNull(dto.getVersion());
        if (version == null || version.length() > 32) {
            throw new IllegalArgumentException("Version is required (max 32 characters).");
        }
        String title = trimToNull(dto.getTitle());
        if (title == null || title.length() > 160) {
            throw new IllegalArgumentException("Title is required (max 160 characters).");
        }

        LocalDate date = parseDateOrToday(dto.getDate());
        String summary = trimMax(dto.getSummary(), 1000);
        String imageUrl = validateImageUrl(dto.getImageUrl());
        String ctaLabel = trimMax(dto.getCtaLabel(), 80);
        String ctaRoute = validateRoute(dto.getCtaRoute());

        List<String> highlights = dto.getHighlights() == null
                ? List.of()
                : dto.getHighlights().stream()
                .map(ReleaseNotesService::trimToNull)
                .filter(s -> s != null)
                .limit(MAX_HIGHLIGHTS)
                .map(s -> s.length() > 240 ? s.substring(0, 240) : s)
                .toList();

        ReleaseNote entity = repository.findById(ReleaseNote.SINGLETON_ID)
                .orElseGet(() -> {
                    ReleaseNote fresh = new ReleaseNote();
                    fresh.setId(ReleaseNote.SINGLETON_ID);
                    return fresh;
                });

        entity.setVersion(version);
        entity.setReleaseDate(date);
        entity.setTitle(title);
        entity.setSummary(summary);
        entity.setHighlightsText(String.join("\n", highlights));
        entity.setImageDataUrl(imageUrl);
        entity.setCtaLabel(ctaLabel);
        entity.setCtaRoute(ctaRoute);
        entity.setUpdatedAt(Instant.now());

        return toDto(repository.save(entity));
    }

    @Transactional
    public void clear() {
        repository.deleteById(ReleaseNote.SINGLETON_ID);
    }

    private ReleaseNotesDto toDto(ReleaseNote entity) {
        List<String> highlights = entity.getHighlightsText() == null || entity.getHighlightsText().isBlank()
                ? List.of()
                : Arrays.stream(entity.getHighlightsText().split("\\R"))
                .map(String::trim)
                .filter(s -> !s.isEmpty())
                .toList();

        return ReleaseNotesDto.builder()
                .version(entity.getVersion())
                .date(entity.getReleaseDate() != null ? entity.getReleaseDate().toString() : null)
                .title(entity.getTitle())
                .summary(entity.getSummary())
                .imageUrl(entity.getImageDataUrl())
                .ctaLabel(entity.getCtaLabel())
                .ctaRoute(entity.getCtaRoute())
                .highlights(highlights)
                .build();
    }

    private LocalDate parseDateOrToday(String raw) {
        String trimmed = trimToNull(raw);
        if (trimmed == null) {
            return LocalDate.now();
        }
        try {
            return LocalDate.parse(trimmed);
        } catch (DateTimeParseException ex) {
            return LocalDate.now();
        }
    }

    private String validateImageUrl(String raw) {
        String trimmed = trimToNull(raw);
        if (trimmed == null) {
            return null;
        }
        if (trimmed.length() > MAX_IMAGE_CHARS) {
            throw new IllegalArgumentException("Screenshot image is too large (max ~1.8 MB).");
        }
        if (SAFE_DATA_IMAGE.matcher(trimmed).matches()) {
            return trimmed;
        }
        if (trimmed.startsWith("https://") && trimmed.length() <= 500) {
            return trimmed;
        }
        if (!trimmed.contains("..") && SAFE_RELATIVE_PATH.matcher(trimmed).matches()) {
            return trimmed;
        }
        throw new IllegalArgumentException("Invalid screenshot image format. Use PNG, JPEG, or WebP.");
    }

    private String validateRoute(String raw) {
        String trimmed = trimToNull(raw);
        if (trimmed == null) {
            return null;
        }
        if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.length() > 120) {
            throw new IllegalArgumentException("Button route must be an internal path starting with '/'.");
        }
        return trimmed;
    }

    private static String trimToNull(String value) {
        if (value == null) return null;
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String trimMax(String value, int maxLen) {
        String trimmed = trimToNull(value);
        if (trimmed == null) return null;
        return trimmed.length() > maxLen ? trimmed.substring(0, maxLen) : trimmed;
    }
}
