package com.couple.taskmanager.model.dto.finance;

import lombok.Data;
import java.time.Instant;
import java.util.List;

@Data
public class PersonalExpensePresetDto {
    private String id;
    private String name;
    private String emoji;
    private String color;
    private String description;
    private Boolean skipHouseholdContribution;
    private Boolean isActive;
    private Integer itemCount;
    private Double totalMonthly;
    private List<PersonalExpensePresetItemDto> items;
    private Instant createdAt;
    private Instant updatedAt;
}
