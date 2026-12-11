package com.couple.taskmanager.model;

import com.couple.taskmanager.enums.Store;
import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Date;

@Entity
@Table(
    name = "grocery_catalog_item",
    indexes = {
        @Index(name = "idx_catalog_household_norm", columnList = "household_id, normalized_key"),
        @Index(name = "idx_catalog_household_skel", columnList = "household_id, skeleton_key")
    }
)
@Data
@NoArgsConstructor
@AllArgsConstructor
public class GroceryCatalogItem {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "household_id", nullable = false)
    @JsonIgnore
    private Household household;

    @Column(nullable = false)
    private String name;

    @Column(name = "normalized_key", nullable = false)
    private String normalizedKey;

    @Column(name = "skeleton_key", nullable = false)
    private String skeletonKey;

    @Enumerated(EnumType.STRING)
    private Store defaultStore;

    private String defaultUnit;

    @Column(nullable = false)
    private Integer usageCount = 1;

    @Column(nullable = false)
    private Boolean hidden = false;

    private Date lastUsedAt;
}
