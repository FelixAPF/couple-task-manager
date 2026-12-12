package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.Meal;
import com.couple.taskmanager.model.Recipe;
import com.couple.taskmanager.model.dto.MealDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.MealRepository;
import com.couple.taskmanager.repository.RecipeRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Date;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class MealThawingServiceTest {

    @Mock
    private MealRepository mealRepository;
    @Mock
    private RecipeRepository recipeRepository;
    @Mock
    private CTMUserRepository userRepository;

    @InjectMocks
    private MealService mealService;

    private Household household;
    private CTMUser cook;
    private CTMUser partner;
    private Meal assignedMeal;
    private Meal unassignedMeal;

    @BeforeEach
    void setup() {
        household = new Household();
        household.setId(1L);

        cook = new CTMUser();
        cook.setId(10L);
        cook.setName("Felix");
        cook.setEmail("felix@example.com");
        cook.setHousehold(household);

        partner = new CTMUser();
        partner.setId(20L);
        partner.setName("Partner");
        partner.setEmail("partner@example.com");
        partner.setHousehold(household);

        Recipe recipe = new Recipe();
        recipe.setId(100L);
        recipe.setName("Poulet congelé");
        recipe.setIngredients(List.of());

        assignedMeal = new Meal();
        assignedMeal.setId(50L);
        assignedMeal.setHousehold(household);
        assignedMeal.setRecipe(recipe);
        assignedMeal.setIsThawingNeeded(true);
        assignedMeal.setIsThawed(false);
        assignedMeal.setAssignedUser(cook);
        assignedMeal.setDate(new Date());

        unassignedMeal = new Meal();
        unassignedMeal.setId(51L);
        unassignedMeal.setHousehold(household);
        unassignedMeal.setRecipe(recipe);
        unassignedMeal.setIsThawingNeeded(true);
        unassignedMeal.setIsThawed(false);
        unassignedMeal.setAssignedUser(null);
        unassignedMeal.setDate(new Date());
    }

    @Test
    void activeWindowExcludesTomorrowBefore5PmAndIncludesItFrom5Pm() {
        ZonedDateTime before5Pm = ZonedDateTime.of(2026, 12, 12, 16, 59, 0, 0, MealService.TORONTO_ZONE);
        ZonedDateTime at5Pm = ZonedDateTime.of(2026, 12, 12, 17, 0, 0, 0, MealService.TORONTO_ZONE);

        Date[] boundsBefore = mealService.getActiveThawWindowBounds(before5Pm);
        Date[] boundsAt5Pm = mealService.getActiveThawWindowBounds(at5Pm);

        LocalDate endBefore = boundsBefore[1].toInstant().atZone(ZoneId.systemDefault()).toLocalDate();
        LocalDate endAt5Pm = boundsAt5Pm[1].toInstant().atZone(ZoneId.systemDefault()).toLocalDate();

        assertEquals(LocalDate.of(2026, 12, 12), endBefore);
        assertEquals(LocalDate.of(2026, 12, 13), endAt5Pm);
    }

    @Test
    void pendingThawVisibleOnlyToTargetCookOrHouseholdIfUnassigned() {
        ZonedDateTime evening = ZonedDateTime.of(2026, 12, 12, 18, 0, 0, 0, MealService.TORONTO_ZONE);
        when(mealRepository.findPendingThawMealsForHouseholdBetween(eq(1L), any(), any()))
                .thenReturn(List.of(assignedMeal, unassignedMeal));

        List<MealDto> cookPending = mealService.getPendingThawMeals(cook, evening);
        List<MealDto> partnerPending = mealService.getPendingThawMeals(partner, evening);

        assertEquals(2, cookPending.size());
        assertEquals(1, partnerPending.size());
        assertEquals(51L, partnerPending.get(0).getId());
    }

    @Test
    void onlyTargetCookCanMarkAssignedMealAsThawed() {
        when(mealRepository.findById(50L)).thenReturn(Optional.of(assignedMeal));
        when(mealRepository.save(any(Meal.class))).thenAnswer(inv -> inv.getArgument(0));

        assertThrows(AccessDeniedException.class, () -> mealService.markMealAsThawed(50L, partner));

        MealDto thawed = mealService.markMealAsThawed(50L, cook);
        assertTrue(thawed.getIsThawed());
    }
}
