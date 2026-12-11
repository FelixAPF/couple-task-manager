package com.couple.taskmanager.model.dto.finance;

import com.couple.taskmanager.model.finance.PersonalExpense;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ApplyPersonalExpensePresetResponse {
    private String appliedPresetId;
    private List<PersonalExpense> expenses;
}
