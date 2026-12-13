package com.couple.taskmanager.model.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class SpotTheYearGameStateDto {
    private boolean hasSavedGame;
    private String playlistUrl;
    private String playlistName;
    private List<String> completedTrackIds;
    private Integer scoreCount;
    private Integer streakCount;
}
