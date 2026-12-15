package com.couple.taskmanager.model;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** Durable acknowledgement for retries after a lost HTTP response. No grocery details. */
@Entity
@Getter
@NoArgsConstructor
public class ShoppingReceipt {
    @Id
    private String operationKey;
    private Long resultId;

    public ShoppingReceipt(String operationKey, Long resultId) {
        this.operationKey = operationKey;
        this.resultId = resultId;
    }
}
