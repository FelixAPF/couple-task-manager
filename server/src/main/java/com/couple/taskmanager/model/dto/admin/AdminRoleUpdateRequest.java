package com.couple.taskmanager.model.dto.admin;

import com.couple.taskmanager.enums.UserRole;
import lombok.Data;

@Data
public class AdminRoleUpdateRequest {
    private UserRole role;
}
