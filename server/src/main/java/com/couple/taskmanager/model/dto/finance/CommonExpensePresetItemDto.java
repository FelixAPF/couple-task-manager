package com.couple.taskmanager.model.dto.finance;

import com.couple.taskmanager.model.finance.CommonExpensePresetItem;
import com.couple.taskmanager.model.finance.TargetFund;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
public class CommonExpensePresetItemDto {
    private String id;
    private String name;
    private Double amount;
    private String splitType;
    private TargetFund targetFund;
    private String color;
    private Integer orderIndex;

    public CommonExpensePresetItemDto(CommonExpensePresetItem item) {
        this.id = item.getId();
        this.name = item.getName();
        this.amount = item.getAmount();
        this.splitType = item.getSplitType();
        this.targetFund = item.getTargetFund();
        this.color = item.getColor();
        this.orderIndex = item.getOrderIndex();
    }
}
