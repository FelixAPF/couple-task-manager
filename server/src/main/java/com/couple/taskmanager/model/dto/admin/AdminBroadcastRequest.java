package com.couple.taskmanager.model.dto.admin;

import lombok.Data;

@Data
public class AdminBroadcastRequest {
    /** ALL, HOUSEHOLD, or USER */
    private String scope;
    private Long targetId;
    private String title;
    private String message;
    private String type;
}
