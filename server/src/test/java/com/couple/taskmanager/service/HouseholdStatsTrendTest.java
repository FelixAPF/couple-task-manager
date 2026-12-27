package com.couple.taskmanager.service;

import com.couple.taskmanager.controller.HydroBillRepository;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.Meal;
import com.couple.taskmanager.model.TaskHistory;
import com.couple.taskmanager.model.dto.HouseholdStatsDto;
import com.couple.taskmanager.model.dto.MemberTrendSeriesDto;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.MealRepository;
import com.couple.taskmanager.repository.TaskHistoryRepository;
import com.couple.taskmanager.repository.TaskRepository;
import com.couple.taskmanager.repository.finance.GroceryTransactionRepository;
import com.couple.taskmanager.repository.finance.HouseholdFundRepository;
import com.couple.taskmanager.repository.finance.HouseholdTransactionRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.temporal.TemporalAdjusters;
import java.util.Date;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class HouseholdStatsTrendTest {

    private static final ZoneId ZONE = ZoneId.of("America/Montreal");

    @Mock private HouseholdRepository repository;
    @Mock private MealRepository mealRepository;
    @Mock private TaskRepository taskRepository;
    @Mock private HydroBillRepository hydroBillRepository;
    @Mock private TaskHistoryRepository taskHistoryRepository;
    @Mock private GroceryTransactionRepository groceryTransactionRepository;
    @Mock private HouseholdTransactionRepository householdTransactionRepository;
    @Mock private HouseholdFundRepository householdFundRepository;

    @InjectMocks
    private HouseholdService householdService;

    private Household household;
    private CTMUser alice;
    private CTMUser bob;

    @BeforeEach
    void setUp() {
        household = new Household();
        household.setId(1L);

        alice = new CTMUser();
        alice.setId(10L);
        alice.setName("Alice");
        alice.setHousehold(household);

        bob = new CTMUser();
        bob.setId(20L);
        bob.setName("Bob");
        bob.setHousehold(household);

        when(repository.findUsersByHouseholdId(1L)).thenReturn(List.of(alice, bob));
        when(taskRepository.findAllByHouseholdId(1L)).thenReturn(List.of());
        when(groceryTransactionRepository.findByHouseholdIdAndDateBetween(eq(1L), any(), any())).thenReturn(List.of());
        when(householdTransactionRepository.findByHouseholdIdAndDateBetween(eq(1L), any(), any())).thenReturn(List.of());
        when(householdFundRepository.findByHouseholdId(1L)).thenReturn(Optional.empty());
        when(hydroBillRepository.findByHouseholdIdOrderByPeriodEndDesc("1")).thenReturn(List.of());
    }

    @Test
    void yearTrendBuildsTwelveMonthlyBucketsWithCumulativeCounts() {
        int year = LocalDate.now(ZONE).getYear();
        List<Meal> meals = List.of(
                mealOn(LocalDate.of(year, 1, 5), alice),
                mealOn(LocalDate.of(year, 1, 20), alice),
                mealOn(LocalDate.of(year, 3, 12), bob),
                mealOn(LocalDate.of(year, 6, 8), alice),
                mealOn(LocalDate.of(year, 6, 9), null) // unassigned ignored
        );
        when(mealRepository.findByDateBetweenAndHouseholdId(any(), any(), eq(1L))).thenReturn(meals);

        HouseholdStatsDto stats = householdService.getHouseholdStats(alice, "YEAR", year);

        assertNotNull(stats.getMealTrend());
        assertEquals(12, stats.getMealTrend().getLabels().size());
        assertEquals("Janv.", stats.getMealTrend().getLabels().get(0));
        assertEquals("Déc.", stats.getMealTrend().getLabels().get(11));

        MemberTrendSeriesDto aliceSeries = stats.getMealTrend().getSeries().get(0);
        MemberTrendSeriesDto bobSeries = stats.getMealTrend().getSeries().get(1);

        assertEquals("Alice", aliceSeries.getName());
        assertEquals(List.of(2L, 0L, 0L, 0L, 0L, 1L, 0L, 0L, 0L, 0L, 0L, 0L), aliceSeries.getCounts());
        assertEquals(List.of(2L, 2L, 2L, 2L, 2L, 3L, 3L, 3L, 3L, 3L, 3L, 3L), aliceSeries.getCumulativeCounts());

        assertEquals("Bob", bobSeries.getName());
        assertEquals(List.of(0L, 0L, 1L, 0L, 0L, 0L, 0L, 0L, 0L, 0L, 0L, 0L), bobSeries.getCounts());
        assertEquals(List.of(0L, 0L, 1L, 1L, 1L, 1L, 1L, 1L, 1L, 1L, 1L, 1L), bobSeries.getCumulativeCounts());
    }

    @Test
    void weekTrendBuildsSevenDailyBucketsMondayToSunday() {
        LocalDate monday = ZonedDateTime.now(ZONE).toLocalDate().with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        LocalDate wednesday = monday.plusDays(2);

        when(mealRepository.findByDateBetweenAndHouseholdId(any(), any(), eq(1L)))
                .thenReturn(List.of(mealOn(monday, bob), mealOn(wednesday, alice)));

        HouseholdStatsDto stats = householdService.getHouseholdStats(alice, "WEEK", monday.getYear());

        assertEquals(List.of("Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"), stats.getMealTrend().getLabels());
        MemberTrendSeriesDto aliceSeries = stats.getMealTrend().getSeries().stream()
                .filter(s -> s.getMemberId().equals(10L)).findFirst().orElseThrow();
        MemberTrendSeriesDto bobSeries = stats.getMealTrend().getSeries().stream()
                .filter(s -> s.getMemberId().equals(20L)).findFirst().orElseThrow();

        assertEquals(List.of(0L, 0L, 1L, 0L, 0L, 0L, 0L), aliceSeries.getCounts());
        assertEquals(List.of(0L, 0L, 1L, 1L, 1L, 1L, 1L), aliceSeries.getCumulativeCounts());
        assertEquals(List.of(1L, 0L, 0L, 0L, 0L, 0L, 0L), bobSeries.getCounts());
    }

    @Test
    void monthTrendBuildsOneBucketPerDayOfMonth() {
        LocalDate first = ZonedDateTime.now(ZONE).toLocalDate().with(TemporalAdjusters.firstDayOfMonth());
        LocalDate second = first.plusDays(1);

        when(mealRepository.findByDateBetweenAndHouseholdId(any(), any(), eq(1L)))
                .thenReturn(List.of(mealOn(first, alice), mealOn(second, alice)));

        HouseholdStatsDto stats = householdService.getHouseholdStats(alice, "MONTH", first.getYear());

        assertEquals(first.lengthOfMonth(), stats.getTaskTrend().getLabels().size());
        assertEquals(0L, stats.getTaskTrend().getSeries().get(0).getCumulativeCounts().get(first.lengthOfMonth() - 1));
        assertEquals(first.lengthOfMonth(), stats.getMealTrend().getLabels().size());
        assertEquals("1", stats.getMealTrend().getLabels().get(0));
        MemberTrendSeriesDto aliceSeries = stats.getMealTrend().getSeries().get(0);
        assertEquals(1L, aliceSeries.getCounts().get(0));
        assertEquals(1L, aliceSeries.getCounts().get(1));
        assertEquals(2L, aliceSeries.getCumulativeCounts().get(1));
    }

    @Test
    void taskWeekCountsCompletionsInMontrealWithZeroesForInactiveMembers() {
        LocalDate monday = LocalDate.now(ZONE).with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        Date start = Date.from(monday.atStartOfDay(ZONE).toInstant());
        Date end = Date.from(monday.plusWeeks(1).atStartOfDay(ZONE).toInstant().minusMillis(1));
        when(taskHistoryRepository.findByHouseholdIdAndCompletedDateBetween(1L, start, end))
                .thenReturn(List.of(new TaskHistory(null, bob, start), new TaskHistory(null, bob, end)));

        var stats = householdService.getHouseholdStats(alice, "WEEK", monday.getYear());
        var trend = stats.getTaskTrend();
        assertEquals(stats.getMealTrend().getLabels(), trend.getLabels());
        assertEquals(2L, stats.getTotalTasksDone());
        assertEquals("Alice", trend.getSeries().get(0).getName());
        assertEquals(List.of(0L, 0L, 0L, 0L, 0L, 0L, 0L), trend.getSeries().get(0).getCounts());
        assertEquals("Bob", trend.getSeries().get(1).getName());
        assertEquals(List.of(1L, 0L, 0L, 0L, 0L, 0L, 1L), trend.getSeries().get(1).getCounts());
        assertEquals(List.of(1L, 1L, 1L, 1L, 1L, 1L, 2L), trend.getSeries().get(1).getCumulativeCounts());
    }

    @Test
    void taskYearGroupsRepeatedCompletionsByMemberAndMonth() {
        int year = LocalDate.now(ZONE).getYear();
        Date jan = Date.from(LocalDate.of(year, 1, 31).atTime(23, 45).atZone(ZONE).toInstant());
        Date feb = Date.from(LocalDate.of(year, 2, 1).atStartOfDay(ZONE).toInstant());
        when(taskHistoryRepository.findByHouseholdIdAndCompletedDateBetween(eq(1L), any(), any()))
                .thenReturn(List.of(new TaskHistory(null, bob, jan), new TaskHistory(null, alice, feb),
                        new TaskHistory(null, bob, feb), new TaskHistory(null, bob, feb)));

        var stats = householdService.getHouseholdStats(alice, "YEAR", year);
        var series = stats.getTaskTrend().getSeries();
        assertEquals(12, stats.getTaskTrend().getLabels().size());
        assertEquals(List.of(0L, 1L), series.get(0).getCounts().subList(0, 2));
        assertEquals(List.of(1L, 2L), series.get(1).getCounts().subList(0, 2));
        assertEquals(3L, series.get(1).getCumulativeCounts().get(11));
        assertEquals(0L, stats.getMealTrend().getSeries().get(1).getCumulativeCounts().get(11));
    }

    @Test
    void yearRangeStartsAtTheHouseholdsFirstCompletionInMontrealAndIncludesEmptyYears() {
        int current = LocalDate.now(ZONE).getYear();
        int first = current - 2;
        // Already January in UTC, still December in Montréal.
        Date completion = Date.from(LocalDate.of(first, 12, 31).atTime(23, 55).atZone(ZONE).toInstant());
        when(taskHistoryRepository.findFirstCompletionByHouseholdId(1L)).thenReturn(completion);

        var earliest = householdService.getHouseholdStats(alice, "YEAR", Integer.MIN_VALUE);
        assertEquals(first, earliest.getEarliestYear());
        assertEquals(current, earliest.getCurrentYear());
        assertEquals(first, earliest.getYear());
        assertEquals("Année " + first, earliest.getPeriodLabel());
        var start = Date.from(LocalDate.of(first, 1, 1).atStartOfDay(ZONE).toInstant());
        var end = Date.from(LocalDate.of(first + 1, 1, 1).atStartOfDay(ZONE).toInstant().minusMillis(1));
        verify(taskHistoryRepository).findByHouseholdIdAndCompletedDateBetween(1L, start, end);
        verify(mealRepository).findByDateBetweenAndHouseholdId(start, end, 1L);

        assertEquals(current - 1, householdService.getHouseholdStats(alice, "YEAR", current - 1).getYear());
        assertEquals(current, householdService.getHouseholdStats(alice, "YEAR", Integer.MAX_VALUE).getYear());
        assertEquals(current, householdService.getHouseholdStats(alice, "MONTH", first).getYear());
        assertEquals(current, householdService.getHouseholdStats(alice, "WEEK", first).getYear());
        assertEquals(current, householdService.getHouseholdStats(alice, "YEAR", null).getYear());
    }

    @Test
    void noCompletedTasksAllowsOnlyTheCurrentYear() {
        int current = LocalDate.now(ZONE).getYear();
        var stats = householdService.getHouseholdStats(alice, "YEAR", current - 1);
        assertEquals(current, stats.getEarliestYear());
        assertEquals(current, stats.getCurrentYear());
        assertEquals(current, stats.getYear());
    }

    private Meal mealOn(LocalDate date, CTMUser chef) {
        Meal m = new Meal();
        m.setDate(Date.from(date.atTime(18, 0).atZone(ZONE).toInstant()));
        m.setAssignedUser(chef);
        return m;
    }
}
