package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.TransferStatus;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.finance.CreatePendingTransferRequest;
import com.couple.taskmanager.model.dto.finance.PendingTransferDto;
import com.couple.taskmanager.model.finance.PendingTransfer;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.finance.PendingTransferRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

@Service
@RequiredArgsConstructor
public class PendingTransferService {

    private final PendingTransferRepository repository;
    private final CTMUserRepository userRepository;
    private final HouseholdRepository householdRepository;
    private final FirebaseMessagingService firebaseMessagingService;

    public List<PendingTransferDto> listForHousehold(CTMUser currentUser) {
        Long householdId = requireHouseholdId(currentUser);
        return repository.findAllByHouseholdIdOrderByCreatedAtDesc(householdId)
                .stream()
                .map(t -> new PendingTransferDto(t, currentUser))
                .toList();
    }

    @Transactional
    public PendingTransferDto create(CreatePendingTransferRequest request, CTMUser currentUser) {
        Long householdId = requireHouseholdId(currentUser);
        Household household = householdRepository.findById(householdId)
                .orElseThrow(() -> new NoSuchElementException("Household not found"));

        if (request.getFromUserId() == null || request.getToUserId() == null) {
            throw new IllegalArgumentException("Les deux membres du foyer sont requis.");
        }
        if (Objects.equals(request.getFromUserId(), request.getToUserId())) {
            throw new IllegalArgumentException("Le prêteur et l'emprunteur doivent être deux personnes différentes.");
        }
        if (request.getAmount() == null || request.getAmount() <= 0) {
            throw new IllegalArgumentException("Le montant doit être supérieur à 0.");
        }

        CTMUser fromUser = userRepository.findById(request.getFromUserId())
                .orElseThrow(() -> new NoSuchElementException("Prêteur introuvable"));
        CTMUser toUser = userRepository.findById(request.getToUserId())
                .orElseThrow(() -> new NoSuchElementException("Emprunteur introuvable"));

        if (!Objects.equals(fromUser.getHousehold().getId(), householdId)
                || !Objects.equals(toUser.getHousehold().getId(), householdId)) {
            throw new AccessDeniedException("Les membres sélectionnés n'appartiennent pas à votre foyer.");
        }

        PendingTransfer transfer = new PendingTransfer();
        transfer.setHousehold(household);
        transfer.setFromUser(fromUser);
        transfer.setToUser(toUser);
        transfer.setCreatedBy(currentUser);
        transfer.setAmount(Math.round(request.getAmount() * 100.0) / 100.0);
        transfer.setDescription(request.getDescription() != null ? request.getDescription().trim() : null);
        transfer.setStatus(TransferStatus.PENDING);
        transfer.setCreatedAt(new Date());

        PendingTransfer saved = repository.save(transfer);

        // Notify implicated member(s) other than the creator
        String reasonPart = (saved.getDescription() != null && !saved.getDescription().isBlank())
                ? " (" + saved.getDescription() + ")"
                : "";
        String body = String.format(Locale.CANADA_FRENCH,
                "%s a ajouté un transfert de %.2f$%s : %s doit rembourser %s.",
                currentUser.getName(), saved.getAmount(), reasonPart, toUser.getName(), fromUser.getName());

        if (!Objects.equals(fromUser.getId(), currentUser.getId())) {
            firebaseMessagingService.sendNotificationWithNavigation(
                    fromUser,
                    "Nouveau transfert enregistré",
                    body,
                    "FINANCE_TRANSFER",
                    saved.getId()
            );
        }
        if (!Objects.equals(toUser.getId(), currentUser.getId())) {
            firebaseMessagingService.sendNotificationWithNavigation(
                    toUser,
                    "Nouveau transfert à rembourser",
                    body,
                    "FINANCE_TRANSFER",
                    saved.getId()
            );
        }

        return new PendingTransferDto(saved, currentUser);
    }

    @Transactional
    public PendingTransferDto markAsPaid(Long id, CTMUser currentUser) {
        Long householdId = requireHouseholdId(currentUser);
        PendingTransfer transfer = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(() -> new NoSuchElementException("Transfert introuvable."));

        verifyImplicatedUser(transfer, currentUser);

        if (transfer.getStatus() != TransferStatus.PENDING) {
            throw new IllegalArgumentException("Ce transfert n'est pas en attente de paiement.");
        }

        transfer.setStatus(TransferStatus.AWAITING_VALIDATION);
        transfer.setMarkedPaidBy(currentUser);
        transfer.setMarkedPaidAt(new Date());

        PendingTransfer saved = repository.save(transfer);

        CTMUser otherUser = getOtherImplicatedUser(saved, currentUser);
        String reasonPart = (saved.getDescription() != null && !saved.getDescription().isBlank())
                ? " (" + saved.getDescription() + ")"
                : "";
        String body = String.format(Locale.CANADA_FRENCH,
                "%s a marqué le transfert de %.2f$%s comme payé. Veuillez valider pour confirmer.",
                currentUser.getName(), saved.getAmount(), reasonPart);

        firebaseMessagingService.sendNotificationWithNavigation(
                otherUser,
                "Validation de transfert requise",
                body,
                "FINANCE_TRANSFER",
                saved.getId()
        );

        return new PendingTransferDto(saved, currentUser);
    }

    @Transactional
    public PendingTransferDto validateTransfer(Long id, CTMUser currentUser) {
        Long householdId = requireHouseholdId(currentUser);
        PendingTransfer transfer = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(() -> new NoSuchElementException("Transfert introuvable."));

        verifyImplicatedUser(transfer, currentUser);

        if (transfer.getStatus() != TransferStatus.AWAITING_VALIDATION) {
            throw new IllegalArgumentException("Ce transfert n'est pas en attente de validation.");
        }
        if (transfer.getMarkedPaidBy() != null && Objects.equals(transfer.getMarkedPaidBy().getId(), currentUser.getId())) {
            throw new AccessDeniedException("L'autre personne impliquée doit valider ce paiement.");
        }

        transfer.setStatus(TransferStatus.PAID);
        transfer.setValidatedBy(currentUser);
        transfer.setValidatedAt(new Date());

        PendingTransfer saved = repository.save(transfer);

        CTMUser initiator = saved.getMarkedPaidBy() != null
                ? saved.getMarkedPaidBy()
                : getOtherImplicatedUser(saved, currentUser);
        String reasonPart = (saved.getDescription() != null && !saved.getDescription().isBlank())
                ? " (" + saved.getDescription() + ")"
                : "";
        String body = String.format(Locale.CANADA_FRENCH,
                "%s a validé le paiement de %.2f$%s.",
                currentUser.getName(), saved.getAmount(), reasonPart);

        firebaseMessagingService.sendNotificationWithNavigation(
                initiator,
                "Transfert validé",
                body,
                "FINANCE_TRANSFER",
                saved.getId()
        );

        return new PendingTransferDto(saved, currentUser);
    }

    @Transactional
    public PendingTransferDto rejectTransfer(Long id, CTMUser currentUser) {
        Long householdId = requireHouseholdId(currentUser);
        PendingTransfer transfer = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(() -> new NoSuchElementException("Transfert introuvable."));

        verifyImplicatedUser(transfer, currentUser);

        if (transfer.getStatus() != TransferStatus.AWAITING_VALIDATION) {
            throw new IllegalArgumentException("Ce transfert n'est pas en attente de validation.");
        }
        if (transfer.getMarkedPaidBy() != null && Objects.equals(transfer.getMarkedPaidBy().getId(), currentUser.getId())) {
            throw new AccessDeniedException("Seule l'autre personne impliquée peut refuser cette validation.");
        }

        CTMUser initiator = savedOrMarkedPaidBy(transfer, currentUser);
        transfer.setStatus(TransferStatus.PENDING);
        transfer.setMarkedPaidBy(null);
        transfer.setMarkedPaidAt(null);

        PendingTransfer saved = repository.save(transfer);

        String reasonPart = (saved.getDescription() != null && !saved.getDescription().isBlank())
                ? " (" + saved.getDescription() + ")"
                : "";
        String body = String.format(Locale.CANADA_FRENCH,
                "%s n'a pas confirmé la réception du paiement de %.2f$%s.",
                currentUser.getName(), saved.getAmount(), reasonPart);

        firebaseMessagingService.sendNotificationWithNavigation(
                initiator,
                "Paiement non confirmé",
                body,
                "FINANCE_TRANSFER",
                saved.getId()
        );

        return new PendingTransferDto(saved, currentUser);
    }

    @Transactional
    public void delete(Long id, CTMUser currentUser) {
        Long householdId = requireHouseholdId(currentUser);
        PendingTransfer transfer = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(() -> new NoSuchElementException("Transfert introuvable."));
        repository.delete(transfer);
    }

    private Long requireHouseholdId(CTMUser user) {
        if (user == null || user.getHousehold() == null || user.getHousehold().getId() == null) {
            throw new AccessDeniedException("Aucun foyer associé à cet utilisateur.");
        }
        return user.getHousehold().getId();
    }

    private void verifyImplicatedUser(PendingTransfer transfer, CTMUser currentUser) {
        Long userId = currentUser.getId();
        boolean isFrom = transfer.getFromUser() != null && Objects.equals(transfer.getFromUser().getId(), userId);
        boolean isTo = transfer.getToUser() != null && Objects.equals(transfer.getToUser().getId(), userId);
        if (!isFrom && !isTo) {
            throw new AccessDeniedException("Vous n'êtes pas impliqué dans ce transfert.");
        }
    }

    private CTMUser getOtherImplicatedUser(PendingTransfer transfer, CTMUser currentUser) {
        if (transfer.getFromUser() != null && Objects.equals(transfer.getFromUser().getId(), currentUser.getId())) {
            return transfer.getToUser();
        }
        return transfer.getFromUser();
    }

    private CTMUser savedOrMarkedPaidBy(PendingTransfer transfer, CTMUser currentUser) {
        return transfer.getMarkedPaidBy() != null
                ? transfer.getMarkedPaidBy()
                : getOtherImplicatedUser(transfer, currentUser);
    }
}
