package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.SpotTheYearGameState;
import com.couple.taskmanager.model.SpotifyConnection;
import com.couple.taskmanager.model.dto.SpotTheYearGameStateDto;
import com.couple.taskmanager.model.dto.SpotifyConnectionDto;
import com.couple.taskmanager.repository.SpotTheYearGameStateRepository;
import com.couple.taskmanager.repository.SpotifyConnectionRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class SpotifyPersistenceServiceTest {

    @Mock private SpotifyConnectionRepository connectionRepository;
    @Mock private SpotTheYearGameStateRepository gameStateRepository;

    private SpotifyPersistenceService service;
    private CTMUser user;
    private Household household;

    @BeforeEach
    void setup() {
        service = spy(new SpotifyPersistenceService(connectionRepository, gameStateRepository, new ObjectMapper()));

        household = new Household();
        household.setId(5L);

        user = new CTMUser();
        user.setId(10L);
        user.setHousehold(household);
    }

    @Test
    void getConnection_autoRefreshesExpiredTokenAndPersistsRotatedRefreshToken() throws Exception {
        SpotifyConnection expiredConn = new SpotifyConnection();
        expiredConn.setId(1L);
        expiredConn.setUser(user);
        expiredConn.setAccessToken("old-access");
        expiredConn.setRefreshToken("old-refresh");
        expiredConn.setExpiresAt(System.currentTimeMillis() - 60_000L);
        expiredConn.setSpotifyDisplayName("Felix");

        when(connectionRepository.findByUserId(10L)).thenReturn(Optional.of(expiredConn));
        doReturn(new SpotifyPersistenceService.SpotifyTokenRefreshResult(
                true, false, "new-access", "new-rotated-refresh", 3600L
        )).when(service).performRefreshRequest(eq("old-refresh"), any());
        when(connectionRepository.save(any(SpotifyConnection.class))).thenAnswer(inv -> inv.getArgument(0));

        SpotifyConnectionDto dto = service.getConnection(user);

        assertTrue(dto.isConnected());
        assertFalse(dto.isNeedsReconnect());
        assertEquals("new-access", dto.getAccessToken());
        assertEquals("new-rotated-refresh", expiredConn.getRefreshToken());
        assertTrue(dto.getExpiresAt() > System.currentTimeMillis() + 3_000_000L);
        verify(connectionRepository).save(expiredConn);
    }

    @Test
    void getConnection_keepsRefreshTokenIntactOnTransientError() throws Exception {
        SpotifyConnection conn = new SpotifyConnection();
        conn.setUser(user);
        conn.setAccessToken("stale-access");
        conn.setRefreshToken("precious-refresh");
        conn.setExpiresAt(System.currentTimeMillis() - 10_000L);

        when(connectionRepository.findByUserId(10L)).thenReturn(Optional.of(conn));
        doReturn(new SpotifyPersistenceService.SpotifyTokenRefreshResult(
                false, false, null, null, 0L
        )).when(service).performRefreshRequest(eq("precious-refresh"), any());

        SpotifyConnectionDto dto = service.getConnection(user);

        assertTrue(dto.isConnected());
        verify(connectionRepository, never()).delete(any());
    }

    @Test
    void getConnection_clearsAndFlagsNeedsReconnectWhenRevoked() throws Exception {
        SpotifyConnection conn = new SpotifyConnection();
        conn.setUser(user);
        conn.setAccessToken("stale-access");
        conn.setRefreshToken("revoked-refresh");
        conn.setExpiresAt(System.currentTimeMillis() - 10_000L);

        when(connectionRepository.findByUserId(10L)).thenReturn(Optional.of(conn));
        doReturn(new SpotifyPersistenceService.SpotifyTokenRefreshResult(
                false, true, null, null, 0L
        )).when(service).performRefreshRequest(eq("revoked-refresh"), any());

        SpotifyConnectionDto dto = service.getConnection(user);

        assertFalse(dto.isConnected());
        assertTrue(dto.isNeedsReconnect());
        verify(connectionRepository).delete(conn);
    }

    @Test
    void saveAndLoadGameState_persistsPlaylistProgressPerHousehold() {
        SpotTheYearGameStateDto input = SpotTheYearGameStateDto.builder()
                .playlistUrl("https://open.spotify.com/playlist/37i9dQZF1DX4o1oenSJRJd")
                .playlistName("All Out 00s")
                .completedTrackIds(List.of("t1", "t2"))
                .scoreCount(2)
                .streakCount(2)
                .build();

        when(gameStateRepository.findByHouseholdId(5L)).thenReturn(Optional.empty());
        when(gameStateRepository.save(any(SpotTheYearGameState.class))).thenAnswer(inv -> {
            SpotTheYearGameState s = inv.getArgument(0);
            s.setId("game-1");
            return s;
        });

        SpotTheYearGameStateDto saved = service.saveGameState(input, user);

        assertTrue(saved.isHasSavedGame());
        assertEquals("All Out 00s", saved.getPlaylistName());
        assertEquals(List.of("t1", "t2"), saved.getCompletedTrackIds());
        assertEquals(2, saved.getScoreCount());
    }

    @Test
    void resolveTrackPreview_usesDeezerThenFallsBackToItunes() {
        String deezerJson = """
                {"data":[
                  {"title":"Other Song","artist":{"name":"Someone"},"preview":"https://cdn.deezer.com/wrong.mp3"},
                  {"title":"Billie Jean","artist":{"name":"Michael Jackson"},"preview":"https://cdn.deezer.com/billie.mp3"}
                ]}
                """;
        String parsedDeezer = service.parseBestDeezerPreview(deezerJson, "Billie Jean", "Michael Jackson");
        assertEquals("https://cdn.deezer.com/billie.mp3", parsedDeezer);

        doReturn(null).when(service).queryDeezerPreview(anyString(), anyString(), anyString());
        doReturn("https://audio-ssl.itunes.apple.com/preview.m4a")
                .when(service).queryItunesPreview(anyString(), anyString(), anyString());

        SpotifyPersistenceService.TrackPreviewResult result = service.resolveTrackPreview("Africa (Remastered 2020)", "Toto, Guest");
        assertEquals("https://audio-ssl.itunes.apple.com/preview.m4a", result.previewUrl());
        assertEquals("itunes", result.source());
    }

    @Test
    void resolveOriginalYear_findsOriginalYearForRemasterSameArtistWithoutConfusingCovers() {
        String scorpionsItunesJson = """
                {"results":[
                  {"trackName":"Rock You Like a Hurricane","artistName":"Scorpions","collectionName":"Live 2011: Get Your Sting (Live)","releaseDate":"2012-02-21T08:00:00Z"},
                  {"trackName":"Rock You Like a Hurricane (2011)","artistName":"Scorpions","collectionName":"Comeblack","releaseDate":"2011-11-04T07:00:00Z"},
                  {"trackName":"Rock You Like a Hurricane","artistName":"Scorpions","collectionName":"Love at First Sting","releaseDate":"1984-02-09T12:00:00Z"}
                ]}
                """;
        doReturn(scorpionsItunesJson).when(service).fetchItunesSearchJson("Rock You Like a Hurricane Scorpions");

        SpotifyPersistenceService.YearResolution scorpions =
                service.resolveOriginalYear("Rock You Like a Hurricane - 2011 Remaster", "Scorpions", "2011");
        assertEquals("1984", scorpions.year());
        assertEquals("itunes-original", scorpions.source());

        // Cover by Disturbed must NOT pull Simon & Garfunkel's 1965 release year!
        String disturbedWithSimonMixedJson = """
                {"results":[
                  {"trackName":"The Sound of Silence","artistName":"Simon & Garfunkel","collectionName":"Sounds of Silence","releaseDate":"1965-09-15T07:00:00Z"},
                  {"trackName":"The Sound of Silence","artistName":"Disturbed","collectionName":"Immortalized","releaseDate":"2015-08-21T07:00:00Z"}
                ]}
                """;
        doReturn(disturbedWithSimonMixedJson).when(service).fetchItunesSearchJson("The Sound of Silence Disturbed");

        SpotifyPersistenceService.YearResolution disturbed =
                service.resolveOriginalYear("The Sound of Silence", "Disturbed", "2015");
        assertEquals("2015", disturbed.year());
        assertEquals("spotify", disturbed.source());
    }
}
