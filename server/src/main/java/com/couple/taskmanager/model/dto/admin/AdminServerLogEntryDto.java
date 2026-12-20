package com.couple.taskmanager.model.dto.admin;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class AdminServerLogEntryDto {
    private long id;
    private String timestamp;
    private String level;
    private String logger;
    private String thread;
    private String message;
    private String detail;
}
