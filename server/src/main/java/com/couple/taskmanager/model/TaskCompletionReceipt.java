package com.couple.taskmanager.model;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;

/** Durable idempotency receipt for offline-queued task complete/skip actions. */
@Entity
@Table(name = "task_completion_receipts")
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
public class TaskCompletionReceipt {
    @Id
    private String id;
    private Long taskId;
    private String status;
    private Instant createdAt;
}
