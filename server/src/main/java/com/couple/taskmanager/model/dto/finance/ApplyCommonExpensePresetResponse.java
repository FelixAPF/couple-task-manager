package com.couple.taskmanager.model.dto.finance;

import com.couple.taskmanager.model.finance.CommonExpense;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ApplyCommonExpensePresetResponse {
    private String appliedPresetId;
    private List<CommonExpense> expenses;
}
