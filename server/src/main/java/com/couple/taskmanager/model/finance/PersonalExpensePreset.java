package com.couple.taskmanager.model.finance;

import com.couple.taskmanager.model.CTMUser;
import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.Data;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Data
@Entity
@Table(name = "personal_expense_presets")
public class PersonalExpensePreset {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "user_id", nullable = false)
    @JsonIgnore
    private CTMUser user;

    @Column(nullable = false, length = 80)
    private String name;

    @Column(length = 16)
    private String emoji = "✨";

    @Column(length = 32)
    private String color = "#6366f1";

    @Column(length = 200)
    private String description;

    @Column(nullable = false, columnDefinition = "BOOLEAN DEFAULT false")
    private Boolean isActive = false;

    @Column(nullable = false, columnDefinition = "BOOLEAN DEFAULT false")
    private Boolean skipHouseholdContribution = false;

    @OneToMany(mappedBy = "preset", cascade = CascadeType.ALL, orphanRemoval = true)
    @OrderBy("orderIndex ASC")
    private List<PersonalExpensePresetItem> items = new ArrayList<>();

    private Instant createdAt;
    private Instant updatedAt;

    @PrePersist
    protected void onCreate() {
        Instant now = Instant.now();
        if (this.createdAt == null) this.createdAt = now;
        this.updatedAt = now;
    }

    @PreUpdate
    protected void onUpdate() {
        this.updatedAt = Instant.now();
    }
}
