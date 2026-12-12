package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.finance.ApplyCommonExpensePresetResponse;
import com.couple.taskmanager.model.dto.finance.CommonExpensePresetDto;
import com.couple.taskmanager.model.dto.finance.CommonExpensePresetRequest;
import com.couple.taskmanager.model.finance.CommonExpense;
import com.couple.taskmanager.model.finance.CommonExpensePreset;
import com.couple.taskmanager.model.finance.CommonExpensePresetItem;
import com.couple.taskmanager.model.finance.TargetFund;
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
class CommonExpensePresetServiceTest {

    @Mock private CommonExpenseRepository commonExpenseRepository;
    @Mock private CommonExpensePresetRepository commonExpensePresetRepository;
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

    private Household householdA;
    private Household householdB;
    private CTMUser memberA;
    private CTMUser memberB;

    @BeforeEach
    void setup() {
        householdA = new Household();
        householdA.setId(1L);

        householdB = new Household();
        householdB.setId(2L);

        memberA = new CTMUser();
        memberA.setId(10L);
        memberA.setHousehold(householdA);

        memberB = new CTMUser();
        memberB.setId(20L);
        memberB.setHousehold(householdB);
    }

    @Test
    void createCommonPreset_snapshotsHouseholdExpensesAndCalculatesMonthlyTotal() {
        CommonExpense e1 = new CommonExpense();
        e1.setId("c1");
        e1.setHousehold(householdA);
        e1.setName("Loyer");
        e1.setAmount(1650.0);
        e1.setSplitType("PRORATED");
        e1.setTargetFund(TargetFund.HOUSEHOLD);

        CommonExpense e2 = new CommonExpense();
        e2.setId("c2");
        e2.setHousehold(householdA);
        e2.setName("Hydro Hiver");
        e2.setAmount(220.0);
        e2.setSplitType("EQUAL");
        e2.setTargetFund(TargetFund.ELECTRICITY);

        when(commonExpensePresetRepository.findByHouseholdIdOrderByCreatedAtAsc(1L)).thenReturn(List.of());
        when(commonExpenseRepository.findByHouseholdIdOrderByOrderIndexAsc(1L)).thenReturn(List.of(e1, e2));
        when(commonExpensePresetRepository.save(any(CommonExpensePreset.class))).thenAnswer(inv -> {
            CommonExpensePreset p = inv.getArgument(0);
            p.setId("preset-winter");
            return p;
        });

        CommonExpensePresetRequest req = new CommonExpensePresetRequest();
        req.setName("Hiver (Hydro+)");
        req.setEmoji("❄️");
        req.setColor("#3b82f6");
        req.setDescription("Chauffage élevé Dec–Mars");

        CommonExpensePresetDto dto = financeService.createCommonExpensePreset(req, memberA);

        assertEquals("preset-winter", dto.getId());
        assertEquals("Hiver (Hydro+)", dto.getName());
        assertEquals("❄️", dto.getEmoji());
        assertEquals(2, dto.getItemCount());
        assertEquals(1870.0, dto.getTotalMonthly());
        assertTrue(dto.getIsActive());
    }

    @Test
    void applyCommonPreset_replacesHouseholdExpensesAndActivatesPreset() {
        CommonExpensePreset preset = new CommonExpensePreset();
        preset.setId("preset-summer");
        preset.setHousehold(householdA);
        preset.setName("Été");
        preset.setIsActive(false);

        CommonExpensePresetItem item = new CommonExpensePresetItem();
        item.setPreset(preset);
        item.setName("Hydro Été");
        item.setAmount(95.0);
        item.setSplitType("PRORATED");
        item.setTargetFund(TargetFund.ELECTRICITY);
        item.setOrderIndex(0);
        preset.getItems().add(item);

        CommonExpense oldExpense = new CommonExpense();
        oldExpense.setId("old-1");
        oldExpense.setHousehold(householdA);
        oldExpense.setName("Hydro Hiver");

        when(commonExpensePresetRepository.findById("preset-summer")).thenReturn(Optional.of(preset));
        when(commonExpensePresetRepository.findByHouseholdIdOrderByCreatedAtAsc(1L)).thenReturn(List.of(preset));
        when(commonExpenseRepository.findByHouseholdId(1L)).thenReturn(List.of(oldExpense));
        when(commonExpenseRepository.saveAll(anyList())).thenAnswer(inv -> inv.getArgument(0));

        ApplyCommonExpensePresetResponse res = financeService.applyCommonExpensePreset("preset-summer", memberA);

        assertEquals("preset-summer", res.getAppliedPresetId());
        assertTrue(preset.getIsActive());
        verify(commonExpenseRepository).deleteAll(List.of(oldExpense));
        verify(commonExpenseRepository).flush();
        assertEquals(1, res.getExpenses().size());
        assertEquals("Hydro Été", res.getExpenses().get(0).getName());
        assertEquals(TargetFund.ELECTRICITY, res.getExpenses().get(0).getTargetFund());
        assertEquals("PRORATED", res.getExpenses().get(0).getSplitType());
    }

    @Test
    void commonPreset_deniesCrossHouseholdAccess() {
        CommonExpensePreset householdAPreset = new CommonExpensePreset();
        householdAPreset.setId("preset-a");
        householdAPreset.setHousehold(householdA);

        when(commonExpensePresetRepository.findById("preset-a")).thenReturn(Optional.of(householdAPreset));

        assertThrows(AccessDeniedException.class,
                () -> financeService.applyCommonExpensePreset("preset-a", memberB));
        assertThrows(AccessDeniedException.class,
                () -> financeService.deleteCommonExpensePreset("preset-a", memberB));
    }
}
