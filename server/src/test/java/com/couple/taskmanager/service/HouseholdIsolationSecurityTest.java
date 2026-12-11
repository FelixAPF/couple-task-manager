package com.couple.taskmanager.service;

import com.couple.taskmanager.model.*;
import com.couple.taskmanager.repository.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class HouseholdIsolationSecurityTest {

    @Mock
    private RecipeRepository recipeRepository;
    @Mock
    private HouseholdRepository householdRepository;
    @Mock
    private GroceryCatalogService groceryCatalogService;
    @InjectMocks
    private RecipeService recipeService;

    @Mock
    private MealRepository mealRepository;
    @InjectMocks
    private MealService mealService;

    @Mock
    private ToDoItemRepository toDoItemRepository;
    @InjectMocks
    private ToDoListService toDoListService;

    private Household householdA;
    private Household householdB;
    private CTMUser userA;

    @BeforeEach
    void setup() {
        householdA = new Household();
        householdA.setId(1L);
        householdA.setEnableToDoList(true);

        householdB = new Household();
        householdB.setId(2L);
        householdB.setEnableToDoList(true);

        userA = new CTMUser();
        userA.setId(100L);
        userA.setHousehold(householdA);
    }

    @Test
    void blocksCrossHouseholdRecipeGetAndUpdate() {
        Recipe recipeInB = new Recipe();
        recipeInB.setId(55L);
        recipeInB.setHousehold(householdB);

        when(recipeRepository.findById(55L)).thenReturn(Optional.of(recipeInB));

        assertThrows(AccessDeniedException.class, () -> recipeService.get(55L, 1L, userA));
        assertThrows(AccessDeniedException.class, () -> recipeService.update(55L, new Recipe(), userA));
    }

    @Test
    void blocksCrossHouseholdMealGetAndUpdate() {
        Meal mealInB = new Meal();
        mealInB.setId(66L);
        mealInB.setHousehold(householdB);

        when(mealRepository.findById(66L)).thenReturn(Optional.of(mealInB));

        assertThrows(AccessDeniedException.class, () -> mealService.get(66L, 1L, userA));
        assertThrows(AccessDeniedException.class, () -> mealService.update(66L, new Meal(), userA));
    }

    @Test
    void blocksCrossHouseholdToDoGetUpdateDelete() {
        ToDoItem itemInB = new ToDoItem();
        itemInB.setId(77L);
        itemInB.setHousehold(householdB);

        when(toDoItemRepository.findById(77L)).thenReturn(Optional.of(itemInB));

        assertThrows(AccessDeniedException.class, () -> toDoListService.get(77L, 1L, userA));
        assertThrows(AccessDeniedException.class, () -> toDoListService.update(77L, new ToDoItem(), userA));
        assertThrows(AccessDeniedException.class, () -> toDoListService.delete(77L, 1L, userA));
    }
}
