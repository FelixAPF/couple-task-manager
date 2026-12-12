package com.couple.taskmanager.model.dto.admin;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Date;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class AdminHouseholdDto {
    private Long id;
    private String name;
    private String householdJoinKey;
    private Date createdDate;
    private long usersCount;
    private long recipesCount;
    private long tasksCount;
    private long mealsCount;
    private long shoppingItemsCount;
    private Boolean enableMeal;
    private Boolean enableTasks;
    private Boolean enableShoppingList;
    private Boolean enableWaysToCare;
    private Boolean enableToDoList;
    private Boolean enableWishList;
    private Boolean enableTravelChecklist;
    private Boolean enableFoodIntakeTracking;
    private List<AdminHouseholdMemberSummaryDto> members;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    public static class AdminHouseholdMemberSummaryDto {
        private Long id;
        private String name;
        private String email;
        private String role;
        private Integer rewardPoints;
    }
}
