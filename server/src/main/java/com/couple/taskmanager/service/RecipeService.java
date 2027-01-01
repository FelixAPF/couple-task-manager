package com.couple.taskmanager.service;

import com.couple.taskmanager.utils.RecipeSourceUrl;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.Recipe;
import com.couple.taskmanager.model.dto.RecipeDto;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.RecipeRepository;
import com.couple.taskmanager.utils.StreamUtils;
import jakarta.transaction.SystemException;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.PageRequest;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class RecipeService implements IGenericService<Recipe, RecipeDto> {
    @Autowired
    RecipeRepository repository;
    @Autowired
    HouseholdRepository householdRepository;
    @Autowired
    GroceryCatalogService groceryCatalogService;

    Map<Long, List<RecipeDto>> recipeDtoMap = new ConcurrentHashMap<>();


    @Override
    public RecipeDto get(Long id, Long householdId, CTMUser user) {
        Recipe recipe = repository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("No recipe with id " + id + " found"));
        if (!Objects.equals(householdId, recipe.getHousehold().getId())) {
            throw new AccessDeniedException("Household is not yours");
        }
        return new RecipeDto(recipe);
    }

    @Override
    public List<RecipeDto> list(Long householdId, CTMUser user) {
        List<RecipeDto> recipeDtos;
        if(recipeDtoMap.containsKey(householdId)){
            recipeDtos = recipeDtoMap.get(householdId);
        } else {
            recipeDtos = repository.findAllByHouseholdId(user.getHousehold().getId()).stream().map(RecipeDto::new).toList();
            recipeDtoMap.put(householdId, recipeDtos);
        }
        return recipeDtos;
    }

    @Override
    public RecipeDto update(Long id, Recipe recipe, CTMUser user) {
        Recipe existing = repository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("No recipe with id " + id));
        if (!Objects.equals(user.getHousehold().getId(), existing.getHousehold().getId())) {
            throw new AccessDeniedException("Household is not yours");
        }
        Household household = householdRepository.findById(user.getHousehold().getId()).orElseThrow(() -> new NoSuchElementException("No household with id "));
        // Older clients omit the link. An empty string explicitly removes it.
        recipe.setSourceUrl(recipe.getSourceUrl() == null ? existing.getSourceUrl()
                : RecipeSourceUrl.normalize(recipe.getSourceUrl()));
        recipe.setId(id);
        recipe.setHousehold(household);

        Recipe saved = repository.save(recipe);
        recordIngredientsInCatalog(household, saved);
        RecipeDto recipeDto = new RecipeDto(saved);
        synchronizeHouseholdMapData(household.getId());
        return recipeDto;
    }

    @Override
    public void delete(Long id, Long householdId, CTMUser user) {
        Recipe recipeToDelete = repository.findById(id).orElse(null);
        if(recipeToDelete == null || !Objects.equals(householdId, recipeToDelete.getHousehold().getId())){
            throw new IllegalArgumentException("Household is not yours");
        }
        repository.delete(recipeToDelete);
        synchronizeHouseholdMapData(householdId);
    }

    @Override
    public RecipeDto create(Recipe recipe, CTMUser user) {
        recipe.setSourceUrl(RecipeSourceUrl.normalize(recipe.getSourceUrl()));
        if(recipe.getHousehold() == null){
            recipe.setHousehold(user.getHousehold());
        }
        Recipe saved = repository.save(recipe);
        recordIngredientsInCatalog(saved.getHousehold(), saved);
        RecipeDto recipeDto = new RecipeDto(saved);
        synchronizeHouseholdMapData(user.getHousehold().getId());
        return recipeDto;
    }


    public List<RecipeDto> create(List<Recipe> recipes, CTMUser user) {
        Household household = householdRepository.findById(user.getHousehold().getId()).orElseThrow(NoSuchElementException::new);
        recipes.forEach(recipe -> {
            recipe.setSourceUrl(RecipeSourceUrl.normalize(recipe.getSourceUrl()));
            if(recipe.getHousehold() == null){
                recipe.setHousehold(household);
            }
        });
        List<Recipe> savedRecipes = repository.saveAll(recipes);
        savedRecipes.forEach(r -> recordIngredientsInCatalog(household, r));
        List<RecipeDto> list = savedRecipes.stream().map(RecipeDto::new).toList();
        synchronizeHouseholdMapData(user.getHousehold().getId());
        return list;
    }

    private void recordIngredientsInCatalog(Household household, Recipe recipe) {
        if (household == null || recipe == null || recipe.getIngredients() == null) return;
        recipe.getIngredients().forEach(ing -> {
            if (ing != null && ing.getName() != null && !ing.getName().isBlank()) {
                groceryCatalogService.recordItem(household, ing.getName(), null, ing.getUnit());
            }
        });
    }

    public List<RecipeDto> findByRecipeType(String recipeType, CTMUser user) {
        return repository.findByRecipeTypeAndHouseholdId(recipeType, user.getHousehold().getId()).stream().map(RecipeDto::new).toList();
    }

    private void synchronizeHouseholdMapData(Long householdId){
        List<Recipe> allByHouseholdId = repository.findAllByHouseholdId(householdId);
        recipeDtoMap.put(householdId, StreamUtils.mapToList(allByHouseholdId, RecipeDto::new));
    }

    /**
     * Names of recipes the household already has, used to tell the AI generator
     * what not to repeat when generating new bulk recipe ideas.
     */
    public List<String> getExistingRecipeNames(CTMUser user) {
        Long householdId = user.getHousehold().getId();
        return repository.findNamesByHouseholdId(householdId);
    }

    public RecipeDto findRandomRecipe(CTMUser user) throws SystemException {
        Long householdId = user.getHousehold().getId();
        if(householdId == null) throw new SystemException("Household is null");

        long qty = repository.countByHouseholdId(householdId);
        if (qty == 0) {
            throw new NoSuchElementException("No recipes found for this household");
        }

        int idx = (int) (Math.random() * qty);

        PageRequest pageRequest = PageRequest.of(idx, 1);
        List<Recipe> recipes = repository.findByHouseholdId(householdId, pageRequest);

        if (recipes.isEmpty()) {
            throw new NoSuchElementException("Error fetching random recipe");
        }

        return new RecipeDto(recipes.get(0));
    }
}