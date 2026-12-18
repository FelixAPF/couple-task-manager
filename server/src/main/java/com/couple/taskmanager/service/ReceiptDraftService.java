package com.couple.taskmanager.service;

import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.ParsedReceiptDto;
import com.couple.taskmanager.model.finance.GroceryTransaction;
import com.couple.taskmanager.repository.ReceiptRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Date;
import java.util.NoSuchElementException;

@Service
@RequiredArgsConstructor
@Transactional
public class ReceiptDraftService {
    private final ReceiptRepository receipts;
    private final FinanceService finance;

    public Long begin(Household household) {
        Receipt draft = new Receipt();
        draft.setHousehold(household);
        draft.setDate(new Date());
        draft.setStatus("DRAFT");
        draft.setAnalysisStatus("PROCESSING");
        return receipts.save(draft).getId();
    }

    // A server restart can interrupt an in-memory OCR job.
    @Scheduled(fixedDelay = 300000)
    public void expireInterruptedScans() {
        receipts.expireInterruptedScans(Date.from(Instant.now().minus(2, ChronoUnit.HOURS)));
    }

    public void finish(Long id, Long householdId, ParsedReceiptDto result) {
        Receipt draft = receipts.findByIdAndHouseholdId(id, householdId).orElse(null);
        if (draft == null || !"DRAFT".equals(draft.getStatus())
                || !"PROCESSING".equals(draft.getAnalysisStatus())) return;
        if (result == null || result.getItems() == null || result.getItems().isEmpty()) {
            draft.setAnalysisStatus("FAILED");
            return;
        }
        draft.setStoreName(result.getStoreName());
        draft.setExpectedSubtotal(result.getSubtotalBeforeTaxes());
        draft.setExpectedItemCount(result.getReceiptReportedItemCount());
        draft.setReceiptTax(result.getTotalReceiptTaxes());
        for (ReceiptItem item : result.getItems()) {
            item.setAssignmentType("grocery");
            append(draft, item);
        }
        draft.setAnalysisStatus("READY");
    }

    private void append(Receipt receipt, ReceiptItem item) {
        item.setId(null);
        item.setReceipt(receipt);
        receipt.getItems().add(item);
    }

    private Receipt lockDraft(Long id, CTMUser user) {
        Receipt draft = receipts.findByIdAndHouseholdId(id, user.getHousehold().getId())
                .orElseThrow(NoSuchElementException::new);
        if (!"DRAFT".equals(draft.getStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Facture déjà finalisée.");
        }
        return draft;
    }

    public void delete(Long id, CTMUser user) {
        receipts.delete(lockDraft(id, user));
    }

    // Older clients post their own SPEND after a successful POST/PUT.
    public Receipt saveLegacy(Long id, Receipt input, CTMUser user) {
        return persist(id, input, user, false);
    }

    public Receipt save(Long id, Receipt input, CTMUser user) {
        return persist(id, input, user, true);
    }

    private Receipt persist(Long id, Receipt input, CTMUser user, boolean postSpend) {
        Receipt receipt = id == null ? new Receipt() : lockDraft(id, user);
        if (receipt.getAnalysisStatus() != null && !"READY".equals(receipt.getAnalysisStatus())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Analyse indisponible.");
        }
        boolean confirmed = "COMPLETED".equals(input.getStatus());
        if ((!confirmed && !"DRAFT".equals(input.getStatus())) || input.getItems() == null
                || input.getTotals() == null || (confirmed && (input.getItems().isEmpty()
                || input.getTotals().get("grocery") == null))) {
            throw new IllegalArgumentException("Facture incomplète.");
        }
        receipt.setHousehold(user.getHousehold());
        receipt.setStatus(input.getStatus());
        receipt.setStoreName(input.getStoreName());
        if (id == null) receipt.setDate(input.getDate() == null ? new Date() : input.getDate());
        receipt.setReceiptTax(input.getReceiptTax());
        receipt.getTotals().clear();
        receipt.getTotals().putAll(input.getTotals());
        receipt.getItems().clear();
        input.getItems().forEach(item -> append(receipt, item));
        if (id == null) receipts.save(receipt);
        if (confirmed) {
            double amount = receipt.getTotals().get("grocery");
            if (!Double.isFinite(amount)) throw new IllegalArgumentException("Montant invalide.");
            receipt.setGroceryTotal(amount);
            if (postSpend && amount > 0) {
                GroceryTransaction tx = new GroceryTransaction();
                String store = receipt.getStoreName();
                tx.setStoreName(store == null || store.isBlank() ? "Épicerie" : store);
                tx.setDescription("Facture " + tx.getStoreName());
                tx.setTransactionType("SPEND");
                tx.setAmount(amount);
                tx.setDate(receipt.getDate());
                finance.addGroceryTransaction(tx, user);
            }
        }
        return receipt;
    }
}
