package com.couple.taskmanager.model.dto.finance;

import lombok.Data;
import java.util.List;

@Data
public class PersonalExpensePresetRequest {
    private String name;
    private String emoji;
    private String color;
    private String description;
    private Boolean skipHouseholdContribution;
    private Boolean overwriteWithCurrent;
    private List<PersonalExpensePresetItemDto> items;
}
