package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.FoodIntakeUnitGoal;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.FoodIntakeUnitGoalDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.FoodIntakeUnitGoalRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class FoodIntakeUnitGoalServiceTest {

    @Mock
    private FoodIntakeUnitGoalRepository goalRepository;
    @Mock
    private CTMUserRepository userRepository;
    @Mock
    private CTMUserService userService;

    private FoodIntakeUnitGoalService service;
    private Household household;
    private CTMUser user;

    @BeforeEach
    void setUp() {
        service = new FoodIntakeUnitGoalService(goalRepository, userRepository, userService);
        household = new Household();
        household.setId(1L);
        user = new CTMUser();
        user.setId(10L);
        user.setHousehold(household);
    }

    @Test
    void getGoalsForRangeAppliesNewerMidWeekGoalOnAndAfterItsEffectiveDate() {
        LocalDate monday = LocalDate.of(2026, 12, 14);
        LocalDate saturday = LocalDate.of(2026, 12, 19);
        LocalDate sunday = LocalDate.of(2026, 12, 20);

        FoodIntakeUnitGoal newer = goal(2L, saturday, 5.0, 4.0, 3.0, 2.0);
        FoodIntakeUnitGoal older = goal(1L, LocalDate.of(2026, 12, 10), 3.0, 2.0, 2.0, 1.0);

        // Repository returns DESC order by effectiveDate
        when(goalRepository.findByAssigneeIdAndEffectiveDateLessThanEqualOrderByEffectiveDateDesc(10L, sunday))
                .thenReturn(List.of(newer, older));

        Map<LocalDate, FoodIntakeUnitGoalDto> resolved = service.getGoalsForRange(10L, monday, sunday);

        assertEquals(3.0, resolved.get(monday).getProteinTarget());
        assertEquals(3.0, resolved.get(LocalDate.of(2026, 12, 18)).getProteinTarget());
        assertEquals(5.0, resolved.get(saturday).getProteinTarget());
        assertEquals(5.0, resolved.get(sunday).getProteinTarget());
    }

    @Test
    void upsertTodayGoalHonorsLocalDateWithinOneDayAndDefaultsNulls() {
        LocalDate localDate = LocalDate.now().minusDays(1);
        when(userService.getCurrentUser()).thenReturn(user);
        when(userRepository.findById(10L)).thenReturn(Optional.of(user));
        when(goalRepository.findByAssigneeIdAndEffectiveDate(10L, localDate)).thenReturn(Optional.empty());
        when(goalRepository.save(any(FoodIntakeUnitGoal.class))).thenAnswer(inv -> inv.getArgument(0));

        FoodIntakeUnitGoalDto request = new FoodIntakeUnitGoalDto();
        request.setAssigneeId(10L);
        request.setDate(localDate);
        request.setProteinTarget(4.5);

        FoodIntakeUnitGoalDto saved = service.upsertTodayGoal(request);

        assertEquals(localDate, saved.getDate());
        assertEquals(4.5, saved.getProteinTarget());
        assertEquals(0.0, saved.getVegetableTarget());
        assertEquals(0.0, saved.getCarbohydrateTarget());
        assertEquals(0.0, saved.getFatTarget());
    }

    @Test
    void upsertTodayGoalClampsFarPastDateToServerToday() {
        LocalDate serverToday = LocalDate.now();
        LocalDate farPast = serverToday.minusDays(10);
        when(userService.getCurrentUser()).thenReturn(user);
        when(userRepository.findById(10L)).thenReturn(Optional.of(user));
        when(goalRepository.findByAssigneeIdAndEffectiveDate(10L, serverToday)).thenReturn(Optional.empty());
        when(goalRepository.save(any(FoodIntakeUnitGoal.class))).thenAnswer(inv -> inv.getArgument(0));

        FoodIntakeUnitGoalDto request = new FoodIntakeUnitGoalDto();
        request.setAssigneeId(10L);
        request.setDate(farPast);
        request.setProteinTarget(6.0);

        FoodIntakeUnitGoalDto saved = service.upsertTodayGoal(request);

        assertEquals(serverToday, saved.getDate());
        assertEquals(6.0, saved.getProteinTarget());
    }

    @Test
    void upsertTodayGoalRejectsCrossHouseholdUser() {
        Household other = new Household();
        other.setId(99L);
        CTMUser outsider = new CTMUser();
        outsider.setId(20L);
        outsider.setHousehold(other);

        when(userService.getCurrentUser()).thenReturn(user);
        when(userRepository.findById(20L)).thenReturn(Optional.of(outsider));

        FoodIntakeUnitGoalDto request = new FoodIntakeUnitGoalDto();
        request.setAssigneeId(20L);

        ResponseStatusException ex = assertThrows(ResponseStatusException.class, () -> service.upsertTodayGoal(request));
        assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
    }

    private FoodIntakeUnitGoal goal(Long id, LocalDate effectiveDate, double p, double v, double c, double f) {
        FoodIntakeUnitGoal g = new FoodIntakeUnitGoal();
        g.setId(id);
        g.setAssignee(user);
        g.setHousehold(household);
        g.setEffectiveDate(effectiveDate);
        g.setProteinTarget(p);
        g.setVegetableTarget(v);
        g.setCarbohydrateTarget(c);
        g.setFatTarget(f);
        return g;
    }
}
