package com.couple.taskmanager.model.finance;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.Data;

@Data
@Entity
@Table(name = "common_expense_preset_items")
public class CommonExpensePresetItem {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "preset_id", nullable = false)
    @JsonIgnore
    private CommonExpensePreset preset;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false)
    private Double amount;

    @Column(nullable = false)
    private String splitType;

    @Enumerated(EnumType.STRING)
    private TargetFund targetFund;

    @Column(name = "color")
    private String color = "#10b981";

    @Column(name = "order_index")
    private Integer orderIndex = 0;
}
