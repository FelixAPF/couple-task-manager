package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.dto.SaveSpotifyConnectionRequest;
import com.couple.taskmanager.model.dto.SpotTheYearGameStateDto;
import com.couple.taskmanager.model.dto.SpotifyConnectionDto;
import com.couple.taskmanager.service.SpotifyPersistenceService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/spotify")
@RequiredArgsConstructor
public class SpotifyController {

    private final SpotifyPersistenceService spotifyPersistenceService;

    @GetMapping("/connection")
    public ResponseEntity<SpotifyConnectionDto> getConnection(@AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(spotifyPersistenceService.getConnection(user));
    }

    @PostMapping("/connection")
    public ResponseEntity<SpotifyConnectionDto> saveConnection(
            @RequestBody SaveSpotifyConnectionRequest request,
            @AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(spotifyPersistenceService.saveConnection(request, user));
    }

    @PostMapping("/refresh")
    public ResponseEntity<SpotifyConnectionDto> refreshConnection(@AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(spotifyPersistenceService.forceRefresh(user));
    }

    @DeleteMapping("/connection")
    public ResponseEntity<Void> disconnect(@AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        spotifyPersistenceService.disconnect(user);
        return ResponseEntity.ok().build();
    }

    @GetMapping("/game-state")
    public ResponseEntity<SpotTheYearGameStateDto> getGameState(@AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(spotifyPersistenceService.getGameState(user));
    }

    @PutMapping("/game-state")
    public ResponseEntity<SpotTheYearGameStateDto> saveGameState(
            @RequestBody SpotTheYearGameStateDto dto,
            @AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        return ResponseEntity.ok(spotifyPersistenceService.saveGameState(dto, user));
    }

    @DeleteMapping("/game-state")
    public ResponseEntity<Void> clearGameState(@AuthenticationPrincipal UserDetails userDetails) {
        CTMUser user = (CTMUser) userDetails;
        spotifyPersistenceService.clearGameState(user);
        return ResponseEntity.ok().build();
    }

    @GetMapping("/track-preview")
    public ResponseEntity<SpotifyPersistenceService.TrackPreviewResult> getTrackPreview(
            @RequestParam String title,
            @RequestParam(required = false, defaultValue = "") String artist) {
        return ResponseEntity.ok(spotifyPersistenceService.resolveTrackPreview(title, artist));
    }

    @GetMapping("/track-metadata")
    public ResponseEntity<SpotifyPersistenceService.TrackMetadataResult> getTrackMetadata(
            @RequestParam String title,
            @RequestParam(required = false, defaultValue = "") String artist,
            @RequestParam(required = false, defaultValue = "") String spotifyYear) {
        return ResponseEntity.ok(spotifyPersistenceService.resolveTrackMetadata(title, artist, spotifyYear));
    }
}
