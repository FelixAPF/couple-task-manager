package com.couple.taskmanager.model.dto.admin;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.Instant;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class AdminUserDto {
    private Long id;
    private String name;
    private String email;
    private String role;
    private Long householdId;
    private String householdName;
    private Integer rewardPoints;
    private String rewardColor;
    private String imageUrl;
    private long activeSessionsCount;
    private long pushDevicesCount;
    private Instant lastLoginAt;
}
