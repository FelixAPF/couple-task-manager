package com.couple.taskmanager.model.dto.finance;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class CreatePendingTransferRequest {
    private Long fromUserId;
    private Long toUserId;
    private Double amount;
    private String description;
}
