package com.couple.taskmanager.model.dto;

import lombok.Data;

@Data
public class SaveSpotifyConnectionRequest {
    private String accessToken;
    private String refreshToken;
    private Long expiresIn;
    private Long expiresAt;
    private String spotifyUserId;
    private String spotifyDisplayName;
    private String spotifyImageUrl;
    private String spotifyProduct;
}
