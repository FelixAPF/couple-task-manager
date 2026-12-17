package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.finance.*;
import com.couple.taskmanager.model.finance.*;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.finance.*;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Optional;
import java.util.logging.Logger;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class FinanceService {

    private final CommonExpenseRepository commonExpenseRepository;
    private final CommonExpensePresetRepository commonExpensePresetRepository;
    private final BankAccountRepository bankAccountRepository;
    private final SubAccountRepository subAccountRepository;
    private final PersonalExpenseRepository personalExpenseRepository;
    private final PersonalExpensePresetRepository personalExpensePresetRepository;
    private final PaycheckConfigRepository paycheckConfigRepository;
    private final GroceryFundRepository groceryFundRepository;
    private final ElectricityFundRepository electricityFundRepository;
    private final HouseholdFundRepository householdFundRepository;
    private final GroceryTransactionRepository groceryTransactionRepository;
    private final HouseholdTransactionRepository householdTransactionRepository;
    private final ElectricityTransactionRepository electricityTransactionRepository;
    private final CTMUserRepository userRepository;
    private final HouseholdRepository householdRepository;
    private final FirebaseMessagingService firebaseMessagingService;

    public List<FinanceMemberDto> getHouseholdMembers(Household household, CTMUser currentUser) {
        return householdRepository.findUsersByHouseholdId(household.getId())
                .stream()
                .map(u -> new FinanceMemberDto(u, u.getId().equals(currentUser.getId())))
                .collect(Collectors.toList());
    }

    @Transactional
    public FinanceMemberDto updateMemberRatio(Long userId, Double newRatio, Household household, CTMUser currentUser) {
        CTMUser member = userRepository.findById(userId).orElseThrow(RuntimeException::new);
        if (!member.getHousehold().getId().equals(household.getId())) {
            throw new RuntimeException("User does not belong to your household");
        }
        member.setProratedPercentage(newRatio);
        return new FinanceMemberDto(userRepository.save(member), member.getId().equals(currentUser.getId()));
    }

    public ElectricityFund updateElectricityFund(ElectricityFund updatedFund, Household household) {
        ElectricityFund existingFund = electricityFundRepository.findByHouseholdId(household.getId())
                .orElseThrow(() -> new RuntimeException("Fonds non trouvé"));

        // Mise à jour des dates de cycle configurables
        existingFund.setCycleStartDate(updatedFund.getCycleStartDate());
        existingFund.setCycleEndDate(updatedFund.getCycleEndDate());

        return electricityFundRepository.save(existingFund);
    }

    private LocalDate getCycleStartDate(LocalDate anchorDate, int cycleLengthDays, LocalDate referenceDate) {
        if (anchorDate == null || cycleLengthDays <= 0) return referenceDate;
        long daysBetween = ChronoUnit.DAYS.between(anchorDate, referenceDate);
        long cyclesPassed = Math.floorDiv(daysBetween, cycleLengthDays);
        return anchorDate.plusDays(cyclesPassed * cycleLengthDays);
    }

    public List<CommonExpense> getCommonExpenses(Household household) {
        return commonExpenseRepository.findByHouseholdIdOrderByOrderIndexAsc(household.getId());
    }

    public CommonExpense saveCommonExpense(CommonExpense expense, CTMUser user) {
        Double oldAmount = null;
        if (expense.getId() != null && !expense.getId().isEmpty()) {
            Optional<CommonExpense> existingOpt = commonExpenseRepository.findById(expense.getId());
            if (existingOpt.isPresent()) {
                CommonExpense existing = existingOpt.get();
                if (!existing.getHousehold().getId().equals(user.getHousehold().getId())) {
                    throw new AccessDeniedException("Unauthorized access to common expense");
                }
                oldAmount = existing.getAmount();
            }
        } else {
            expense.setId(null);
        }

        expense.setHousehold(user.getHousehold());
        CommonExpense saved = commonExpenseRepository.save(expense);

        if (oldAmount != null && !oldAmount.equals(saved.getAmount())) {
            CTMUser partner = getPartner(user);
            if (partner != null) {
                String message = String.format("%s a modifié la dépense commune '%s'. Le montant est passé de %.2f$ à %.2f$.",
                        user.getName(), saved.getName(), oldAmount, saved.getAmount());
                firebaseMessagingService.sendNotificationWithNavigation(
                        partner,
                        "Dépense commune mise à jour \uD83D\uDCB8",
                        message,
                        "FINANCE",
                        null
                );
            }
        }

        return saved;
    }

    public void deleteCommonExpense(String id, Household household) {
        CommonExpense expense = commonExpenseRepository.findById(id).orElseThrow(NoSuchElementException::new);
        if (!expense.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized access to common expense");
        }
        commonExpenseRepository.deleteById(id);
    }

    public List<BankAccount> getBankAccounts(CTMUser user) {
        return bankAccountRepository.findByUserId(user.getId());
    }

    public BankAccount saveBankAccount(BankAccount bankAccount, CTMUser user) {
        if (bankAccount.getId() != null && !bankAccount.getId().isEmpty()) {
            bankAccountRepository.findById(bankAccount.getId()).ifPresent(existing -> {
                if (!existing.getUser().getId().equals(user.getId())) {
                    throw new AccessDeniedException("Unauthorized access to bank account");
                }
            });
        } else {
            bankAccount.setId(null);
        }
        bankAccount.setUser(user);
        if (bankAccount.getSubAccounts() != null) {
            bankAccount.getSubAccounts().forEach(sub -> {
                if (sub.getId() != null && sub.getId().isEmpty()) {
                    sub.setId(null);
                }
                sub.setBankAccount(bankAccount);
            });
        }
        return bankAccountRepository.save(bankAccount);
    }

    public void deleteBankAccount(String id, CTMUser user) {
        BankAccount bankAccount = bankAccountRepository.findById(id).orElseThrow(NoSuchElementException::new);
        if (!bankAccount.getUser().getId().equals(user.getId())) {
            throw new AccessDeniedException("Unauthorized access to bank account");
        }
        bankAccountRepository.deleteById(id);
    }

    @Transactional
    public BankAccount addSubAccount(String bankId, SubAccount subAccount, CTMUser user) {
        BankAccount bank = bankAccountRepository.findById(bankId).orElseThrow(NoSuchElementException::new);
        if (!bank.getUser().getId().equals(user.getId())) throw new AccessDeniedException("Unauthorized");

        if (subAccount.getId() != null && subAccount.getId().isEmpty()) {
            subAccount.setId(null);
        }
        subAccount.setBankAccount(bank);
        bank.getSubAccounts().add(subAccount);
        return bankAccountRepository.save(bank);
    }

    @Transactional
    public BankAccount deleteSubAccount(String bankId, String subId, CTMUser user) {
        BankAccount bank = bankAccountRepository.findById(bankId).orElseThrow(NoSuchElementException::new);
        if (!bank.getUser().getId().equals(user.getId())) throw new AccessDeniedException("Unauthorized");
        bank.getSubAccounts().removeIf(sub -> sub.getId().equals(subId));
        return bankAccountRepository.save(bank);
    }

    public List<PersonalExpense> getPersonalExpenses(CTMUser user) {
        return personalExpenseRepository.findByUserIdOrderByOrderIndexAsc(user.getId());
    }

    @Transactional
    public List<PersonalExpense> reorderPersonalExpenses(List<String> orderedIds, CTMUser user) {
        for (int i = 0; i < orderedIds.size(); i++) {
            String id = orderedIds.get(i);
            Optional<PersonalExpense> expOpt = personalExpenseRepository.findById(id);
            if (expOpt.isPresent() && expOpt.get().getUser().getId().equals(user.getId())) {
                PersonalExpense exp = expOpt.get();
                exp.setOrderIndex(i);
                personalExpenseRepository.save(exp);
            }
        }
        return getPersonalExpenses(user);
    }

    @Transactional
    public List<CommonExpense> reorderCommonExpenses(List<String> orderedIds, Household household) {
        for (int i = 0; i < orderedIds.size(); i++) {
            String id = orderedIds.get(i);
            Optional<CommonExpense> expOpt = commonExpenseRepository.findById(id);
            if (expOpt.isPresent() && expOpt.get().getHousehold().getId().equals(household.getId())) {
                CommonExpense exp = expOpt.get();
                exp.setOrderIndex(i);
                commonExpenseRepository.save(exp);
            }
        }
        return getCommonExpenses(household);
    }

    public PersonalExpense savePersonalExpense(PersonalExpense expense, CTMUser user) {
        if (expense.getId() != null && !expense.getId().isEmpty()) {
            personalExpenseRepository.findById(expense.getId()).ifPresent(existing -> {
                if (!existing.getUser().getId().equals(user.getId())) {
                    throw new AccessDeniedException("Unauthorized access to personal expense");
                }
            });
        } else {
            expense.setId(null);
        }
        expense.setUser(user);
        return personalExpenseRepository.save(expense);
    }

    public void deletePersonalExpense(String id, CTMUser user) {
        PersonalExpense expense = personalExpenseRepository.findById(id).orElseThrow(NoSuchElementException::new);
        if (!expense.getUser().getId().equals(user.getId())) {
            throw new AccessDeniedException("Unauthorized access to personal expense");
        }
        personalExpenseRepository.deleteById(id);
    }

    // --- Personal Expense Presets ---

    @Transactional(readOnly = true)
    public List<PersonalExpensePresetDto> getPersonalExpensePresets(CTMUser user) {
        return personalExpensePresetRepository.findByUserIdOrderByCreatedAtAsc(user.getId())
                .stream()
                .map(this::toPresetDto)
                .collect(Collectors.toList());
    }

    @Transactional
    public PersonalExpensePresetDto createPersonalExpensePreset(PersonalExpensePresetRequest req, CTMUser user) {
        if (req == null || req.getName() == null || req.getName().trim().isEmpty()) {
            throw new IllegalArgumentException("Le nom du preset est requis");
        }

        deactivateAllPresets(user.getId());

        PersonalExpensePreset preset = new PersonalExpensePreset();
        preset.setUser(user);
        preset.setName(req.getName().trim());
        preset.setEmoji(normalizeEmoji(req.getEmoji()));
        preset.setColor(normalizeColor(req.getColor()));
        preset.setDescription(req.getDescription() != null ? req.getDescription().trim() : null);
        preset.setIsActive(true);
        preset.setSkipHouseholdContribution(Boolean.TRUE.equals(req.getSkipHouseholdContribution()));

        if (req.getItems() != null && !req.getItems().isEmpty()) {
            populatePresetFromDtoItems(preset, req.getItems());
        } else {
            List<PersonalExpense> currentExpenses = personalExpenseRepository.findByUserIdOrderByOrderIndexAsc(user.getId());
            snapshotCurrentExpensesToPreset(preset, currentExpenses);
        }

        return toPresetDto(personalExpensePresetRepository.save(preset));
    }

    @Transactional
    public PersonalExpensePresetDto updatePersonalExpensePreset(String id, PersonalExpensePresetRequest req, CTMUser user) {
        PersonalExpensePreset preset = personalExpensePresetRepository.findById(id)
                .orElseThrow(NoSuchElementException::new);
        if (!preset.getUser().getId().equals(user.getId())) {
            throw new AccessDeniedException("Unauthorized access to personal expense preset");
        }
        if (req.getName() != null) {
            String trimmed = req.getName().trim();
            if (trimmed.isEmpty()) {
                throw new IllegalArgumentException("Le nom du preset est requis");
            }
            preset.setName(trimmed);
        }
        if (req.getEmoji() != null) {
            preset.setEmoji(normalizeEmoji(req.getEmoji()));
        }
        if (req.getColor() != null) {
            preset.setColor(normalizeColor(req.getColor()));
        }
        if (req.getDescription() != null) {
            preset.setDescription(req.getDescription().trim());
        }
        if (req.getSkipHouseholdContribution() != null) {
            preset.setSkipHouseholdContribution(req.getSkipHouseholdContribution());
        }
        if (Boolean.TRUE.equals(req.getOverwriteWithCurrent())) {
            preset.getItems().clear();
            List<PersonalExpense> currentExpenses = personalExpenseRepository.findByUserIdOrderByOrderIndexAsc(user.getId());
            snapshotCurrentExpensesToPreset(preset, currentExpenses);
        } else if (req.getItems() != null) {
            preset.getItems().clear();
            populatePresetFromDtoItems(preset, req.getItems());
        }

        return toPresetDto(personalExpensePresetRepository.save(preset));
    }

    @Transactional
    public ApplyPersonalExpensePresetResponse applyPersonalExpensePreset(String id, CTMUser user) {
        PersonalExpensePreset preset = personalExpensePresetRepository.findById(id)
                .orElseThrow(NoSuchElementException::new);
        if (!preset.getUser().getId().equals(user.getId())) {
            throw new AccessDeniedException("Unauthorized access to personal expense preset");
        }

        deactivateAllPresets(user.getId());
        preset.setIsActive(true);
        personalExpensePresetRepository.save(preset);

        List<PersonalExpense> existing = personalExpenseRepository.findByUserId(user.getId());
        if (!existing.isEmpty()) {
            personalExpenseRepository.deleteAll(existing);
            personalExpenseRepository.flush();
        }

        List<PersonalExpense> clonedExpenses = new ArrayList<>();
        List<PersonalExpensePresetItem> items = preset.getItems() != null ? preset.getItems() : List.of();
        for (int i = 0; i < items.size(); i++) {
            PersonalExpensePresetItem item = items.get(i);
            PersonalExpense exp = new PersonalExpense();
            exp.setUser(user);
            exp.setName(item.getName());
            exp.setAmount(item.getAmount());
            exp.setFrequency(item.getFrequency());
            exp.setTargetBankAccountId(item.getTargetBankAccountId());
            exp.setTargetSubAccountId(item.getTargetSubAccountId());
            exp.setIsGrocery(Boolean.TRUE.equals(item.getIsGrocery()));
            exp.setColor(item.getColor() != null ? item.getColor() : "#3b82f6");
            exp.setOrderIndex(item.getOrderIndex() != null ? item.getOrderIndex() : i);
            clonedExpenses.add(exp);
        }

        List<PersonalExpense> saved = personalExpenseRepository.saveAll(clonedExpenses);
        return new ApplyPersonalExpensePresetResponse(preset.getId(), saved);
    }

    @Transactional
    public void deletePersonalExpensePreset(String id, CTMUser user) {
        PersonalExpensePreset preset = personalExpensePresetRepository.findById(id)
                .orElseThrow(NoSuchElementException::new);
        if (!preset.getUser().getId().equals(user.getId())) {
            throw new AccessDeniedException("Unauthorized access to personal expense preset");
        }
        personalExpensePresetRepository.delete(preset);
    }

    private void deactivateAllPresets(Long userId) {
        List<PersonalExpensePreset> all = personalExpensePresetRepository.findByUserIdOrderByCreatedAtAsc(userId);
        for (PersonalExpensePreset p : all) {
            if (Boolean.TRUE.equals(p.getIsActive())) {
                p.setIsActive(false);
                personalExpensePresetRepository.save(p);
            }
        }
    }

    private void snapshotCurrentExpensesToPreset(PersonalExpensePreset preset, List<PersonalExpense> expenses) {
        for (int i = 0; i < expenses.size(); i++) {
            PersonalExpense src = expenses.get(i);
            PersonalExpensePresetItem item = new PersonalExpensePresetItem();
            item.setPreset(preset);
            item.setName(src.getName());
            item.setAmount(src.getAmount() != null ? src.getAmount() : 0.0);
            item.setFrequency(src.getFrequency() != null ? src.getFrequency() : "Mensuel");
            item.setTargetBankAccountId(src.getTargetBankAccountId());
            item.setTargetSubAccountId(src.getTargetSubAccountId());
            item.setIsGrocery(Boolean.TRUE.equals(src.getIsGrocery()));
            item.setColor(src.getColor() != null ? src.getColor() : "#3b82f6");
            item.setOrderIndex(src.getOrderIndex() != null ? src.getOrderIndex() : i);
            preset.getItems().add(item);
        }
    }

    private void populatePresetFromDtoItems(PersonalExpensePreset preset, List<PersonalExpensePresetItemDto> items) {
        for (int i = 0; i < items.size(); i++) {
            PersonalExpensePresetItemDto src = items.get(i);
            PersonalExpensePresetItem item = new PersonalExpensePresetItem();
            item.setPreset(preset);
            item.setName(src.getName() != null ? src.getName() : "Dépense");
            item.setAmount(src.getAmount() != null ? src.getAmount() : 0.0);
            item.setFrequency(src.getFrequency() != null ? src.getFrequency() : "Mensuel");
            item.setTargetBankAccountId(src.getTargetBankAccountId());
            item.setTargetSubAccountId(src.getTargetSubAccountId());
            item.setIsGrocery(Boolean.TRUE.equals(src.getIsGrocery()));
            item.setColor(src.getColor() != null ? src.getColor() : "#3b82f6");
            item.setOrderIndex(src.getOrderIndex() != null ? src.getOrderIndex() : i);
            preset.getItems().add(item);
        }
    }

    private PersonalExpensePresetDto toPresetDto(PersonalExpensePreset preset) {
        PersonalExpensePresetDto dto = new PersonalExpensePresetDto();
        dto.setId(preset.getId());
        dto.setName(preset.getName());
        dto.setEmoji(normalizeEmoji(preset.getEmoji()));
        dto.setColor(normalizeColor(preset.getColor()));
        dto.setDescription(preset.getDescription());
        dto.setIsActive(Boolean.TRUE.equals(preset.getIsActive()));
        dto.setSkipHouseholdContribution(Boolean.TRUE.equals(preset.getSkipHouseholdContribution()));
        List<PersonalExpensePresetItemDto> itemDtos = (preset.getItems() != null ? preset.getItems() : List.<PersonalExpensePresetItem>of())
                .stream()
                .map(PersonalExpensePresetItemDto::new)
                .collect(Collectors.toList());
        dto.setItems(itemDtos);
        dto.setItemCount(itemDtos.size());
        double totalMonthly = itemDtos.stream()
                .mapToDouble(item -> normalizeToMonthly(item.getAmount(), item.getFrequency()))
                .sum();
        dto.setTotalMonthly(Math.round(totalMonthly * 100.0) / 100.0);
        dto.setCreatedAt(preset.getCreatedAt());
        dto.setUpdatedAt(preset.getUpdatedAt());
        return dto;
    }

    private double normalizeToMonthly(Double amount, String frequency) {
        double val = amount != null ? amount : 0.0;
        String f = frequency != null ? frequency.toLowerCase().trim() : "";
        if (f.contains("hebdo") || (f.contains("week") && !f.contains("2") && !f.contains("bi"))) {
            return val * 4.0;
        }
        if (f.contains("2 semaines") || f.contains("deux fois") || f.contains("twice") || f.contains("bi")) {
            return val * 2.0;
        }
        if (f.contains("annuel") || f.contains("year")) {
            return val / 12.0;
        }
        return val;
    }

    private String normalizeEmoji(String emoji) {
        if (emoji == null || emoji.trim().isEmpty()) return "✨";
        return emoji.trim();
    }

    private String normalizeColor(String color) {
        if (color == null || color.trim().isEmpty()) return "#6366f1";
        return color.trim();
    }

    // --- Common (Household) Expense Presets ---

    @Transactional(readOnly = true)
    public List<CommonExpensePresetDto> getCommonExpensePresets(CTMUser user) {
        Household household = requireUserHousehold(user);
        return commonExpensePresetRepository.findByHouseholdIdOrderByCreatedAtAsc(household.getId())
                .stream()
                .map(this::toCommonPresetDto)
                .collect(Collectors.toList());
    }

    @Transactional
    public CommonExpensePresetDto createCommonExpensePreset(CommonExpensePresetRequest req, CTMUser user) {
        Household household = requireUserHousehold(user);
        if (req == null || req.getName() == null || req.getName().trim().isEmpty()) {
            throw new IllegalArgumentException("Le nom du preset est requis");
        }

        deactivateAllCommonPresets(household.getId());

        CommonExpensePreset preset = new CommonExpensePreset();
        preset.setHousehold(household);
        preset.setName(req.getName().trim());
        preset.setEmoji(req.getEmoji() != null && !req.getEmoji().trim().isEmpty() ? req.getEmoji().trim() : "🏡");
        preset.setColor(req.getColor() != null && !req.getColor().trim().isEmpty() ? req.getColor().trim() : "#10b981");
        preset.setDescription(req.getDescription() != null ? req.getDescription().trim() : null);
        preset.setIsActive(true);

        if (req.getItems() != null && !req.getItems().isEmpty()) {
            populateCommonPresetFromDtoItems(preset, req.getItems());
        } else {
            List<CommonExpense> currentExpenses = commonExpenseRepository.findByHouseholdIdOrderByOrderIndexAsc(household.getId());
            snapshotCurrentCommonExpensesToPreset(preset, currentExpenses);
        }

        return toCommonPresetDto(commonExpensePresetRepository.save(preset));
    }

    @Transactional
    public CommonExpensePresetDto updateCommonExpensePreset(String id, CommonExpensePresetRequest req, CTMUser user) {
        Household household = requireUserHousehold(user);
        CommonExpensePreset preset = commonExpensePresetRepository.findById(id)
                .orElseThrow(NoSuchElementException::new);
        if (!preset.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized access to household expense preset");
        }
        if (req.getName() != null) {
            String trimmed = req.getName().trim();
            if (trimmed.isEmpty()) {
                throw new IllegalArgumentException("Le nom du preset est requis");
            }
            preset.setName(trimmed);
        }
        if (req.getEmoji() != null) {
            preset.setEmoji(req.getEmoji().trim().isEmpty() ? "🏡" : req.getEmoji().trim());
        }
        if (req.getColor() != null) {
            preset.setColor(req.getColor().trim().isEmpty() ? "#10b981" : req.getColor().trim());
        }
        if (req.getDescription() != null) {
            preset.setDescription(req.getDescription().trim());
        }
        if (Boolean.TRUE.equals(req.getOverwriteWithCurrent())) {
            preset.getItems().clear();
            List<CommonExpense> currentExpenses = commonExpenseRepository.findByHouseholdIdOrderByOrderIndexAsc(household.getId());
            snapshotCurrentCommonExpensesToPreset(preset, currentExpenses);
        } else if (req.getItems() != null) {
            preset.getItems().clear();
            populateCommonPresetFromDtoItems(preset, req.getItems());
        }

        return toCommonPresetDto(commonExpensePresetRepository.save(preset));
    }

    @Transactional
    public ApplyCommonExpensePresetResponse applyCommonExpensePreset(String id, CTMUser user) {
        Household household = requireUserHousehold(user);
        CommonExpensePreset preset = commonExpensePresetRepository.findById(id)
                .orElseThrow(NoSuchElementException::new);
        if (!preset.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized access to household expense preset");
        }

        deactivateAllCommonPresets(household.getId());
        preset.setIsActive(true);
        commonExpensePresetRepository.save(preset);

        List<CommonExpense> existing = commonExpenseRepository.findByHouseholdId(household.getId());
        if (!existing.isEmpty()) {
            commonExpenseRepository.deleteAll(existing);
            commonExpenseRepository.flush();
        }

        List<CommonExpense> clonedExpenses = new ArrayList<>();
        List<CommonExpensePresetItem> items = preset.getItems() != null ? preset.getItems() : List.of();
        for (int i = 0; i < items.size(); i++) {
            CommonExpensePresetItem item = items.get(i);
            CommonExpense exp = new CommonExpense();
            exp.setHousehold(household);
            exp.setName(item.getName());
            exp.setAmount(item.getAmount());
            exp.setSplitType(item.getSplitType() != null ? item.getSplitType() : "EQUAL");
            exp.setTargetFund(item.getTargetFund() != null ? item.getTargetFund() : TargetFund.NONE);
            exp.setColor(item.getColor() != null ? item.getColor() : "#10b981");
            exp.setOrderIndex(item.getOrderIndex() != null ? item.getOrderIndex() : i);
            clonedExpenses.add(exp);
        }

        List<CommonExpense> saved = commonExpenseRepository.saveAll(clonedExpenses);
        return new ApplyCommonExpensePresetResponse(preset.getId(), saved);
    }

    @Transactional
    public void deleteCommonExpensePreset(String id, CTMUser user) {
        Household household = requireUserHousehold(user);
        CommonExpensePreset preset = commonExpensePresetRepository.findById(id)
                .orElseThrow(NoSuchElementException::new);
        if (!preset.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized access to household expense preset");
        }
        commonExpensePresetRepository.delete(preset);
    }

    private Household requireUserHousehold(CTMUser user) {
        if (user == null || user.getHousehold() == null) {
            throw new AccessDeniedException("User does not belong to a household");
        }
        return user.getHousehold();
    }

    private void deactivateAllCommonPresets(Long householdId) {
        List<CommonExpensePreset> all = commonExpensePresetRepository.findByHouseholdIdOrderByCreatedAtAsc(householdId);
        for (CommonExpensePreset p : all) {
            if (Boolean.TRUE.equals(p.getIsActive())) {
                p.setIsActive(false);
                commonExpensePresetRepository.save(p);
            }
        }
    }

    private void snapshotCurrentCommonExpensesToPreset(CommonExpensePreset preset, List<CommonExpense> expenses) {
        for (int i = 0; i < expenses.size(); i++) {
            CommonExpense src = expenses.get(i);
            CommonExpensePresetItem item = new CommonExpensePresetItem();
            item.setPreset(preset);
            item.setName(src.getName());
            item.setAmount(src.getAmount() != null ? src.getAmount() : 0.0);
            item.setSplitType(src.getSplitType() != null ? src.getSplitType() : "EQUAL");
            item.setTargetFund(src.getTargetFund() != null ? src.getTargetFund() : TargetFund.NONE);
            item.setColor(src.getColor() != null ? src.getColor() : "#10b981");
            item.setOrderIndex(src.getOrderIndex() != null ? src.getOrderIndex() : i);
            preset.getItems().add(item);
        }
    }

    private void populateCommonPresetFromDtoItems(CommonExpensePreset preset, List<CommonExpensePresetItemDto> items) {
        for (int i = 0; i < items.size(); i++) {
            CommonExpensePresetItemDto src = items.get(i);
            CommonExpensePresetItem item = new CommonExpensePresetItem();
            item.setPreset(preset);
            item.setName(src.getName() != null ? src.getName() : "Dépense commune");
            item.setAmount(src.getAmount() != null ? src.getAmount() : 0.0);
            item.setSplitType(src.getSplitType() != null ? src.getSplitType() : "EQUAL");
            item.setTargetFund(src.getTargetFund() != null ? src.getTargetFund() : TargetFund.NONE);
            item.setColor(src.getColor() != null ? src.getColor() : "#10b981");
            item.setOrderIndex(src.getOrderIndex() != null ? src.getOrderIndex() : i);
            preset.getItems().add(item);
        }
    }

    private CommonExpensePresetDto toCommonPresetDto(CommonExpensePreset preset) {
        CommonExpensePresetDto dto = new CommonExpensePresetDto();
        dto.setId(preset.getId());
        dto.setName(preset.getName());
        dto.setEmoji(preset.getEmoji() != null && !preset.getEmoji().isEmpty() ? preset.getEmoji() : "🏡");
        dto.setColor(preset.getColor() != null && !preset.getColor().isEmpty() ? preset.getColor() : "#10b981");
        dto.setDescription(preset.getDescription());
        dto.setIsActive(Boolean.TRUE.equals(preset.getIsActive()));
        List<CommonExpensePresetItemDto> itemDtos = (preset.getItems() != null ? preset.getItems() : List.<CommonExpensePresetItem>of())
                .stream()
                .map(CommonExpensePresetItemDto::new)
                .collect(Collectors.toList());
        dto.setItems(itemDtos);
        dto.setItemCount(itemDtos.size());
        double totalMonthly = itemDtos.stream()
                .mapToDouble(item -> item.getAmount() != null ? item.getAmount() : 0.0)
                .sum();
        dto.setTotalMonthly(Math.round(totalMonthly * 100.0) / 100.0);
        dto.setCreatedAt(preset.getCreatedAt());
        dto.setUpdatedAt(preset.getUpdatedAt());
        return dto;
    }

    public PaycheckConfig getPaycheckConfig(CTMUser user) {
        return paycheckConfigRepository.findByUserId(user.getId()).orElse(null);
    }
    public PaycheckConfig savePaycheckConfig(PaycheckConfig config, CTMUser user) {
        Optional<PaycheckConfig> existingOpt = paycheckConfigRepository.findByUserId(user.getId());

        if (existingOpt.isPresent()) {
            PaycheckConfig existing = existingOpt.get();
            config.setId(existing.getId());
            // Merge: preserve any field the caller didn't send (e.g. a partial
            // payload from an older client that only carries lastActionedDate).
            // lastActionedDate is intentionally NOT merged here — the frontend
            // now always sends its real intended value (including an explicit
            // null to clear it when referenceDate changes), so trusting it
            // verbatim is correct.
            if (config.getCycle() == null) config.setCycle(existing.getCycle());
            if (config.getAmount() == null) config.setAmount(existing.getAmount());
            if (config.getReferenceDate() == null) config.setReferenceDate(existing.getReferenceDate());
            if (config.getDefaultBankAccountId() == null) config.setDefaultBankAccountId(existing.getDefaultBankAccountId());
        } else if (config.getId() != null && config.getId().isEmpty()) {
            config.setId(null);
        }

        config.setUser(user);

        // --- THE MAGIC SNAP: Auto-correct early or timezone-shifted clicks ---
        if (config.getLastActionedDate() != null && config.getReferenceDate() != null) {
            int cycleDays = 14; // Default
            if ("WEEKLY".equalsIgnoreCase(config.getCycle())) cycleDays = 7;
            if ("MONTHLY".equalsIgnoreCase(config.getCycle())) cycleDays = 30;

            LocalDate actioned = config.getLastActionedDate();
            long daysBetween = ChronoUnit.DAYS.between(config.getReferenceDate(), actioned);
            long cyclesPassed = Math.floorDiv(daysBetween, cycleDays);
            LocalDate currentCycle = config.getReferenceDate().plusDays(cyclesPassed * cycleDays);
            LocalDate nextCycle = currentCycle.plusDays(cycleDays);

            if (!actioned.isBefore(nextCycle.minusDays(4)) && actioned.isBefore(nextCycle)) {
                config.setLastActionedDate(nextCycle);
            }
        }
        // ---------------------------------------------------------------------

        return paycheckConfigRepository.save(config);
    }
    public GroceryFund getGroceryFund(Household household) {
        return groceryFundRepository.findByHouseholdId(household.getId())
                .orElseGet(() -> {
                    GroceryFund newFund = new GroceryFund();
                    newFund.setHousehold(household);
                    newFund.setBalance(0.0);
                    newFund.setCycleAnchorDate(LocalDate.now());
                    newFund.setCycleLengthDays(14);
                    return groceryFundRepository.save(newFund);
                });
    }

    @Transactional
    public GroceryFund updateGroceryFund(GroceryFund updatedFund, Household household) {
        GroceryFund existingFund = getGroceryFund(household);
        existingFund.setCycleAnchorDate(updatedFund.getCycleAnchorDate());
        if (updatedFund.getCycleLengthDays() != null && updatedFund.getCycleLengthDays() > 0) {
            existingFund.setCycleLengthDays(updatedFund.getCycleLengthDays());
        }
        groceryFundRepository.save(existingFund);
        return recalculateGroceryFundBalance(household);
    }

    public List<GroceryTransaction> getGroceryTransactions(Household household) {
        return groceryTransactionRepository.findByHouseholdIdOrderByDateDesc(household.getId());
    }
    private GroceryFund recalculateGroceryFundBalance(Household household) {
        GroceryFund fund = getGroceryFund(household);
        List<GroceryTransaction> transactions = groceryTransactionRepository.findByHouseholdIdOrderByDateDesc(household.getId());

        LocalDate activeAnchor = getActiveAnchor(household, fund);
        LocalDate today = LocalDate.now();
        LocalDate currentCycleStartDate = getCycleStartDate(activeAnchor, fund.getCycleLengthDays(), today);

        double newBalance = 0.0;

        for (GroceryTransaction tx : transactions) {
            LocalDate txTargetDate = tx.getTargetCycleDate();

            if (txTargetDate == null) {
                LocalDate txLocalDate = tx.getDate().toInstant().atZone(ZoneId.systemDefault()).toLocalDate();
                txTargetDate = getCycleStartDate(activeAnchor, fund.getCycleLengthDays(), txLocalDate);

                if ("ADD".equalsIgnoreCase(tx.getTransactionType())) {
                    LocalDate nextCycleStart = txTargetDate.plusDays(fund.getCycleLengthDays());
                    if (ChronoUnit.DAYS.between(txLocalDate, nextCycleStart) <= 4) {
                        txTargetDate = nextCycleStart;
                    }
                }
                tx.setTargetCycleDate(txTargetDate);
                groceryTransactionRepository.save(tx);
            }

            // Sum transactions for current cycle AND early deposits
            if (!txTargetDate.isBefore(currentCycleStartDate)) {
                if ("ADD".equalsIgnoreCase(tx.getTransactionType())) {
                    newBalance += tx.getAmount();
                } else if ("SPEND".equalsIgnoreCase(tx.getTransactionType())) {
                    newBalance -= tx.getAmount();
                }
            }
        }

        fund.setBalance(newBalance);
        return groceryFundRepository.save(fund);
    }

    private LocalDate getActiveAnchor(Household household, GroceryFund fund) {
        // Use Grocery anchor if set, otherwise fallback to the Paycheck anchor
        if (fund.getCycleAnchorDate() != null) return fund.getCycleAnchorDate();

        CTMUser user = household.getUsers().isEmpty() ? null : household.getUsers().get(0);
        if (user != null) {
            PaycheckConfig pConfig = paycheckConfigRepository.findByUserId(user.getId()).orElse(null);
            if (pConfig != null && pConfig.getReferenceDate() != null) {
                return pConfig.getReferenceDate();
            }
        }
        return null;
    }
    @Transactional
    public Map<String, Object> deleteGroceryTransaction(String transactionId, CTMUser user) {
        Household household = user.getHousehold();

        GroceryTransaction transaction = groceryTransactionRepository.findById(transactionId)
                .orElseThrow(() -> new NoSuchElementException("Transaction not found"));

        if (!transaction.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized");
        }

        groceryTransactionRepository.delete(transaction);
        groceryTransactionRepository.flush(); // Force delete before recalculating

        GroceryFund savedFund = recalculateGroceryFundBalance(household);

        return Map.of("fund", savedFund);
    }

    @Transactional
    public Map<String, Object> addGroceryTransaction(GroceryTransaction transaction, CTMUser user) {
        Household household = user.getHousehold();
        transaction.setHousehold(household);
        transaction.setUser(user);

        if (transaction.getDate() == null) {
            transaction.setDate(new Date());
        }

        GroceryFund fund = getGroceryFund(household);
        LocalDate activeAnchor = getActiveAnchor(household, fund);

        LocalDate txLocalDate = transaction.getDate().toInstant().atZone(ZoneId.systemDefault()).toLocalDate();
        LocalDate txCycleStart = getCycleStartDate(activeAnchor, fund.getCycleLengthDays(), txLocalDate);

        if ("ADD".equalsIgnoreCase(transaction.getTransactionType())) {
            LocalDate nextCycleStart = txCycleStart.plusDays(fund.getCycleLengthDays());
            long daysUntilNextCycle = ChronoUnit.DAYS.between(txLocalDate, nextCycleStart);
            if (daysUntilNextCycle <= 4) {
                txCycleStart = nextCycleStart;
            }
        }

        transaction.setTargetCycleDate(txCycleStart);

        GroceryTransaction savedTransaction = groceryTransactionRepository.save(transaction);
        groceryTransactionRepository.flush();
        GroceryFund savedFund = recalculateGroceryFundBalance(household);

        return Map.of(
                "fund", savedFund,
                "transaction", savedTransaction
        );
    }
    // --- NEW: Electricity Fund Methods ---

    public ElectricityFund getElectricityFund(Household household) {
        return electricityFundRepository.findByHouseholdId(household.getId())
                .orElseGet(() -> {
                    ElectricityFund newFund = new ElectricityFund();
                    newFund.setHousehold(household);
                    newFund.setBalance(0.0);
                    return electricityFundRepository.save(newFund);
                });
    }

    public List<ElectricityTransaction> getElectricityTransactions(Household household) {
        return electricityTransactionRepository.findByHouseholdIdOrderByDateDesc(household.getId());
    }

    private ElectricityFund recalculateElectricityFundBalance(Household household) {
        ElectricityFund fund = getElectricityFund(household);
        List<ElectricityTransaction> transactions = electricityTransactionRepository.findByHouseholdIdOrderByDateDesc(household.getId());

        double newBalance = 0.0;
        for (ElectricityTransaction tx : transactions) {
            if ("ADD".equalsIgnoreCase(tx.getTransactionType())) {
                newBalance += tx.getAmount();
            } else if ("SPEND".equalsIgnoreCase(tx.getTransactionType())) {
                newBalance -= tx.getAmount();
            }
        }

        fund.setBalance(newBalance);
        return electricityFundRepository.save(fund);
    }

    @Transactional
    public Map<String, Object> deleteElectricityTransaction(String transactionId, CTMUser user) {
        Household household = user.getHousehold();

        ElectricityTransaction transaction = electricityTransactionRepository.findById(transactionId)
                .orElseThrow(() -> new NoSuchElementException("Transaction not found"));

        if (!transaction.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized");
        }

        electricityTransactionRepository.delete(transaction);
        electricityTransactionRepository.flush(); // Force delete before recalculating

        ElectricityFund savedFund = recalculateElectricityFundBalance(household);

        return Map.of("fund", savedFund);
    }

    @Transactional
    public Map<String, Object> addElectricityTransaction(ElectricityTransaction transaction, CTMUser user) {
        Household household = user.getHousehold();

        transaction.setHousehold(household);
        transaction.setUser(user);
        if (transaction.getDate() == null) {
            transaction.setDate(new Date());
        }

        ElectricityTransaction savedTransaction = electricityTransactionRepository.save(transaction);
        electricityTransactionRepository.flush(); // Force save before recalculating

        ElectricityFund savedFund = recalculateElectricityFundBalance(household);

        return Map.of(
                "fund", savedFund,
                "transaction", savedTransaction
        );
    }

    // --- NEW: Grocery Fund Methods ---

    public HouseholdFund getHouseholdFund(Household household) {
        return householdFundRepository.findByHouseholdId(household.getId())
                .orElseGet(() -> {
                    HouseholdFund newFund = new HouseholdFund();
                    newFund.setHousehold(household);
                    newFund.setBalance(0.0);
                    return householdFundRepository.save(newFund);
                });
    }

    public List<HouseholdTransaction> getHouseholdTransactions(Household household) {
        return householdTransactionRepository.findByHouseholdIdOrderByDateDesc(household.getId());
    }

    private HouseholdFund recalculateHouseholdFundBalance(Household household) {
        HouseholdFund fund = getHouseholdFund(household);
        List<HouseholdTransaction> transactions = householdTransactionRepository.findByHouseholdIdOrderByDateDesc(household.getId());

        double newBalance = 0.0;
        for (HouseholdTransaction tx : transactions) {
            if ("ADD".equalsIgnoreCase(tx.getTransactionType())) {
                newBalance += tx.getAmount();
            } else if ("SPEND".equalsIgnoreCase(tx.getTransactionType())) {
                newBalance -= tx.getAmount();
            }
        }

        fund.setBalance(newBalance);
        return householdFundRepository.save(fund);
    }

    @Transactional
    public Map<String, Object> deleteHouseholdTransaction(String transactionId, CTMUser user) {
        Household household = user.getHousehold();

        HouseholdTransaction transaction = householdTransactionRepository.findById(transactionId)
                .orElseThrow(() -> new NoSuchElementException("Transaction not found"));

        if (!transaction.getHousehold().getId().equals(household.getId())) {
            throw new AccessDeniedException("Unauthorized");
        }

        householdTransactionRepository.delete(transaction);
        householdTransactionRepository.flush(); // Force delete before recalculating

        HouseholdFund savedFund = recalculateHouseholdFundBalance(household);

        return Map.of("fund", savedFund);
    }

    @Transactional
    public Map<String, Object> addHouseholdTransaction(HouseholdTransaction transaction, CTMUser user) {
        Household household = user.getHousehold();

        transaction.setHousehold(household);
        transaction.setUser(user);
        if (transaction.getDate() == null) {
            transaction.setDate(new Date());
        }

        HouseholdTransaction savedTransaction = householdTransactionRepository.save(transaction);
        householdTransactionRepository.flush(); // Force save before recalculating

        HouseholdFund savedFund = recalculateHouseholdFundBalance(household);

        return Map.of(
                "fund", savedFund,
                "transaction", savedTransaction
        );
    }

    private CTMUser getPartner(CTMUser user) {
        if (user.getHousehold() == null) return null;
        return householdRepository.findUsersByHouseholdId(user.getHousehold().getId())
                .stream()
                .filter(u -> !u.getId().equals(user.getId()))
                .findFirst()
                .orElse(null);
    }

    @Transactional
    public void deductMonthlyElectricityExpense(Household household) {
        List<CommonExpense> expenses = commonExpenseRepository.findByHouseholdId(household.getId());
        CommonExpense electricityExpense = expenses.stream()
                .filter(e -> "ELECTRICITY".equals(e.getTargetFund()))
                .findFirst()
                .orElse(null);

        if (electricityExpense == null || electricityExpense.getAmount() == null || electricityExpense.getAmount() <= 0) {
            return; // Nothing configured for this household — skip silently
        }

        CTMUser attributedUser = householdRepository.findUsersByHouseholdId(household.getId())
                .stream()
                .findFirst()
                .orElse(null);

        ElectricityTransaction tx = new ElectricityTransaction();
        tx.setHousehold(household);
        tx.setUser(attributedUser);
        tx.setDescription("Paiement mensuel automatique (Hydro-Québec)");
        tx.setAmount(electricityExpense.getAmount());
        tx.setTransactionType("SPEND");
        tx.setDate(new Date());

        electricityTransactionRepository.save(tx);
        electricityTransactionRepository.flush();

        recalculateElectricityFundBalance(household);
    }
}