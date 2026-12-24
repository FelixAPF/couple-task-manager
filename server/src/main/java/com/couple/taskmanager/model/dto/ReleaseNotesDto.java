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
public class ReleaseNotesDto {
    private String version;
    private String date;
    private String title;
    private String summary;
    private String imageUrl;
    private String ctaLabel;
    private String ctaRoute;
    private List<String> highlights;
}
