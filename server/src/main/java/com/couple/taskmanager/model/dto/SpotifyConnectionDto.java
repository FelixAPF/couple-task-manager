package com.couple.taskmanager.model.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SpotifyConnectionDto {
    private boolean connected;
    private boolean needsReconnect;
    private String accessToken;
    private Long expiresAt;
    private String spotifyUserId;
    private String spotifyDisplayName;
    private String spotifyImageUrl;
    private String spotifyProduct;
}
