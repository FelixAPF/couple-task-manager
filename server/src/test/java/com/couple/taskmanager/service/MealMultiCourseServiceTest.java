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

import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class MealMultiCourseServiceTest {

    @Mock
    private MealRepository mealRepository;
    @Mock
    private RecipeRepository recipeRepository;
    @Mock
    private CTMUserRepository userRepository;

    @InjectMocks
    private MealService mealService;

    private Household household;
    private CTMUser user;
    private Date dayOne;
    private Date dayTwo;
    private Meal steak;
    private Meal onionSoup;

    private Date dateOnly(int year, int month, int day) {
        Calendar cal = Calendar.getInstance();
        cal.set(year, month, day, 0, 0, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTime();
    }

    @BeforeEach
    void setup() {
        household = new Household();
        household.setId(1L);

        user = new CTMUser();
        user.setId(10L);
        user.setName("Felix");
        user.setHousehold(household);

        dayOne = dateOnly(2026, Calendar.DECEMBER, 15);
        dayTwo = dateOnly(2026, Calendar.DECEMBER, 16);

        Recipe steakRecipe = new Recipe();
        steakRecipe.setId(101L);
        steakRecipe.setName("Steak");
        steakRecipe.setIngredients(List.of());

        Recipe soupRecipe = new Recipe();
        soupRecipe.setId(102L);
        soupRecipe.setName("Onion Soup");
        soupRecipe.setIngredients(List.of());

        steak = new Meal();
        steak.setId(1L);
        steak.setDate(dayOne);
        steak.setHousehold(household);
        steak.setRecipe(steakRecipe);

        onionSoup = new Meal();
        onionSoup.setId(2L);
        onionSoup.setDate(dayOne);
        onionSoup.setHousehold(household);
        onionSoup.setRecipe(soupRecipe);
    }

    @Test
    void retrieveListDtoByDate_returnsAllMealsForSameDate() {
        when(mealRepository.findByDateAndHouseholdIdOrderByIdAsc(eq(dayOne), eq(1L)))
                .thenReturn(List.of(steak, onionSoup));

        List<MealDto> results = mealService.retrieveListDtoByDate(dayOne, user);

        assertEquals(2, results.size());
        assertEquals(1L, results.get(0).getId());
        assertEquals(2L, results.get(1).getId());
    }

    @Test
    void retrieveDtoByDate_returnsFirstMealWhenMultipleExist() {
        when(mealRepository.findByDateAndHouseholdIdOrderByIdAsc(eq(dayOne), eq(1L)))
                .thenReturn(List.of(steak, onionSoup));

        MealDto result = mealService.retrieveDtoByDate(dayOne, user);

        assertNotNull(result);
        assertEquals(1L, result.getId());
    }

    @Test
    void moveMealToNewDate_keepsExistingMealsOnTargetDate() {
        Meal salad = new Meal();
        salad.setId(3L);
        salad.setDate(dayTwo);
        salad.setHousehold(household);
        salad.setRecipe(onionSoup.getRecipe());

        when(mealRepository.findById(3L)).thenReturn(Optional.of(salad));
        when(mealRepository.save(any(Meal.class))).thenAnswer(inv -> inv.getArgument(0));

        MealDto moved = mealService.moveMealToNewDate(3L, dayOne, user);

        assertEquals(dayOne, moved.getDate());
        verify(mealRepository, never()).delete(any());
        verify(mealRepository).save(salad);
    }

    @Test
    void swapMeals_swapsSpecificMealsAcrossDates() {
        onionSoup.setDate(dayTwo);
        when(mealRepository.findById(1L)).thenReturn(Optional.of(steak));
        when(mealRepository.findById(2L)).thenReturn(Optional.of(onionSoup));
        when(mealRepository.save(any(Meal.class))).thenAnswer(inv -> inv.getArgument(0));

        mealService.swapMeals(1L, 2L, user);

        assertEquals(dayTwo, steak.getDate());
        assertEquals(dayOne, onionSoup.getDate());
    }

    @Test
    void createBulk_handlesDaysWithMultipleExistingMealsWithoutCrashing() {
        Recipe newRecipe = new Recipe();
        newRecipe.setId(103L);
        newRecipe.setName("Risotto");
        newRecipe.setIngredients(List.of());

        Meal payload = new Meal();
        payload.setDate(dayOne);
        payload.setRecipe(newRecipe);
        payload.setLocation("Home");
        payload.setIsThawingNeeded(false);

        when(recipeRepository.findById(103L)).thenReturn(Optional.of(newRecipe));
        when(mealRepository.findByDateAndHouseholdIdOrderByIdAsc(eq(dayOne), eq(1L)))
                .thenReturn(List.of(steak, onionSoup));
        when(mealRepository.save(any(Meal.class))).thenAnswer(inv -> inv.getArgument(0));

        List<MealDto> saved = mealService.createBulk(List.of(payload), user);

        assertEquals(1, saved.size());
        assertEquals(1L, saved.get(0).getId());
        assertEquals("Risotto", steak.getRecipe().getName());
    }
}
