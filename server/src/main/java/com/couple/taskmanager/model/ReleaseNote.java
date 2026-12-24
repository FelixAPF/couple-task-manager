package com.couple.taskmanager.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.time.LocalDate;

@Entity
@Table(name = "release_notes")
@Data
@NoArgsConstructor
@AllArgsConstructor
public class ReleaseNote {

    public static final Long SINGLETON_ID = 1L;

    @Id
    private Long id;

    @Column(nullable = false, length = 32)
    private String version;

    private LocalDate releaseDate;

    @Column(nullable = false, length = 160)
    private String title;

    @Column(columnDefinition = "TEXT")
    private String summary;

    @Column(columnDefinition = "TEXT")
    private String highlightsText;

    @Column(columnDefinition = "TEXT")
    private String imageDataUrl;

    @Column(length = 80)
    private String ctaLabel;

    @Column(length = 120)
    private String ctaRoute;

    private Instant updatedAt;
}
