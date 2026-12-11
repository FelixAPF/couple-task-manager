package com.couple.taskmanager.model.dto;

import com.couple.taskmanager.enums.Store;
import com.couple.taskmanager.model.GroceryCatalogItem;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class GrocerySuggestionDto {
    private Long id;
    private String name;
    private Store defaultStore;
    private String defaultUnit;
    private Integer usageCount;

    public GrocerySuggestionDto(GroceryCatalogItem item) {
        this.id = item.getId();
        this.name = item.getName();
        this.defaultStore = item.getDefaultStore();
        this.defaultUnit = item.getDefaultUnit();
        this.usageCount = item.getUsageCount();
    }
}
