package com.couple.taskmanager.model.dto.admin;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class AdminActionResultDto {
    private String message;
    private long affectedCount;
}
