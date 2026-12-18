package com.couple.taskmanager.service;

import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.ParsedReceiptDto;
import com.couple.taskmanager.repository.ReceiptRepository;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.NoSuchElementException;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@Transactional
class ReceiptDraftIntegrationTest {
    @Autowired ReceiptDraftService drafts;
    @Autowired ReceiptRepository receipts;
    @Autowired FinanceService finance;
    @Autowired EntityManager em;
    Household household = new Household();
    CTMUser user = new CTMUser();
    ParsedReceiptDto scan = new ParsedReceiptDto();
    Long id;

    @BeforeEach
    void submit() {
        em.persist(household);
        user.setEmail("receipt@example.org");
        user.setPassword("test");
        user.setHousehold(household);
        em.persist(user);
        ReceiptItem item = new ReceiptItem();
        item.setName("Milk");
        item.setPrice(5.0);
        scan.setItems(List.of(item));
        scan.setStoreName("Market");
        scan.setTotalReceiptTaxes(0.25);
        scan.setReceiptReportedItemCount(1);
        id = drafts.begin(household);
        em.flush();
        em.clear();
    }

    @Test
    void reviewAndSaveBeforeConfirmingOnce() {
        assertEquals("PROCESSING", receipts.findById(id).orElseThrow().getAnalysisStatus());
        drafts.finish(id, household.getId(), scan);
        em.flush();
        em.clear();
        Receipt review = receipts.findById(id).orElseThrow();
        assertEquals("DRAFT", review.getStatus());
        assertEquals("READY", review.getAnalysisStatus());
        assertEquals(0.25, review.getReceiptTax());
        assertEquals(1, review.getExpectedItemCount());
        assertEquals("grocery", review.getItems().get(0).getAssignmentType());
        review.getTotals().size();
        em.clear();
        drafts.saveLegacy(id, review, user);
        em.flush();
        em.clear();
        assertTrue(finance.getGroceryTransactions(household).isEmpty());
        review.setStatus("COMPLETED");
        review.getTotals().put("grocery", 5.25);
        drafts.save(id, review, user);
        em.flush();
        em.clear();
        assertThrows(ResponseStatusException.class, () -> drafts.save(id, review, user));
        assertThrows(ResponseStatusException.class, () -> drafts.delete(id, user));
        var transactions = finance.getGroceryTransactions(household);
        assertEquals(1, transactions.size());
        assertEquals("SPEND", transactions.get(0).getTransactionType());
        assertEquals(5.25, transactions.get(0).getAmount());
    }

    @Test
    void legacyClientsPostTheirOwnSpend() {
        drafts.finish(id, household.getId(), scan);
        Receipt input = new Receipt();
        input.setStatus("COMPLETED");
        input.getItems().add(new ReceiptItem());
        input.getTotals().put("grocery", 5.25);
        drafts.saveLegacy(id, input, user);
        em.flush();
        assertTrue(finance.getGroceryTransactions(household).isEmpty());
    }

    @Test
    void deletionWinsAgainstLateResult() {
        drafts.delete(id, user);
        em.flush();
        em.clear();
        drafts.finish(id, household.getId(), scan);
        assertFalse(receipts.existsById(id));
        assertTrue(finance.getGroceryTransactions(household).isEmpty());
    }

    @Test
    void failedDraftIsDeletableOnlyByItsHousehold() {
        drafts.finish(id, household.getId(), null);
        assertEquals("FAILED", receipts.findById(id).orElseThrow().getAnalysisStatus());
        CTMUser other = new CTMUser();
        other.setHousehold(new Household());
        other.getHousehold().setId(-1L);
        assertThrows(NoSuchElementException.class, () -> drafts.delete(id, other));
        drafts.delete(id, user);
        assertFalse(receipts.existsById(id));
    }
}
