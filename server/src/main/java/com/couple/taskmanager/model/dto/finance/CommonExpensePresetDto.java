package com.couple.taskmanager.model.dto.finance;

import lombok.Data;
import java.time.Instant;
import java.util.List;

@Data
public class CommonExpensePresetDto {
    private String id;
    private String name;
    private String emoji;
    private String color;
    private String description;
    private Boolean isActive;
    private Integer itemCount;
    private Double totalMonthly;
    private List<CommonExpensePresetItemDto> items;
    private Instant createdAt;
    private Instant updatedAt;
}
