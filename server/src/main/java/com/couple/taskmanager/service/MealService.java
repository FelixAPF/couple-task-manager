package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Meal;
import com.couple.taskmanager.model.Recipe;
import com.couple.taskmanager.model.dto.MealDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.MealRepository;
import com.couple.taskmanager.repository.RecipeRepository;
import com.couple.taskmanager.utils.StreamUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.expression.AccessException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;

import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;

@Service
public class MealService implements IGenericService<Meal, MealDto> {
    @Autowired
    MealRepository repository;
    @Autowired
    RecipeRepository recipeRepository;
    @Autowired
    CTMUserRepository userRepository;

    // FIX: Utility method to strictly lock dates to midnight on the server
    private Date normalizeDate(Date date) {
        if (date == null) return null;
        Calendar cal = Calendar.getInstance();
        cal.setTime(date);
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);
        return cal.getTime();
    }

    @Override
    public MealDto get(Long id, Long householdId, CTMUser user) {
        Meal meal = repository.findById(id)
                .orElseThrow(() -> new NoSuchElementException("No recipe with id " + id + " found"));
        if (!meal.getHousehold().getId().equals(householdId)) {
            throw new AccessDeniedException("This meal is not part of your household");
        }
        return new MealDto(meal);
    }

    @Override
    public List<MealDto> list(Long householdId, CTMUser user) {
        return StreamUtils.ofNullable(repository.findAllByHouseholdId(householdId)).map(MealDto::new).toList();
    }

    @Override
    public MealDto update(Long id, Meal meal, CTMUser user) {
        Meal existing = repository.findById(id).orElseThrow(NoSuchElementException::new);
        if (!existing.getHousehold().getId().equals(user.getHousehold().getId())) {
            throw new AccessDeniedException("This meal is not part of your household");
        }
        meal.setId(id);
        meal.setHousehold(existing.getHousehold());
        meal.setDate(normalizeDate(meal.getDate()));
        return new MealDto(repository.save(meal));
    }

    @Override
    public void delete(Long id, Long householdId, CTMUser user) {
        Meal meal = repository.findById(id).orElseThrow(()-> new NoSuchElementException("Meal with id " + id + " not found."));
        if (!meal.getHousehold().getId().equals(householdId)) {
            throw new IllegalArgumentException("This meal is not part of your household");
        }
        repository.delete(meal);
    }

    @Override
    public MealDto create(Meal meal, CTMUser user) {
        Recipe recipe = meal.getRecipe();
        Optional<Recipe> byId = recipeRepository.findById(recipe.getId());
        if(byId.isEmpty()){
            if(recipe.getHousehold() == null){
                recipe.setHousehold(user.getHousehold());
            }
            recipe = recipeRepository.save(recipe);
        }
        Meal newMeal = new Meal();
        newMeal.setHousehold(user.getHousehold());
        newMeal.setDate(normalizeDate(meal.getDate()));
        newMeal.setLocation(meal.getLocation());
        newMeal.setIsThawingNeeded(meal.getIsThawingNeeded());
        newMeal.setRecipe(byId.orElse(recipe));

        if (meal.getAssignedUser() != null && meal.getAssignedUser().getId() != null) {
            CTMUser assignedUser = userRepository.findById(meal.getAssignedUser().getId()).orElse(null);
            newMeal.setAssignedUser(assignedUser);
        }

        return new MealDto(repository.save(newMeal));
    }

    public List<MealDto> createBulk(List<Meal> meals, CTMUser user) {
        return meals.stream().map(meal -> {
            Date normalizedDate = normalizeDate(meal.getDate());

            Recipe recipe = meal.getRecipe();
            Optional<Recipe> byId = recipeRepository.findById(recipe.getId());
            if(byId.isEmpty()){
                if(recipe.getHousehold() == null){
                    recipe.setHousehold(user.getHousehold());
                }
                recipe = recipeRepository.save(recipe);
            }

            // FIX: UPSERT LOGIC
            // Before, it was trying to create new meals even if one existed, causing a crash.
            // Now, it finds the existing meal and silently overwrites it.
            Meal existingMeal = repository.findByDateAndHouseholdId(normalizedDate, user.getHousehold().getId()).orElse(null);

            if (existingMeal != null) {
                existingMeal.setRecipe(byId.orElse(recipe));
                existingMeal.setLocation(meal.getLocation());
                existingMeal.setIsThawingNeeded(meal.getIsThawingNeeded());

                if (meal.getAssignedUser() != null && meal.getAssignedUser().getId() != null) {
                    CTMUser assignedUser = userRepository.findById(meal.getAssignedUser().getId()).orElse(null);
                    existingMeal.setAssignedUser(assignedUser);
                } else {
                    existingMeal.setAssignedUser(null);
                }
                return new MealDto(repository.save(existingMeal));
            } else {
                meal.setDate(normalizedDate);
                return this.create(meal, user);
            }
        }).toList();
    }

    public List<MealDto> retrieveByDateRange(long startDateMillis, long endDateMillis, CTMUser user) {
        Date startDate = normalizeDate(new Date(startDateMillis));
        Date endDate = normalizeDate(new Date(endDateMillis));
        return StreamUtils.mapToList(repository.findByDateBetweenAndHouseholdId(startDate, endDate, user.getHousehold().getId()), MealDto::new);
    }

    public MealDto retrieveDtoByDate(Date date, CTMUser user) {
        Meal meal = retrieveByDate(date, user);
        if(meal == null) return null;
        return new MealDto(meal);
    }

    private Meal retrieveByDate(Date date, CTMUser user) {
        return repository.findByDateAndHouseholdId(normalizeDate(date), user.getHousehold().getId()).orElse(null);
    }

    public MealDto moveMealToNewDate(Long id, Date newDate, CTMUser user) {
        Date normalizedNewDate = normalizeDate(newDate);
        Meal currentMeal = retrieveByDate(normalizedNewDate, user);
        Meal meal = repository.findById(id).orElseThrow(()-> new NoSuchElementException("Meal with id " + id + " not found."));
        if(meal == null) throw new NoSuchElementException();
        if(currentMeal != null){
            if (!meal.getHousehold().getId().equals(user.getHousehold().getId()) || !currentMeal.getHousehold().getId().equals(user.getHousehold().getId())) {
                throw new IllegalArgumentException("This meal is not part of your household");
            }
            repository.delete(currentMeal);
        }

        meal.setDate(normalizedNewDate);
        return new MealDto(repository.save(meal));
    }

    public MealDto swapMealToNewDate(Long id, Date newDate, CTMUser user) {
        Date normalizedNewDate = normalizeDate(newDate);
        Meal meal1 = repository.findById(id).orElseThrow(()-> new NoSuchElementException("Meal with id " + id + " not found."));
        Meal meal2 = repository.findByDateAndHouseholdId(normalizedNewDate, user.getHousehold().getId()).orElseThrow(NoSuchElementException::new);
        if (!meal1.getHousehold().getId().equals(user.getHousehold().getId()) || !meal2.getHousehold().getId().equals(user.getHousehold().getId()) ) {
            throw new IllegalArgumentException("This meal is not part of your household");
        }
        Date date1 = meal1.getDate();
        Date date2 = meal2.getDate();
        meal1.setDate(date2);
        meal2.setDate(date1);
        repository.save(meal1);
        repository.save(meal2);
        return new MealDto(meal1);
    }

    public void assignUserToMeal(Long mealId, Long userId, CTMUser user){
        Meal meal = repository.findById(mealId).orElseThrow(() -> new NoSuchElementException("Meal with id " + mealId + " not found."));

        CTMUser assignedUser = userRepository.findById(userId).orElse(null);
        if(assignedUser != null && !user.getHousehold().getId().equals(assignedUser.getHousehold().getId())){
            throw new AccessDeniedException("User is not apart of this household");
        } else if (userId != 0 && !user.getHousehold().getId().equals(meal.getHousehold().getId())){
            throw new AccessDeniedException("Meal is not a part of this household");
        }

        meal.setAssignedUser(assignedUser);
        repository.save(meal);
    }
}