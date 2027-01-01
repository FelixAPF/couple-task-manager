package com.couple.taskmanager.service;

import com.couple.taskmanager.controller.RecipeController;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.MealDto;
import com.couple.taskmanager.model.dto.RecipeDto;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@SpringBootTest
@Transactional
class RecipeSourceIntegrationTest {
    private static final String URL = "https://youtu.be/example?t=42&list=abc#step";
    @Autowired RecipeService recipes;
    @Autowired EntityManager em;
    private final Household household = new Household();
    private final CTMUser user = new CTMUser();

    @BeforeEach
    void setup() {
        em.persist(household);
        user.setHousehold(household);
    }

    private Recipe recipe(String source) {
        Recipe recipe = new Recipe();
        recipe.setName("Risotto");
        recipe.setSourceUrl(source);
        recipe.setIngredients(new ArrayList<>());
        return recipe;
    }

    @Test
    void importUsesTheSubmittedLinkAndKeepsItThroughMealAndRecipeReloads() {
        var parser = mock(RecipeAIParserService.class);
        var controller = new RecipeController();
        ReflectionTestUtils.setField(controller, "aiParserService", parser);
        var parsed = new RecipeDto(recipe("https://unrelated.example"));
        when(parser.parseRecipeFromUrl(URL)).thenReturn(parsed);
        var result = controller.smartImportUrl(Map.of("url", "  " + URL + " ")).getBody();
        assertNotNull(result);
        assertEquals(URL, result.getSourceUrl());

        var id = recipes.create(recipe(result.getSourceUrl()), user).getId();
        em.flush();
        em.clear();
        assertEquals(URL, recipes.get(id, household.getId(), user).getSourceUrl());
        assertEquals(URL, recipes.list(household.getId(), user).get(0).getSourceUrl());
        Meal meal = new Meal();
        meal.setRecipe(em.find(Recipe.class, id));
        assertEquals(URL, new MealDto(meal).getRecipe().getSourceUrl());

        assertEquals(URL, recipes.update(id, recipe(null), user).getSourceUrl());
        String replacement = "https://example.org/recette#" + "a".repeat(300);
        assertEquals(replacement, recipes.update(id, recipe(replacement), user).getSourceUrl());
        em.flush();
        em.clear();
        assertEquals(replacement, recipes.get(id, household.getId(), user).getSourceUrl());
        recipes.update(id, recipe(""), user);
        em.flush();
        em.clear();
        assertNull(recipes.get(id, household.getId(), user).getSourceUrl());
    }

    @Test
    void rejectsUnsafeLinksBeforeSavingOrImporting() {
        var controller = new RecipeController();
        for (String bad : List.of("javascript:alert(1)", "//example.org", "https://a:b@example.org",
                "https:///missing", "https://example.org/" + "x".repeat(4096))) {
            assertThrows(ResponseStatusException.class, () -> recipes.create(recipe(bad), user));
            assertThrows(ResponseStatusException.class, () -> recipes.create(List.of(recipe(bad)), user));
            assertThrows(ResponseStatusException.class, () -> controller.smartImportUrl(Map.of("url", bad)));
        }
    }
}
