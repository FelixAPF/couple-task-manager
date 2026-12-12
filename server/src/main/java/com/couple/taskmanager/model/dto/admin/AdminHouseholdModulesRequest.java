package com.couple.taskmanager.model.dto.admin;

import lombok.Data;

@Data
public class AdminHouseholdModulesRequest {
    private Boolean enableMeal;
    private Boolean enableTasks;
    private Boolean enableShoppingList;
    private Boolean enableWaysToCare;
    private Boolean enableToDoList;
    private Boolean enableWishList;
    private Boolean enableTravelChecklist;
    private Boolean enableFoodIntakeTracking;
}
