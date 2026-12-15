package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.SpotTheYearGameState;
import com.couple.taskmanager.model.SpotifyConnection;
import com.couple.taskmanager.model.dto.SaveSpotifyConnectionRequest;
import com.couple.taskmanager.model.dto.SpotTheYearGameStateDto;
import com.couple.taskmanager.model.dto.SpotifyConnectionDto;
import com.couple.taskmanager.repository.SpotTheYearGameStateRepository;
import com.couple.taskmanager.repository.SpotifyConnectionRepository;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.time.Year;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.ConcurrentHashMap;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

@Service
@RequiredArgsConstructor
public class SpotifyPersistenceService {

    private static final Logger LOGGER = Logger.getLogger(SpotifyPersistenceService.class.getName());
    private static final long EXPIRY_BUFFER_MS = 120_000L; // Refresh 2 min before expiry
    private static final String SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
    private static final String SPOTIFY_ME_URL = "https://api.spotify.com/v1/me";
    private static final String DEEZER_SEARCH_URL = "https://api.deezer.com/search?limit=5&q=";
    private static final String ITUNES_SEARCH_URL = "https://itunes.apple.com/search?media=music&entity=song&limit=15&term=";
    private static final Pattern YEAR_PATTERN = Pattern.compile("^(\\d{4})");
    private static final int MAX_YEAR_CACHE_SIZE = 2000;

    private final Map<String, String> originalYearCache = new ConcurrentHashMap<>();

    private final SpotifyConnectionRepository connectionRepository;
    private final SpotTheYearGameStateRepository gameStateRepository;
    private final ObjectMapper objectMapper;

    @Value("${spotify.client-id:dbd586352ccf4c0b838dda4887fcae41}")
    private String spotifyClientId = "dbd586352ccf4c0b838dda4887fcae41";

    private final HttpClient httpClient = HttpClient.newBuilder()
            .connectTimeout(Duration.ofSeconds(10))
            .build();

    @Transactional
    public SpotifyConnectionDto getConnection(CTMUser user) {
        Optional<SpotifyConnection> opt = connectionRepository.findByUserId(user.getId());
        if (opt.isEmpty()) {
            return SpotifyConnectionDto.builder()
                    .connected(false)
                    .needsReconnect(false)
                    .build();
        }
        SpotifyConnection conn = opt.get();
        if (conn.getExpiresAt() <= System.currentTimeMillis() + EXPIRY_BUFFER_MS) {
            return refreshConnectionInternal(conn);
        }
        return toConnectionDto(conn);
    }

    @Transactional
    public SpotifyConnectionDto saveConnection(SaveSpotifyConnectionRequest req, CTMUser user) {
        if (req == null || isBlank(req.getAccessToken()) || isBlank(req.getRefreshToken())) {
            throw new IllegalArgumentException("accessToken and refreshToken are required");
        }

        SpotifyConnection conn = connectionRepository.findByUserId(user.getId())
                .orElseGet(SpotifyConnection::new);
        conn.setUser(user);
        conn.setAccessToken(req.getAccessToken().trim());
        conn.setRefreshToken(req.getRefreshToken().trim());

        long expiresAt = req.getExpiresAt() != null
                ? req.getExpiresAt()
                : System.currentTimeMillis() + (req.getExpiresIn() != null ? req.getExpiresIn() : 3600L) * 1000L;
        conn.setExpiresAt(expiresAt);

        if (!isBlank(req.getSpotifyDisplayName()) || !isBlank(req.getSpotifyUserId())) {
            conn.setSpotifyUserId(req.getSpotifyUserId());
            conn.setSpotifyDisplayName(req.getSpotifyDisplayName());
            conn.setSpotifyImageUrl(req.getSpotifyImageUrl());
            conn.setSpotifyProduct(req.getSpotifyProduct());
        } else {
            enrichWithSpotifyProfile(conn);
        }

        return toConnectionDto(connectionRepository.save(conn));
    }

    @Transactional
    public SpotifyConnectionDto forceRefresh(CTMUser user) {
        SpotifyConnection conn = connectionRepository.findByUserId(user.getId()).orElse(null);
        if (conn == null) {
            return SpotifyConnectionDto.builder()
                    .connected(false)
                    .needsReconnect(true)
                    .build();
        }
        return refreshConnectionInternal(conn);
    }

    @Transactional
    public void disconnect(CTMUser user) {
        connectionRepository.deleteByUserId(user.getId());
    }

    // --- Household Game State Persistence ---

    @Transactional(readOnly = true)
    public SpotTheYearGameStateDto getGameState(CTMUser user) {
        Household household = requireHousehold(user);
        Optional<SpotTheYearGameState> opt = gameStateRepository.findByHouseholdId(household.getId());
        if (opt.isEmpty()) {
            return SpotTheYearGameStateDto.builder()
                    .hasSavedGame(false)
                    .completedTrackIds(Collections.emptyList())
                    .scoreCount(0)
                    .streakCount(0)
                    .build();
        }
        SpotTheYearGameState entity = opt.get();
        List<String> completedIds = parseTrackIds(entity.getCompletedTrackIdsJson());
        return SpotTheYearGameStateDto.builder()
                .hasSavedGame(!isBlank(entity.getPlaylistUrl()))
                .playlistUrl(entity.getPlaylistUrl())
                .playlistName(entity.getPlaylistName())
                .completedTrackIds(completedIds)
                .scoreCount(entity.getScoreCount() != null ? entity.getScoreCount() : 0)
                .streakCount(entity.getStreakCount() != null ? entity.getStreakCount() : 0)
                .build();
    }

    @Transactional
    public SpotTheYearGameStateDto saveGameState(SpotTheYearGameStateDto dto, CTMUser user) {
        Household household = requireHousehold(user);
        if (dto == null || isBlank(dto.getPlaylistUrl())) {
            throw new IllegalArgumentException("playlistUrl is required");
        }
        SpotTheYearGameState entity = gameStateRepository.findByHouseholdId(household.getId())
                .orElseGet(SpotTheYearGameState::new);
        entity.setHousehold(household);
        entity.setPlaylistUrl(dto.getPlaylistUrl().trim());
        entity.setPlaylistName(!isBlank(dto.getPlaylistName()) ? dto.getPlaylistName().trim() : "Playlist Spotify");
        entity.setCompletedTrackIdsJson(serializeTrackIds(dto.getCompletedTrackIds()));
        entity.setScoreCount(dto.getScoreCount() != null ? Math.max(0, dto.getScoreCount()) : 0);
        entity.setStreakCount(dto.getStreakCount() != null ? Math.max(0, dto.getStreakCount()) : 0);

        SpotTheYearGameState saved = gameStateRepository.save(entity);
        return SpotTheYearGameStateDto.builder()
                .hasSavedGame(true)
                .playlistUrl(saved.getPlaylistUrl())
                .playlistName(saved.getPlaylistName())
                .completedTrackIds(parseTrackIds(saved.getCompletedTrackIdsJson()))
                .scoreCount(saved.getScoreCount())
                .streakCount(saved.getStreakCount())
                .build();
    }

    @Transactional
    public void clearGameState(CTMUser user) {
        Household household = requireHousehold(user);
        gameStateRepository.deleteByHouseholdId(household.getId());
    }

    // --- Internal Spotify HTTP Helpers (protected for clean unit testing) ---

    private SpotifyConnectionDto refreshConnectionInternal(SpotifyConnection conn) {
        try {
            SpotifyTokenRefreshResult result = performRefreshRequest(conn.getRefreshToken(), spotifyClientId);
            if (result.revoked()) {
                connectionRepository.delete(conn);
                return SpotifyConnectionDto.builder()
                        .connected(false)
                        .needsReconnect(true)
                        .build();
            }
            if (!result.success()) {
                // Transient outage: keep refresh token intact in DB!
                return toConnectionDto(conn);
            }

            conn.setAccessToken(result.accessToken());
            if (!isBlank(result.refreshToken())) {
                conn.setRefreshToken(result.refreshToken());
            }
            conn.setExpiresAt(System.currentTimeMillis() + result.expiresInSeconds() * 1000L);
            if (isBlank(conn.getSpotifyDisplayName())) {
                enrichWithSpotifyProfile(conn);
            }
            return toConnectionDto(connectionRepository.save(conn));
        } catch (Exception e) {
            LOGGER.log(Level.WARNING, "Failed to refresh Spotify token; preserving saved refresh token", e);
            return toConnectionDto(conn);
        }
    }

    protected SpotifyTokenRefreshResult performRefreshRequest(String refreshToken, String clientId) throws Exception {
        String form = "grant_type=refresh_token"
                + "&refresh_token=" + URLEncoder.encode(refreshToken, StandardCharsets.UTF_8)
                + "&client_id=" + URLEncoder.encode(clientId, StandardCharsets.UTF_8);

        HttpRequest request = HttpRequest.newBuilder()
                .uri(URI.create(SPOTIFY_TOKEN_URL))
                .header("Content-Type", "application/x-www-form-urlencoded")
                .timeout(Duration.ofSeconds(12))
                .POST(HttpRequest.BodyPublishers.ofString(form))
                .build();

        HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() >= 200 && response.statusCode() < 300) {
            JsonNode node = objectMapper.readTree(response.body());
            String accessToken = node.path("access_token").asText(null);
            long expiresIn = node.path("expires_in").asLong(3600L);
            String rotatedRefresh = node.path("refresh_token").asText(null);
            if (isBlank(accessToken)) {
                return new SpotifyTokenRefreshResult(false, false, null, null, 0L);
            }
            return new SpotifyTokenRefreshResult(true, false, accessToken, rotatedRefresh, expiresIn);
        }

        String bodyLower = response.body() != null ? response.body().toLowerCase() : "";
        boolean revoked = (response.statusCode() == 400 || response.statusCode() == 401)
                && bodyLower.contains("invalid_grant");
        return new SpotifyTokenRefreshResult(false, revoked, null, null, 0L);
    }

    protected void enrichWithSpotifyProfile(SpotifyConnection conn) {
        try {
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(SPOTIFY_ME_URL))
                    .header("Authorization", "Bearer " + conn.getAccessToken())
                    .timeout(Duration.ofSeconds(8))
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() >= 200 && response.statusCode() < 300) {
                JsonNode node = objectMapper.readTree(response.body());
                conn.setSpotifyUserId(node.path("id").asText(null));
                conn.setSpotifyDisplayName(node.path("display_name").asText(node.path("id").asText("Spotify")));
                conn.setSpotifyProduct(node.path("product").asText(null));
                JsonNode images = node.path("images");
                if (images.isArray() && !images.isEmpty()) {
                    conn.setSpotifyImageUrl(images.get(0).path("url").asText(null));
                }
            }
        } catch (Exception e) {
            LOGGER.log(Level.FINE, "Could not fetch Spotify /v1/me profile", e);
        }
    }

    private Household requireHousehold(CTMUser user) {
        if (user == null || user.getHousehold() == null) {
            throw new AccessDeniedException("User does not belong to a household");
        }
        return user.getHousehold();
    }

    private SpotifyConnectionDto toConnectionDto(SpotifyConnection conn) {
        return SpotifyConnectionDto.builder()
                .connected(true)
                .needsReconnect(false)
                .accessToken(conn.getAccessToken())
                .expiresAt(conn.getExpiresAt())
                .spotifyUserId(conn.getSpotifyUserId())
                .spotifyDisplayName(conn.getSpotifyDisplayName())
                .spotifyImageUrl(conn.getSpotifyImageUrl())
                .spotifyProduct(conn.getSpotifyProduct())
                .build();
    }

    private List<String> parseTrackIds(String json) {
        if (isBlank(json)) return Collections.emptyList();
        try {
            return objectMapper.readValue(json, new TypeReference<>() {});
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }

    private String serializeTrackIds(List<String> ids) {
        try {
            return objectMapper.writeValueAsString(ids != null ? ids : Collections.emptyList());
        } catch (Exception e) {
            return "[]";
        }
    }

    private boolean isBlank(String s) {
        return s == null || s.trim().isEmpty();
    }

    public TrackMetadataResult resolveTrackMetadata(String title, String artist, String spotifyYear) {
        if (isBlank(title)) {
            return new TrackMetadataResult(null, null, spotifyYear, "spotify");
        }
        TrackPreviewResult preview = resolveTrackPreview(title, artist);
        YearResolution original = resolveOriginalYear(title, artist, spotifyYear);
        return new TrackMetadataResult(
                preview.previewUrl(),
                preview.source(),
                original.year(),
                original.source()
        );
    }

    public YearResolution resolveOriginalYear(String title, String artist, String spotifyYear) {
        String cleanFallback = extractFourDigitYear(spotifyYear);
        int spotifyYearNum = parseYearInt(cleanFallback);

        if (isBlank(title) || isBlank(artist)) {
            return new YearResolution(cleanFallback, "spotify");
        }

        String cleanTitle = cleanSearchTerm(title);
        String primaryArtist = extractPrimaryArtist(artist);
        if (isBlank(cleanTitle) || isBlank(primaryArtist)) {
            return new YearResolution(cleanFallback, "spotify");
        }

        String cacheKey = normalizeForMatch(cleanTitle) + "|" + normalizeArtist(primaryArtist);
        String cachedYear = originalYearCache.get(cacheKey);
        if (cachedYear != null) {
            int cachedNum = parseYearInt(cachedYear);
            if (spotifyYearNum <= 0 || (cachedNum > 0 && cachedNum <= spotifyYearNum)) {
                return new YearResolution(cachedYear, cachedYear.equals(cleanFallback) ? "spotify" : "itunes-original");
            }
            return new YearResolution(cleanFallback, "spotify");
        }

        String combinedQuery = cleanTitle + " " + primaryArtist;
        String rawItunesJson = fetchItunesSearchJson(combinedQuery);
        String resolvedYear = parseEarliestItunesOriginalYear(rawItunesJson, title, primaryArtist, spotifyYearNum);

        if (!isBlank(resolvedYear)) {
            if (originalYearCache.size() >= MAX_YEAR_CACHE_SIZE) {
                originalYearCache.clear();
            }
            originalYearCache.put(cacheKey, resolvedYear);
            String source = resolvedYear.equals(cleanFallback) ? "spotify" : "itunes-original";
            return new YearResolution(resolvedYear, source);
        }

        return new YearResolution(cleanFallback, "spotify");
    }

    public TrackPreviewResult resolveTrackPreview(String title, String artist) {
        if (isBlank(title)) {
            return new TrackPreviewResult(null, null);
        }
        String cleanTitle = cleanSearchTerm(title);
        String cleanArtist = cleanSearchTerm(artist);

        // 1. Try Deezer first (exact track + primary artist), then relaxed query
        String primaryArtist = extractPrimaryArtist(cleanArtist);
        if (!isBlank(primaryArtist)) {
            String strictQuery = "track:\"" + cleanTitle + "\" artist:\"" + primaryArtist + "\"";
            String deezerStrict = queryDeezerPreview(strictQuery, cleanTitle, primaryArtist);
            if (!isBlank(deezerStrict)) {
                return new TrackPreviewResult(deezerStrict, "deezer");
            }
        }

        String combinedQuery = cleanTitle + (isBlank(primaryArtist) ? "" : " " + primaryArtist);
        String deezerLoose = queryDeezerPreview(combinedQuery, cleanTitle, primaryArtist);
        if (!isBlank(deezerLoose)) {
            return new TrackPreviewResult(deezerLoose, "deezer");
        }

        // 2. Fallback to iTunes Search API (30s M4A preview, no API key required)
        String itunesPreview = queryItunesPreview(combinedQuery, cleanTitle, primaryArtist);
        if (!isBlank(itunesPreview)) {
            return new TrackPreviewResult(itunesPreview, "itunes");
        }

        return new TrackPreviewResult(null, null);
    }

    protected String queryDeezerPreview(String query, String expectedTitle, String expectedArtist) {
        try {
            String url = DEEZER_SEARCH_URL + URLEncoder.encode(query, StandardCharsets.UTF_8);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(6))
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                return null;
            }
            return parseBestDeezerPreview(response.body(), expectedTitle, expectedArtist);
        } catch (Exception e) {
            LOGGER.log(Level.FINE, "Deezer preview lookup failed", e);
            return null;
        }
    }

    protected String fetchItunesSearchJson(String query) {
        try {
            String url = ITUNES_SEARCH_URL + URLEncoder.encode(query, StandardCharsets.UTF_8);
            HttpRequest request = HttpRequest.newBuilder()
                    .uri(URI.create(url))
                    .timeout(Duration.ofSeconds(6))
                    .GET()
                    .build();
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                return null;
            }
            return response.body();
        } catch (Exception e) {
            LOGGER.log(Level.FINE, "iTunes lookup failed", e);
            return null;
        }
    }

    protected String queryItunesPreview(String query, String expectedTitle, String expectedArtist) {
        String body = fetchItunesSearchJson(query);
        if (isBlank(body)) {
            return null;
        }
        return parseBestItunesPreview(body, expectedTitle, expectedArtist);
    }

    protected String parseEarliestItunesOriginalYear(
            String json,
            String rawTitle,
            String expectedPrimaryArtist,
            int spotifyYearNum) {
        if (isBlank(json) || isBlank(rawTitle) || isBlank(expectedPrimaryArtist)) {
            return null;
        }
        try {
            JsonNode results = objectMapper.readTree(json).path("results");
            if (!results.isArray() || results.isEmpty()) {
                return null;
            }

            String expectedCleanNorm = normalizeForMatch(cleanSearchTerm(rawTitle));
            if (isBlank(expectedCleanNorm)) {
                return null;
            }

            String rawLower = rawTitle.toLowerCase();
            boolean allowLive = containsAnyWord(rawLower, "live", "unplugged", "concert");
            boolean allowRemix = containsAnyWord(rawLower, "remix", "club mix", "dub mix");
            boolean allowSpecial = containsAnyWord(rawLower, "karaoke", "tribute", "instrumental", "lullaby", "cover");

            int currentYear = Year.now().getValue();
            int earliestYear = Integer.MAX_VALUE;

            for (JsonNode item : results) {
                String candidateArtist = item.path("artistName").asText("");
                String candidateTrack = item.path("trackName").asText("");
                String candidateCollection = item.path("collectionName").asText("");
                String releaseDate = item.path("releaseDate").asText("");

                String candidateYearStr = extractFourDigitYear(releaseDate);
                int candidateYear = parseYearInt(candidateYearStr);
                if (candidateYear < 1900 || candidateYear > currentYear) {
                    continue;
                }
                if (spotifyYearNum > 0 && candidateYear > spotifyYearNum) {
                    continue;
                }

                if (!isSameArtist(expectedPrimaryArtist, candidateArtist)) {
                    continue;
                }

                String candidateTitleNorm = normalizeForMatch(cleanSearchTerm(candidateTrack));
                if (!expectedCleanNorm.equals(candidateTitleNorm)) {
                    continue;
                }

                String metaLower = (candidateTrack + " " + candidateCollection).toLowerCase();
                if (!allowSpecial && containsAnyWord(metaLower, "karaoke", "tribute", "originally performed", "in the style of", "lullaby")) {
                    continue;
                }
                if (!allowLive && containsAnyWord(metaLower, "live", "unplugged", "concert")) {
                    continue;
                }
                if (!allowRemix && containsAnyWord(metaLower, "remix")) {
                    continue;
                }

                if (candidateYear < earliestYear) {
                    earliestYear = candidateYear;
                }
            }

            return earliestYear != Integer.MAX_VALUE ? String.valueOf(earliestYear) : null;
        } catch (Exception e) {
            return null;
        }
    }

    protected boolean isSameArtist(String expectedArtist, String candidateArtist) {
        String normExpected = normalizeArtist(expectedArtist);
        String normCandidate = normalizeArtist(candidateArtist);
        if (isBlank(normExpected) || isBlank(normCandidate)) {
            return false;
        }
        if (normExpected.equals(normCandidate)) {
            return true;
        }
        String candidatePrimary = normalizeArtist(extractPrimaryArtist(candidateArtist));
        return normExpected.equals(candidatePrimary);
    }

    protected String parseBestDeezerPreview(String json, String expectedTitle, String expectedArtist) {
        try {
            JsonNode data = objectMapper.readTree(json).path("data");
            if (!data.isArray() || data.isEmpty()) return null;
            String bestFallback = null;
            String targetTitle = normalizeForMatch(expectedTitle);
            String targetArtist = normalizeForMatch(expectedArtist);

            for (JsonNode item : data) {
                String preview = item.path("preview").asText(null);
                if (isBlank(preview)) continue;
                if (bestFallback == null) bestFallback = preview;

                String candidateTitle = normalizeForMatch(item.path("title").asText(""));
                String candidateArtist = normalizeForMatch(item.path("artist").path("name").asText(""));
                boolean titleMatch = candidateTitle.contains(targetTitle) || targetTitle.contains(candidateTitle);
                boolean artistMatch = isBlank(targetArtist)
                        || candidateArtist.contains(targetArtist)
                        || targetArtist.contains(candidateArtist);
                if (titleMatch && artistMatch) {
                    return preview;
                }
            }
            return bestFallback;
        } catch (Exception e) {
            return null;
        }
    }

    protected String parseBestItunesPreview(String json, String expectedTitle, String expectedArtist) {
        try {
            JsonNode results = objectMapper.readTree(json).path("results");
            if (!results.isArray() || results.isEmpty()) return null;
            String bestFallback = null;
            String targetTitle = normalizeForMatch(expectedTitle);
            String targetArtist = normalizeForMatch(expectedArtist);

            for (JsonNode item : results) {
                String preview = item.path("previewUrl").asText(null);
                if (isBlank(preview)) continue;
                if (bestFallback == null) bestFallback = preview;

                String candidateTitle = normalizeForMatch(item.path("trackName").asText(""));
                String candidateArtist = normalizeForMatch(item.path("artistName").asText(""));
                boolean titleMatch = candidateTitle.contains(targetTitle) || targetTitle.contains(candidateTitle);
                boolean artistMatch = isBlank(targetArtist)
                        || candidateArtist.contains(targetArtist)
                        || targetArtist.contains(candidateArtist);
                if (titleMatch && artistMatch) {
                    return preview;
                }
            }
            return bestFallback;
        } catch (Exception e) {
            return null;
        }
    }

    protected String cleanSearchTerm(String raw) {
        if (raw == null) return "";
        String cleaned = raw
                .replaceAll("(?i)\\s*[-(\\[].*(remaster|feat\\.?|ft\\.?|version|radio edit|deluxe|expanded|anniversary|bonus|mono|stereo|live|remix|re-?recorded).*$", "")
                .replaceAll("(?i)\\s*[-(\\[]\\s*(?:19|20)\\d{2}\\s*[)\\]]?$", "")
                .trim();
        return cleaned.isEmpty() ? raw.trim() : cleaned;
    }

    private String extractPrimaryArtist(String artist) {
        if (isBlank(artist)) return "";
        int commaIdx = artist.indexOf(',');
        return commaIdx > 0 ? artist.substring(0, commaIdx).trim() : artist.trim();
    }

    private String normalizeArtist(String s) {
        if (s == null) return "";
        String folded = Normalizer.normalize(s, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase()
                .replace("&", " and ")
                .replaceAll("[^a-z0-9\\s]", " ")
                .replaceAll("\\s+", " ")
                .trim();
        return folded;
    }

    private String normalizeForMatch(String s) {
        if (s == null) return "";
        return Normalizer.normalize(s, Normalizer.Form.NFD)
                .replaceAll("\\p{M}+", "")
                .toLowerCase()
                .replaceAll("[^a-z0-9\\s]", "")
                .replaceAll("\\s+", " ")
                .trim();
    }

    private boolean containsAnyWord(String haystack, String... words) {
        if (isBlank(haystack)) return false;
        for (String w : words) {
            if (haystack.matches(".*\\b" + Pattern.quote(w) + "\\b.*")) {
                return true;
            }
        }
        return false;
    }

    private String extractFourDigitYear(String dateStr) {
        if (isBlank(dateStr)) return null;
        Matcher m = YEAR_PATTERN.matcher(dateStr.trim());
        return m.find() ? m.group(1) : null;
    }

    private int parseYearInt(String yearStr) {
        if (isBlank(yearStr)) return 0;
        try {
            return Integer.parseInt(yearStr.trim());
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    protected record SpotifyTokenRefreshResult(
            boolean success,
            boolean revoked,
            String accessToken,
            String refreshToken,
            long expiresInSeconds
    ) {}

    public record YearResolution(String year, String source) {}

    public record TrackPreviewResult(String previewUrl, String source) {}

    public record TrackMetadataResult(String previewUrl, String source, String originalYear, String yearSource) {}
}
