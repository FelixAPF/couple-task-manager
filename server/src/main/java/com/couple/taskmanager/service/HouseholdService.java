package com.couple.taskmanager.service;

import com.couple.taskmanager.controller.HydroBillRepository;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.*;
import com.couple.taskmanager.model.finance.GroceryTransaction;
import com.couple.taskmanager.model.finance.HouseholdFund;
import com.couple.taskmanager.model.finance.HouseholdTransaction;
import com.couple.taskmanager.model.finance.HydroBill;
import com.couple.taskmanager.repository.*;
import com.couple.taskmanager.repository.finance.GroceryTransactionRepository;
import com.couple.taskmanager.repository.finance.HouseholdFundRepository;
import com.couple.taskmanager.repository.finance.HouseholdTransactionRepository;
import jakarta.transaction.SystemException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.time.*;
import java.time.temporal.TemporalAdjusters;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
public class HouseholdService {

    @Autowired
    private HouseholdRepository repository;

    @Autowired
    private CTMUserRepository userRepository;

    @Autowired
    private MealRepository mealRepository;

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private HydroBillRepository hydroBillRepository;

    @Autowired
    private TaskHistoryRepository taskHistoryRepository;

    @Autowired
    private GroceryTransactionRepository groceryTransactionRepository;

    @Autowired
    private HouseholdTransactionRepository householdTransactionRepository;

    @Autowired
    private HouseholdFundRepository householdFundRepository;

    /**
     * Aggregates stats for the specified period ("WEEK", "MONTH", "YEAR").
     * Defaults to "YEAR" if omitted.
     */
    public HouseholdStatsDto getHouseholdStats(CTMUser user, String period, Integer targetYear) {
        if (period == null || period.trim().isEmpty()) {
            period = "YEAR";
        }
        period = period.trim().toUpperCase();

        ZoneId zoneId = ZoneId.of("America/Montreal");
        ZonedDateTime now = ZonedDateTime.now(zoneId);
        Long householdId = user.getHousehold().getId();
        Date firstCompletion = taskHistoryRepository.findFirstCompletionByHouseholdId(householdId);
        int currentYear = now.getYear();
        int earliestYear = firstCompletion == null ? currentYear
                : Math.min(currentYear, firstCompletion.toInstant().atZone(zoneId).getYear());
        int year = currentYear;

        Date startDate;
        Date endDate;
        String periodLabel;

        switch (period) {
            case "WEEK": {
                LocalDate monday = now.toLocalDate().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
                LocalDate sunday = now.toLocalDate().with(TemporalAdjusters.nextOrSame(DayOfWeek.SUNDAY));
                startDate = Date.from(monday.atStartOfDay(zoneId).toInstant());
                endDate = Date.from(sunday.atTime(23, 59, 59, 999_000_000).atZone(zoneId).toInstant());
                periodLabel = "Cette semaine";
                break;
            }
            case "MONTH": {
                LocalDate firstDay = now.toLocalDate().with(TemporalAdjusters.firstDayOfMonth());
                LocalDate lastDay = now.toLocalDate().with(TemporalAdjusters.lastDayOfMonth());
                startDate = Date.from(firstDay.atStartOfDay(zoneId).toInstant());
                endDate = Date.from(lastDay.atTime(23, 59, 59, 999_000_000).atZone(zoneId).toInstant());
                periodLabel = "Ce mois-ci";
                break;
            }
            case "YEAR":
            default: {
                period = "YEAR";
                if (targetYear != null) {
                    year = Math.max(earliestYear, Math.min(targetYear, currentYear));
                }
                LocalDate firstDay = LocalDate.of(year, 1, 1);
                LocalDate lastDay = LocalDate.of(year, 12, 31);
                startDate = Date.from(firstDay.atStartOfDay(zoneId).toInstant());
                endDate = Date.from(lastDay.atTime(23, 59, 59, 999_000_000).atZone(zoneId).toInstant());
                periodLabel = "Année " + year;
                break;
            }
        }

        List<CTMUser> householdMembers = repository.findUsersByHouseholdId(householdId);

        // 1. Meals & Top 3 Recipes for this period
        List<Meal> mealsThisPeriod = mealRepository.findByDateBetweenAndHouseholdId(startDate, endDate, householdId);
        long totalMealsCount = mealsThisPeriod.size();

        Map<Long, List<Meal>> mealsByRecipe = mealsThisPeriod.stream()
                .filter(m -> m.getRecipe() != null && m.getRecipe().getId() != null)
                .collect(Collectors.groupingBy(m -> m.getRecipe().getId()));

        List<TopMealDto> topMeals = mealsByRecipe.values().stream()
                .map(list -> {
                    Meal sample = list.get(0);
                    Recipe recipe = sample.getRecipe();
                    Date mostRecent = list.stream()
                            .map(Meal::getDate)
                            .filter(Objects::nonNull)
                            .max(Date::compareTo)
                            .orElse(null);

                    return TopMealDto.builder()
                            .recipeId(recipe.getId())
                            .recipeName(recipe.getName())
                            .category(recipe.getCategory() != null ? recipe.getCategory().name() : "AUTRE")
                            .imageUrl(recipe.getImageUrl())
                            .count(list.size())
                            .lastEaten(mostRecent)
                            .build();
                })
                .sorted((a, b) -> Long.compare(b.getCount(), a.getCount()))
                .limit(3)
                .collect(Collectors.toList());

        // 2. Who Cooked the Most in this period (All household members included)
        Map<Long, Long> mealsCountByChef = mealsThisPeriod.stream()
                .filter(m -> m.getAssignedUser() != null && m.getAssignedUser().getId() != null)
                .collect(Collectors.groupingBy(m -> m.getAssignedUser().getId(), Collectors.counting()));

        long totalAssignedMeals = mealsCountByChef.values().stream().mapToLong(Long::longValue).sum();

        List<MemberChefStatDto> memberChefStats = householdMembers.stream()
                .map(member -> {
                    long count = mealsCountByChef.getOrDefault(member.getId(), 0L);
                    int pct = totalAssignedMeals > 0 ? (int) Math.round((double) count / totalAssignedMeals * 100) : 0;
                    return MemberChefStatDto.builder()
                            .memberId(member.getId())
                            .name(member.getName())
                            .imageUrl(member.getImageUrl())
                            .count(count)
                            .percentage(pct)
                            .build();
                })
                .sorted((a, b) -> Long.compare(b.getCount(), a.getCount()))
                .collect(Collectors.toList());

        MemberChefStatDto topChef = (totalAssignedMeals > 0 && !memberChefStats.isEmpty())
                ? memberChefStats.get(0)
                : null;

        // Keep member colors consistent between charts, even when rankings change.
        List<CTMUser> trendMembers = householdMembers.stream().sorted(Comparator.comparing(CTMUser::getId)).toList();
        LocalDate from = startDate.toInstant().atZone(zoneId).toLocalDate();
        LocalDate to = endDate.toInstant().atZone(zoneId).toLocalDate();

        // 3. Tasks Done in this period (All household members included)
        List<TaskHistory> historiesThisPeriod = taskHistoryRepository.findByHouseholdIdAndCompletedDateBetween(
                householdId, startDate, endDate
        );
        long totalTasksDone = historiesThisPeriod.size();
        var taskDay = TaskActivity.today();
        long totalActiveTasks = taskRepository.findAllByHouseholdId(householdId).stream()
                .filter(task -> TaskActivity.active(task, taskDay)).count();

        Map<Long, Long> taskCountByMember = historiesThisPeriod.stream()
                .filter(h -> h.getCompletedBy() != null && h.getCompletedBy().getId() != null)
                .collect(Collectors.groupingBy(h -> h.getCompletedBy().getId(), Collectors.counting()));

        List<MemberTaskStatDto> memberTaskStats = householdMembers.stream()
                .map(member -> {
                    long count = taskCountByMember.getOrDefault(member.getId(), 0L);
                    int pct = totalTasksDone > 0 ? (int) Math.round((double) count / totalTasksDone * 100) : 0;
                    return MemberTaskStatDto.builder()
                            .memberId(member.getId())
                            .name(member.getName())
                            .imageUrl(member.getImageUrl())
                            .count(count)
                            .percentage(pct)
                            .build();
                })
                .sorted((a, b) -> Long.compare(b.getCount(), a.getCount()))
                .collect(Collectors.toList());

        // 4. Grocery Spending in this period
        List<GroceryTransaction> groceryTxs = groceryTransactionRepository.findByHouseholdIdAndDateBetween(
                householdId, startDate, endDate
        );
        double totalGrocerySpent = groceryTxs.stream()
                .filter(tx -> "SPEND".equalsIgnoreCase(tx.getTransactionType()))
                .mapToDouble(tx -> tx.getAmount() != null ? tx.getAmount() : 0.0)
                .sum();

        // 5. Household Fund Savings in this period & Current Total Balance
        List<HouseholdTransaction> householdTxs = householdTransactionRepository.findByHouseholdIdAndDateBetween(
                householdId, startDate, endDate
        );
        double totalHouseholdFundSaved = householdTxs.stream()
                .filter(tx -> "ADD".equalsIgnoreCase(tx.getTransactionType()))
                .mapToDouble(tx -> tx.getAmount() != null ? tx.getAmount() : 0.0)
                .sum();

        double householdFundBalance = householdFundRepository.findByHouseholdId(householdId)
                .map(HouseholdFund::getBalance)
                .orElse(0.0);

        // 6. Hydro-Québec Electricity Consumption Cost & kWh in this period
        LocalDateTime startLdt = LocalDateTime.ofInstant(startDate.toInstant(), zoneId);
        LocalDateTime endLdt = LocalDateTime.ofInstant(endDate.toInstant(), zoneId);

        List<HydroBill> allBills = hydroBillRepository.findByHouseholdIdOrderByPeriodEndDesc(String.valueOf(householdId));
        List<HydroBill> billsThisPeriod = allBills.stream()
                .filter(b -> b.getPeriodEnd() != null &&
                        !b.getPeriodEnd().isBefore(startLdt) &&
                        !b.getPeriodEnd().isAfter(endLdt))
                .toList();

        double totalHydroCost = billsThisPeriod.stream()
                .mapToDouble(b -> b.getAmount() != null ? b.getAmount() : 0.0)
                .sum();

        double totalHydroKwh = billsThisPeriod.stream()
                .mapToDouble(b -> b.getKwhConsumed() != null ? b.getKwhConsumed() : 0.0)
                .sum();

        return HouseholdStatsDto.builder()
                .year(year)
                .earliestYear(earliestYear)
                .currentYear(currentYear)
                .period(period)
                .periodLabel(periodLabel)
                .totalTasksDone(totalTasksDone)
                .totalActiveTasks(totalActiveTasks)
                .totalGrocerySpent(totalGrocerySpent)
                .totalHouseholdFundSaved(totalHouseholdFundSaved)
                .householdFundBalance(householdFundBalance)
                .totalHydroCost(totalHydroCost)
                .totalHydroKwh(totalHydroKwh)
                .totalMealsCount(totalMealsCount)
                .topMeals(topMeals)
                .memberTaskStats(memberTaskStats)
                .memberChefStats(memberChefStats)
                .topChef(topChef)
                .mealTrend(buildTrend(mealsThisPeriod, trendMembers, Meal::getAssignedUser, Meal::getDate,
                        period, from, to, zoneId))
                .taskTrend(buildTrend(historiesThisPeriod, trendMembers, TaskHistory::getCompletedBy,
                        TaskHistory::getCompletedDate, period, from, to, zoneId))
                .build();
    }

    private <T> HouseholdTrendDto buildTrend(
            List<T> events,
            List<CTMUser> orderedMembers,
            Function<T, CTMUser> memberOf,
            Function<T, Date> dateOf,
            String period,
            LocalDate startLocalDate,
            LocalDate endLocalDate,
            ZoneId zoneId
    ) {
        List<String> labels = new ArrayList<>();
        int bucketCount;

        switch (period) {
            case "WEEK": {
                bucketCount = 7;
                labels.addAll(List.of("Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"));
                break;
            }
            case "MONTH": {
                bucketCount = startLocalDate.lengthOfMonth();
                for (int day = 1; day <= bucketCount; day++) {
                    labels.add(String.valueOf(day));
                }
                break;
            }
            case "YEAR":
            default: {
                bucketCount = 12;
                labels.addAll(List.of(
                        "Janv.", "Févr.", "Mars", "Avr.", "Mai", "Juin",
                        "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."
                ));
                break;
            }
        }

        Map<Long, long[]> bucketsByMember = new LinkedHashMap<>();
        for (CTMUser member : orderedMembers) {
            if (member.getId() != null) {
                bucketsByMember.put(member.getId(), new long[bucketCount]);
            }
        }

        for (T event : events) {
            CTMUser member = memberOf.apply(event);
            Date date = dateOf.apply(event);
            if (date == null || member == null) {
                continue;
            }
            long[] memberBuckets = bucketsByMember.get(member.getId());
            if (memberBuckets == null) {
                continue;
            }

            LocalDate eventDate = Instant.ofEpochMilli(date.getTime()).atZone(zoneId).toLocalDate();
            if (eventDate.isBefore(startLocalDate) || eventDate.isAfter(endLocalDate)) {
                continue;
            }

            int idx = switch (period) {
                case "WEEK" -> eventDate.getDayOfWeek().getValue() - 1; // 0=Mon..6=Sun
                case "MONTH" -> eventDate.getDayOfMonth() - 1;          // 0..daysInMonth-1
                default -> eventDate.getMonthValue() - 1;               // 0..11
            };

            if (idx >= 0 && idx < bucketCount) {
                memberBuckets[idx] += 1;
            }
        }

        List<MemberTrendSeriesDto> series = new ArrayList<>();
        for (CTMUser member : orderedMembers) {
            long[] raw = bucketsByMember.getOrDefault(member.getId(), new long[bucketCount]);
            List<Long> counts = new ArrayList<>(bucketCount);
            List<Long> cumulative = new ArrayList<>(bucketCount);
            long running = 0;
            for (long val : raw) {
                counts.add(val);
                running += val;
                cumulative.add(running);
            }
            series.add(MemberTrendSeriesDto.builder()
                    .memberId(member.getId())
                    .name(member.getName())
                    .counts(counts)
                    .cumulativeCounts(cumulative)
                    .build());
        }

        return HouseholdTrendDto.builder()
                .labels(labels)
                .series(series)
                .build();
    }

    public HouseholdDto getMemberHousehold(CTMUser user){
        Household household = repository.findById(user.getHousehold().getId()).orElseThrow(IllegalAccessError::new);
        HouseholdDto householdDto = new HouseholdDto(household);
        householdDto.setCurrentUser(new HouseholdMemberDto(user));
        return householdDto;
    }

    public Household getCurrentHousehold(){
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        CTMUser currentUser = (CTMUser)authentication.getPrincipal();
        return repository.findById(currentUser.getHousehold().getId()).orElseThrow(IllegalAccessError::new);
    }

    public HouseholdDto joinHousehold(String joinKey, CTMUser user){
        Optional<Household> householdOptional = repository.findByToken(joinKey);
        if(householdOptional.isEmpty()) throw new NoSuchElementException();
        removeUserFromHousehold(user.getId(), user.getHousehold().getId());
        Household household = householdOptional.get();
        List<CTMUser> users = household.getUsers();
        users.add(user);
        household.setUsers(users);
        user.setHousehold(household);
        userRepository.save(user);
        HouseholdDto result = new HouseholdDto(repository.save(household));
        result.setCurrentUser(new HouseholdMemberDto(user));
        return result;
    }

    public void removeUserFromHousehold(Long userId, Long householdId) {
        CTMUser user = userRepository.findById(userId).orElseThrow(NoSuchElementException::new);
        Household household = repository.findById(householdId).orElseThrow(NoSuchElementException::new);
        List<CTMUser> users = household.getUsers();
        users.remove(user);
        user.setHousehold(null);
        userRepository.save(user);
        if (users.isEmpty()) {
            repository.delete(household);
        } else {
            household.setUsers(users);
            repository.save(household);
        }
    }

    public void setHouseholdMemberImage(Long userId, String imageUrl){
        CTMUser user = userRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found with id: " + userId));
        user.setImageUrl(imageUrl);
        userRepository.save(user);
    }

    public HouseholdDto updateHouseholdSettings(UpdateHouseholdSettingsDto updateHouseholdSettingsDto, CTMUser user) throws SystemException {
        Household household = repository.findById(user.getHousehold().getId()).orElseThrow(SystemException::new);
        String newHouseholdName = updateHouseholdSettingsDto.getName();
        if(newHouseholdName != null && !newHouseholdName.isEmpty() && !newHouseholdName.equals(household.getName())){
            household.setName(newHouseholdName);
        }
        Boolean newEnableWaysToCare = updateHouseholdSettingsDto.getEnableWaysToCare();
        if(newEnableWaysToCare != null && !newEnableWaysToCare.equals(household.getEnableWaysToCare())){
            household.setEnableWaysToCare(newEnableWaysToCare);
        }
        Boolean newEnableToDoList = updateHouseholdSettingsDto.getEnableToDoList();
        if(newEnableToDoList != null && !newEnableToDoList.equals(household.getEnableToDoList())){
            household.setEnableToDoList(newEnableToDoList);
        }
        Boolean newEnableWishList = updateHouseholdSettingsDto.getEnableWishList();
        if(newEnableWishList != null && !newEnableWishList.equals(household.getEnableWishList())){
            household.setEnableWishList(newEnableWishList);
        }
        Boolean newEnableTravelChecklist = updateHouseholdSettingsDto.getEnableTravelChecklist();
        if(newEnableTravelChecklist != null && !newEnableTravelChecklist.equals(household.getEnableTravelChecklist())){
            household.setEnableTravelChecklist(newEnableTravelChecklist);
        }
        Boolean newEnableTrackingFoodIntake = updateHouseholdSettingsDto.getEnableFoodIntakeTracking();
        if(newEnableTrackingFoodIntake != null && !newEnableTrackingFoodIntake.equals(household.getEnableFoodIntakeTracking())){
            household.setEnableFoodIntakeTracking(newEnableTrackingFoodIntake);
        }
        Boolean newEnableMeal = updateHouseholdSettingsDto.getEnableMeal();
        if(newEnableMeal != null && !newEnableMeal.equals(household.getEnableMeal())){
            household.setEnableMeal(newEnableMeal);
        }
        Boolean newEnableTasks = updateHouseholdSettingsDto.getEnableTasks();
        if(newEnableTasks != null && !newEnableTasks.equals(household.getEnableTasks())){
            household.setEnableTasks(newEnableTasks);
        }
        Boolean newEnableShoppingList = updateHouseholdSettingsDto.getEnableShoppingList();
        if(newEnableShoppingList != null && !newEnableShoppingList.equals(household.getEnableShoppingList())){
            household.setEnableShoppingList(newEnableShoppingList);
        }
        var preferences = updateHouseholdSettingsDto.getGroceryPreferences();
        if (preferences != null) {
            preferences.validate();
            household.setGroceryPreferences(preferences);
        }
        String newGroceryMode = updateHouseholdSettingsDto.getGroceryBatchPeriodMode();
        if (newGroceryMode != null && ("CURRENT_WEEK".equals(newGroceryMode) || "AUTO_SPLIT".equals(newGroceryMode))) {
            household.setGroceryBatchPeriodMode(newGroceryMode);
        }
        HouseholdDto result = new HouseholdDto(repository.save(household));
        result.setCurrentUser(new HouseholdMemberDto(user));
        return result;
    }

    public void increaseRewardPoints(Long memberId, CTMUser user) throws SystemException {
        CTMUser member = userRepository.findById(memberId)
                .orElseThrow(() -> new NoSuchElementException("User not found with id: " + memberId));
        member.setRewardPoints(member.getRewardPoints() + 1);
        userRepository.save(member);
    }

    public void setHouseholdMemberRewardColor(Long userId, String color, CTMUser user) {
        CTMUser member = userRepository.findById(userId)
                .orElseThrow(() -> new NoSuchElementException("User not found with id: " + userId));
        member.setRewardColor(color);
        userRepository.save(member);
    }

    public void setRewardPoints(Long memberId, int points, CTMUser user) {
        CTMUser member = userRepository.findById(memberId)
                .orElseThrow(() -> new NoSuchElementException("User not found with id: " + memberId));
        member.setRewardPoints(points);
        userRepository.save(member);
    }
}