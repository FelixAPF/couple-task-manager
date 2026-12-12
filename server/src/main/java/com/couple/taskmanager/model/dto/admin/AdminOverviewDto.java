package com.couple.taskmanager.model.dto.admin;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class AdminOverviewDto {
    private long totalHouseholds;
    private long totalUsers;
    private long totalAdmins;
    private long totalRecipes;
    private long totalTasks;
    private long totalMeals;
    private long totalShoppingItems;
    private long pendingShoppingItems;
    private long totalLetters;
    private long totalReceipts;
    private long totalBlindBoxUnlocks;
    private long activeRefreshSessions;
    private long registeredPushDevices;
    private String appVersion;
    private boolean partnerInspectionAllowed;
    private boolean geminiConfigured;
    private boolean firebaseConfigured;
}
