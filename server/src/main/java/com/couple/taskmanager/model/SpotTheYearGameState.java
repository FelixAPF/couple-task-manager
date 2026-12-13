package com.couple.taskmanager.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.Data;

import java.time.Instant;

@Data
@Entity
@Table(name = "spot_the_year_games")
public class SpotTheYearGameState {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "household_id", nullable = false, unique = true)
    @JsonIgnore
    private Household household;

    @Column(length = 1024)
    private String playlistUrl;

    private String playlistName;

    @Column(columnDefinition = "TEXT")
    private String completedTrackIdsJson = "[]";

    @Column(nullable = false, columnDefinition = "INT DEFAULT 0")
    private Integer scoreCount = 0;

    @Column(nullable = false, columnDefinition = "INT DEFAULT 0")
    private Integer streakCount = 0;

    private Instant updatedAt;

    @PrePersist
    @PreUpdate
    protected void onSave() {
        this.updatedAt = Instant.now();
    }
}
