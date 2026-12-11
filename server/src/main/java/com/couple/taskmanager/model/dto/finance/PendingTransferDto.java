package com.couple.taskmanager.model.dto.finance;

import com.couple.taskmanager.enums.TransferStatus;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.finance.PendingTransfer;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.Date;
import java.util.Objects;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class PendingTransferDto {
    private Long id;
    private Long fromUserId;
    private String fromUserName;
    private String fromUserImageUrl;
    private Long toUserId;
    private String toUserName;
    private String toUserImageUrl;
    private Long createdById;
    private String createdByName;
    private Double amount;
    private String description;
    private TransferStatus status;
    private Long markedPaidById;
    private String markedPaidByName;
    private Long validatedById;
    private String validatedByName;
    private Date createdAt;
    private Date markedPaidAt;
    private Date validatedAt;
    private boolean canMarkPaid;
    private boolean canValidate;

    public PendingTransferDto(PendingTransfer transfer, CTMUser currentUser) {
        this.id = transfer.getId();
        if (transfer.getFromUser() != null) {
            this.fromUserId = transfer.getFromUser().getId();
            this.fromUserName = transfer.getFromUser().getName();
            this.fromUserImageUrl = transfer.getFromUser().getImageUrl();
        }
        if (transfer.getToUser() != null) {
            this.toUserId = transfer.getToUser().getId();
            this.toUserName = transfer.getToUser().getName();
            this.toUserImageUrl = transfer.getToUser().getImageUrl();
        }
        if (transfer.getCreatedBy() != null) {
            this.createdById = transfer.getCreatedBy().getId();
            this.createdByName = transfer.getCreatedBy().getName();
        }
        this.amount = transfer.getAmount();
        this.description = transfer.getDescription();
        this.status = transfer.getStatus() != null ? transfer.getStatus() : TransferStatus.PENDING;
        if (transfer.getMarkedPaidBy() != null) {
            this.markedPaidById = transfer.getMarkedPaidBy().getId();
            this.markedPaidByName = transfer.getMarkedPaidBy().getName();
        }
        if (transfer.getValidatedBy() != null) {
            this.validatedById = transfer.getValidatedBy().getId();
            this.validatedByName = transfer.getValidatedBy().getName();
        }
        this.createdAt = transfer.getCreatedAt();
        this.markedPaidAt = transfer.getMarkedPaidAt();
        this.validatedAt = transfer.getValidatedAt();

        Long currentId = currentUser != null ? currentUser.getId() : null;
        boolean isImplicated = currentId != null && (Objects.equals(currentId, this.fromUserId) || Objects.equals(currentId, this.toUserId));

        this.canMarkPaid = isImplicated && this.status == TransferStatus.PENDING;
        this.canValidate = isImplicated
                && this.status == TransferStatus.AWAITING_VALIDATION
                && !Objects.equals(currentId, this.markedPaidById);
    }
}
