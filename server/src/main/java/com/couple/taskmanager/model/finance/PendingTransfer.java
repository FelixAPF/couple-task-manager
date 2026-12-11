package com.couple.taskmanager.model.finance;

import com.couple.taskmanager.enums.TransferStatus;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Date;

@Entity
@Table(name = "pending_transfers")
@Data
@NoArgsConstructor
@AllArgsConstructor
public class PendingTransfer {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "household_id", nullable = false)
    @JsonIgnore
    private Household household;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "from_user_id", nullable = false)
    private CTMUser fromUser;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "to_user_id", nullable = false)
    private CTMUser toUser;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "created_by_id")
    private CTMUser createdBy;

    @Column(nullable = false)
    private Double amount;

    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false)
    private TransferStatus status = TransferStatus.PENDING;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "marked_paid_by_id")
    private CTMUser markedPaidBy;

    @ManyToOne(fetch = FetchType.EAGER)
    @JoinColumn(name = "validated_by_id")
    private CTMUser validatedBy;

    private Date createdAt;
    private Date markedPaidAt;
    private Date validatedAt;
}
