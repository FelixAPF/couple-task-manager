package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.FoodIntakeUnitGoal;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.FoodIntakeUnitGoalDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.FoodIntakeUnitGoalRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@Service
@Transactional
public class FoodIntakeUnitGoalService {

    private final FoodIntakeUnitGoalRepository goalRepository;
    private final CTMUserRepository userRepository;
    private final CTMUserService userService;

    public FoodIntakeUnitGoalService(FoodIntakeUnitGoalRepository goalRepository,
                                     CTMUserRepository userRepository,
                                     CTMUserService userService) {
        this.goalRepository = goalRepository;
        this.userRepository = userRepository;
        this.userService = userService;
    }

    /** Resolves the goal that applied on a single date. */
    public FoodIntakeUnitGoalDto getGoalForDate(Long assigneeId, LocalDate date) {
        List<FoodIntakeUnitGoal> versions =
                goalRepository.findByAssigneeIdAndEffectiveDateLessThanEqualOrderByEffectiveDateDesc(assigneeId, date);
        return versions.isEmpty() ? defaultGoal(assigneeId) : mapToDto(versions.get(0), date);
    }

    /** Resolves the applicable goal for every day in [startDate, endDate], one query total. */
    public Map<LocalDate, FoodIntakeUnitGoalDto> getGoalsForRange(Long assigneeId, LocalDate startDate, LocalDate endDate) {
        List<FoodIntakeUnitGoal> versions =
                goalRepository.findByAssigneeIdAndEffectiveDateLessThanEqualOrderByEffectiveDateDesc(assigneeId, endDate);
        // versions is sorted DESC by effectiveDate; for each day, pick the most recent version with effectiveDate <= day.
        Map<LocalDate, FoodIntakeUnitGoalDto> result = new LinkedHashMap<>();
        for (LocalDate day = startDate; !day.isAfter(endDate); day = day.plusDays(1)) {
            final LocalDate currentDay = day;
            FoodIntakeUnitGoal applicable = versions.stream()
                    .filter(v -> v.getEffectiveDate() != null && !v.getEffectiveDate().isAfter(currentDay))
                    .findFirst()
                    .orElse(null);
            result.put(day, applicable != null
                    ? mapToDto(applicable, day)
                    : defaultGoal(assigneeId));
        }
        return result;
    }

    /** Edits ALWAYS apply from today forward — never touches the past. */
    public FoodIntakeUnitGoalDto upsertTodayGoal(FoodIntakeUnitGoalDto dto) {
        if (dto == null || dto.getAssigneeId() == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Assignee is required");
        }

        Household household = userService.getCurrentUser().getHousehold();
        CTMUser assignee = userRepository.findById(dto.getAssigneeId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Assignee not found"));

        if (!assignee.getHousehold().getId().equals(household.getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Not allowed to edit this user's goals");
        }

        LocalDate serverToday = LocalDate.now();
        // Honor the client's local "today" date when within ±1 day of server UTC date (e.g., evening in EST/EDT).
        LocalDate effectiveDate = serverToday;
        if (dto.getDate() != null
                && !dto.getDate().isBefore(serverToday.minusDays(1))
                && !dto.getDate().isAfter(serverToday.plusDays(1))) {
            effectiveDate = dto.getDate();
        }

        final LocalDate targetDate = effectiveDate;
        FoodIntakeUnitGoal goal = goalRepository.findByAssigneeIdAndEffectiveDate(assignee.getId(), targetDate)
                .orElseGet(() -> {
                    FoodIntakeUnitGoal g = new FoodIntakeUnitGoal();
                    g.setAssignee(assignee);
                    g.setHousehold(household);
                    g.setEffectiveDate(targetDate);
                    return g;
                });

        goal.setProteinTarget(dto.getProteinTarget() != null ? dto.getProteinTarget() : 0.0);
        goal.setVegetableTarget(dto.getVegetableTarget() != null ? dto.getVegetableTarget() : 0.0);
        goal.setCarbohydrateTarget(dto.getCarbohydrateTarget() != null ? dto.getCarbohydrateTarget() : 0.0);
        goal.setFatTarget(dto.getFatTarget() != null ? dto.getFatTarget() : 0.0);

        return mapToDto(goalRepository.save(goal), targetDate);
    }

    private FoodIntakeUnitGoalDto defaultGoal(Long assigneeId) {
        FoodIntakeUnitGoalDto dto = new FoodIntakeUnitGoalDto();
        dto.setAssigneeId(assigneeId);
        dto.setProteinTarget(0.0);
        dto.setVegetableTarget(0.0);
        dto.setCarbohydrateTarget(0.0);
        dto.setFatTarget(0.0);
        return dto;
    }

    private FoodIntakeUnitGoalDto mapToDto(FoodIntakeUnitGoal entity, LocalDate forDate) {
        FoodIntakeUnitGoalDto dto = new FoodIntakeUnitGoalDto();
        dto.setId(entity.getId());
        dto.setAssigneeId(entity.getAssignee().getId());
        dto.setDate(forDate);
        dto.setProteinTarget(entity.getProteinTarget());
        dto.setVegetableTarget(entity.getVegetableTarget());
        dto.setCarbohydrateTarget(entity.getCarbohydrateTarget());
        dto.setFatTarget(entity.getFatTarget());
        return dto;
    }
}