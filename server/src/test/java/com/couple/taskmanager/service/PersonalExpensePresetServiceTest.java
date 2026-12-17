package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.dto.finance.ApplyPersonalExpensePresetResponse;
import com.couple.taskmanager.model.dto.finance.PersonalExpensePresetDto;
import com.couple.taskmanager.model.dto.finance.PersonalExpensePresetRequest;
import com.couple.taskmanager.model.finance.PersonalExpense;
import com.couple.taskmanager.model.finance.PersonalExpensePreset;
import com.couple.taskmanager.model.finance.PersonalExpensePresetItem;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.finance.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PersonalExpensePresetServiceTest {

    @Mock private CommonExpenseRepository commonExpenseRepository;
    @Mock private BankAccountRepository bankAccountRepository;
    @Mock private SubAccountRepository subAccountRepository;
    @Mock private PersonalExpenseRepository personalExpenseRepository;
    @Mock private PersonalExpensePresetRepository personalExpensePresetRepository;
    @Mock private PaycheckConfigRepository paycheckConfigRepository;
    @Mock private GroceryFundRepository groceryFundRepository;
    @Mock private ElectricityFundRepository electricityFundRepository;
    @Mock private HouseholdFundRepository householdFundRepository;
    @Mock private GroceryTransactionRepository groceryTransactionRepository;
    @Mock private HouseholdTransactionRepository householdTransactionRepository;
    @Mock private ElectricityTransactionRepository electricityTransactionRepository;
    @Mock private CTMUserRepository userRepository;
    @Mock private HouseholdRepository householdRepository;
    @Mock private FirebaseMessagingService firebaseMessagingService;

    @InjectMocks
    private FinanceService financeService;

    private CTMUser owner;
    private CTMUser intruder;

    @BeforeEach
    void setup() {
        owner = new CTMUser();
        owner.setId(10L);
        owner.setName("Felix");

        intruder = new CTMUser();
        intruder.setId(99L);
        intruder.setName("Other");
    }

    @Test
    void personalContributionCanBeSkippedAndRestoredWithoutEditingHouseholdFunds() {
        var preset = new PersonalExpensePreset();
        preset.setUser(owner);
        preset.setId("third-pay");
        when(personalExpensePresetRepository.findById("third-pay")).thenReturn(Optional.of(preset));
        when(personalExpensePresetRepository.save(preset)).thenReturn(preset);
        var request = new PersonalExpensePresetRequest();
        assertFalse(financeService.updatePersonalExpensePreset("third-pay", request, owner).getSkipHouseholdContribution());
        request.setSkipHouseholdContribution(true);
        assertTrue(financeService.updatePersonalExpensePreset("third-pay", request, owner).getSkipHouseholdContribution());
        request.setSkipHouseholdContribution(null);
        assertTrue(financeService.updatePersonalExpensePreset("third-pay", request, owner).getSkipHouseholdContribution());
        request.setSkipHouseholdContribution(false);
        assertFalse(financeService.updatePersonalExpensePreset("third-pay", request, owner).getSkipHouseholdContribution());
        org.mockito.Mockito.verifyNoInteractions(commonExpenseRepository, householdFundRepository,
                electricityFundRepository, groceryFundRepository);
    }

    @Test
    void createPreset_snapshotsCurrentPersonalExpensesAndCalculatesMonthlyTotal() {
        PersonalExpense e1 = new PersonalExpense();
        e1.setId("e1");
        e1.setUser(owner);
        e1.setName("Épargne CELI");
        e1.setAmount(200.0);
        e1.setFrequency("Aux 2 semaines"); // 200 * 2 = 400/mo
        e1.setTargetBankAccountId("bank-bmo");
        e1.setTargetSubAccountId("sub-celi");

        PersonalExpense e2 = new PersonalExpense();
        e2.setId("e2");
        e2.setUser(owner);
        e2.setName("Cellulaire");
        e2.setAmount(55.0);
        e2.setFrequency("Mensuel"); // 55/mo
        e2.setTargetBankAccountId("bank-bnc");
        e2.setTargetSubAccountId("sub-bills");

        when(personalExpensePresetRepository.findByUserIdOrderByCreatedAtAsc(10L)).thenReturn(List.of());
        when(personalExpenseRepository.findByUserIdOrderByOrderIndexAsc(10L)).thenReturn(List.of(e1, e2));
        when(personalExpensePresetRepository.save(any(PersonalExpensePreset.class))).thenAnswer(inv -> {
            PersonalExpensePreset p = inv.getArgument(0);
            p.setId("preset-nov");
            return p;
        });

        PersonalExpensePresetRequest req = new PersonalExpensePresetRequest();
        req.setName("Fin QPP (Nov+)");
        req.setEmoji("🚀");
        req.setColor("#10b981");
        req.setDescription("Plus de retenues RRQ");

        req.setSkipHouseholdContribution(true);
        PersonalExpensePresetDto dto = financeService.createPersonalExpensePreset(req, owner);
        assertTrue(dto.getSkipHouseholdContribution());

        assertEquals("preset-nov", dto.getId());
        assertEquals("Fin QPP (Nov+)", dto.getName());
        assertEquals("🚀", dto.getEmoji());
        assertEquals(2, dto.getItemCount());
        assertEquals(455.0, dto.getTotalMonthly());
        assertTrue(dto.getIsActive());
    }

    @Test
    void applyPreset_replacesExistingExpensesAndMarksPresetActive() {
        PersonalExpensePreset targetPreset = new PersonalExpensePreset();
        targetPreset.setId("preset-nov");
        targetPreset.setUser(owner);
        targetPreset.setName("Fin QPP");
        targetPreset.setIsActive(false);

        PersonalExpensePresetItem item = new PersonalExpensePresetItem();
        item.setPreset(targetPreset);
        item.setName("Investissement");
        item.setAmount(350.0);
        item.setFrequency("Aux 2 semaines");
        item.setTargetBankAccountId("bank-scotia");
        item.setTargetSubAccountId("sub-inv");
        item.setOrderIndex(0);
        targetPreset.getItems().add(item);

        PersonalExpense oldExpense = new PersonalExpense();
        oldExpense.setId("old-1");
        oldExpense.setUser(owner);
        oldExpense.setName("Ancien budget");

        when(personalExpensePresetRepository.findById("preset-nov")).thenReturn(Optional.of(targetPreset));
        when(personalExpensePresetRepository.findByUserIdOrderByCreatedAtAsc(10L)).thenReturn(List.of(targetPreset));
        when(personalExpenseRepository.findByUserId(10L)).thenReturn(List.of(oldExpense));
        when(personalExpenseRepository.saveAll(anyList())).thenAnswer(inv -> inv.getArgument(0));

        ApplyPersonalExpensePresetResponse response = financeService.applyPersonalExpensePreset("preset-nov", owner);

        assertEquals("preset-nov", response.getAppliedPresetId());
        assertTrue(targetPreset.getIsActive());
        verify(personalExpenseRepository).deleteAll(List.of(oldExpense));
        verify(personalExpenseRepository).flush();
        assertEquals(1, response.getExpenses().size());
        assertEquals("Investissement", response.getExpenses().get(0).getName());
        assertEquals(350.0, response.getExpenses().get(0).getAmount());
        assertEquals("bank-scotia", response.getExpenses().get(0).getTargetBankAccountId());
    }

    @Test
    void applyPreset_deniesCrossUserAccess() {
        PersonalExpensePreset otherUsersPreset = new PersonalExpensePreset();
        otherUsersPreset.setId("preset-other");
        otherUsersPreset.setUser(owner);

        when(personalExpensePresetRepository.findById("preset-other")).thenReturn(Optional.of(otherUsersPreset));

        assertThrows(AccessDeniedException.class,
                () -> financeService.applyPersonalExpensePreset("preset-other", intruder));
        assertThrows(AccessDeniedException.class,
                () -> financeService.deletePersonalExpensePreset("preset-other", intruder));
    }
}
