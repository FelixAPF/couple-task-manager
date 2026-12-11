package com.couple.taskmanager.model.dto.finance;

import com.couple.taskmanager.model.finance.PersonalExpensePresetItem;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
public class PersonalExpensePresetItemDto {
    private String id;
    private String name;
    private Double amount;
    private String frequency;
    private String targetBankAccountId;
    private String targetSubAccountId;
    private Boolean isGrocery;
    private String color;
    private Integer orderIndex;

    public PersonalExpensePresetItemDto(PersonalExpensePresetItem item) {
        this.id = item.getId();
        this.name = item.getName();
        this.amount = item.getAmount();
        this.frequency = item.getFrequency();
        this.targetBankAccountId = item.getTargetBankAccountId();
        this.targetSubAccountId = item.getTargetSubAccountId();
        this.isGrocery = item.getIsGrocery();
        this.color = item.getColor();
        this.orderIndex = item.getOrderIndex();
    }
}
