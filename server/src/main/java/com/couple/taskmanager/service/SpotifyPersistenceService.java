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
import java.time.Duration;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import java.util.logging.Level;
import java.util.logging.Logger;

@Service
@RequiredArgsConstructor
public class SpotifyPersistenceService {

    private static final Logger LOGGER = Logger.getLogger(SpotifyPersistenceService.class.getName());
    private static final long EXPIRY_BUFFER_MS = 120_000L; // Refresh 2 min before expiry
    private static final String SPOTIFY_TOKEN_URL = "https://accounts.spotify.com/api/token";
    private static final String SPOTIFY_ME_URL = "https://api.spotify.com/v1/me";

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

    protected record SpotifyTokenRefreshResult(
            boolean success,
            boolean revoked,
            String accessToken,
            String refreshToken,
            long expiresInSeconds
    ) {}
}
