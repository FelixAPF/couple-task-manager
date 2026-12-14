package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.Store;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.GrocerySuggestionDto;
import com.couple.taskmanager.model.dto.HouseholdDto;
import com.couple.taskmanager.model.dto.MealDto;
import com.couple.taskmanager.model.dto.UpdateHouseholdSettingsDto;
import com.couple.taskmanager.repository.*;
import com.couple.taskmanager.utils.GroceryNameNormalizer;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class GroceryBatchFeatureTest {

    @Mock private MealRepository mealRepository;
    @Mock private RecipeRepository recipeRepository;
    @Mock private CTMUserRepository userRepository;
    @InjectMocks private MealService mealService;

    @Mock private GroceryCatalogRepository catalogRepository;
    @Mock private ShoppingItemRepository shoppingItemRepository;
    @InjectMocks private GroceryCatalogService catalogService;

    @Mock private HouseholdRepository householdRepository;
    @InjectMocks private HouseholdService householdService;

    private Household household;
    private Household otherHousehold;
    private CTMUser user;

    @BeforeEach
    void setup() {
        household = new Household();
        household.setId(1L);
        household.setName("Foyer");
        household.setUsers(new ArrayList<>());

        otherHousehold = new Household();
        otherHousehold.setId(2L);

        user = new CTMUser();
        user.setId(10L);
        user.setName("Felix");
        user.setHousehold(household);
        household.getUsers().add(user);
    }

    @Test
    void markIngredientsPurchased_marksHouseholdMealsAndBlocksForeignMeals() {
        Recipe recipe = new Recipe();
        recipe.setId(5L);
        recipe.setName("Tacos");
        recipe.setIngredients(List.of());

        Meal ownMeal = new Meal();
        ownMeal.setId(100L);
        ownMeal.setHousehold(household);
        ownMeal.setRecipe(recipe);
        ownMeal.setIngredientsPurchased(false);

        Meal foreignMeal = new Meal();
        foreignMeal.setId(200L);
        foreignMeal.setHousehold(otherHousehold);
        foreignMeal.setRecipe(recipe);

        when(mealRepository.findById(100L)).thenReturn(Optional.of(ownMeal));
        when(mealRepository.saveAll(any())).thenAnswer(inv -> inv.getArgument(0));

        List<MealDto> updated = mealService.markIngredientsPurchased(List.of(100L), true, user);
        assertEquals(1, updated.size());
        assertTrue(updated.get(0).getIngredientsPurchased());
        assertTrue(ownMeal.getIngredientsPurchased());

        when(mealRepository.findById(200L)).thenReturn(Optional.of(foreignMeal));
        assertThrows(AccessDeniedException.class,
                () -> mealService.markIngredientsPurchased(List.of(200L), true, user));
    }

    @Test
    void resolvePreferredStores_matchesByNormalizedAndSkeletonKeys() {
        GroceryCatalogItem tomatoCatalog = new GroceryCatalogItem();
        tomatoCatalog.setId(1L);
        tomatoCatalog.setName("Tomate");
        tomatoCatalog.setNormalizedKey(GroceryNameNormalizer.toNormalizedKey("Tomate"));
        tomatoCatalog.setSkeletonKey(GroceryNameNormalizer.toSkeletonKey("Tomate"));
        tomatoCatalog.setDefaultStore(Store.IGA);

        GroceryCatalogItem cheeseCatalog = new GroceryCatalogItem();
        cheeseCatalog.setId(2L);
        cheeseCatalog.setName("Mozzarella");
        cheeseCatalog.setNormalizedKey(GroceryNameNormalizer.toNormalizedKey("Mozzarella"));
        cheeseCatalog.setSkeletonKey(GroceryNameNormalizer.toSkeletonKey("Mozzarella"));
        cheeseCatalog.setDefaultStore(Store.COSTCO);

        when(catalogRepository.countByHouseholdId(1L)).thenReturn(2L);
        when(catalogRepository.findAllByHouseholdIdAndHiddenFalseOrderByUsageCountDescLastUsedAtDesc(1L))
                .thenReturn(List.of(tomatoCatalog, cheeseCatalog));

        Map<String, GrocerySuggestionDto> resolved = catalogService.resolvePreferredStores(
                user,
                List.of("tomates", "Mozarela", "Ingrédient inconnu")
        );

        assertEquals(2, resolved.size());
        assertEquals(Store.IGA, resolved.get("tomates").getDefaultStore());
        assertEquals("Tomate", resolved.get("tomates").getName());
        assertEquals(Store.COSTCO, resolved.get("Mozarela").getDefaultStore());
        assertNull(resolved.get("Ingrédient inconnu"));
    }

    @Test
    void updateHouseholdSettings_updatesGroceryBatchPeriodMode() throws Exception {
        when(householdRepository.findById(1L)).thenReturn(Optional.of(household));
        when(householdRepository.save(any(Household.class))).thenAnswer(inv -> inv.getArgument(0));

        UpdateHouseholdSettingsDto req = new UpdateHouseholdSettingsDto();
        req.setGroceryBatchPeriodMode("AUTO_SPLIT");

        HouseholdDto dto = householdService.updateHouseholdSettings(req, user);
        assertEquals("AUTO_SPLIT", dto.getGroceryBatchPeriodMode());

        // Invalid value should be ignored without breaking existing setting
        req.setGroceryBatchPeriodMode("INVALID");
        HouseholdDto unchanged = householdService.updateHouseholdSettings(req, user);
        assertEquals("AUTO_SPLIT", unchanged.getGroceryBatchPeriodMode());
    }
}
