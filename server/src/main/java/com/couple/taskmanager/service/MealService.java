package com.couple.taskmanager.service;

import com.couple.taskmanager.utils.RecipeSourceUrl;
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

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.NoSuchElementException;
import java.util.Optional;

@Service
public class MealService implements IGenericService<Meal, MealDto> {
    public static final ZoneId TORONTO_ZONE = ZoneId.of("America/Toronto");
    public static final int THAW_REMINDER_START_HOUR = 17;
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
        if (!Boolean.TRUE.equals(meal.getIsThawingNeeded())) {
            meal.setIsThawed(false);
        } else if (meal.getIsThawed() == null) {
            meal.setIsThawed(Boolean.TRUE.equals(existing.getIsThawed()));
        }
        Long existingRecipeId = existing.getRecipe() != null ? existing.getRecipe().getId() : null;
        Long nextRecipeId = meal.getRecipe() != null ? meal.getRecipe().getId() : null;
        boolean recipeChanged = existingRecipeId != null ? !existingRecipeId.equals(nextRecipeId) : nextRecipeId != null;
        if (recipeChanged) {
            meal.setIngredientsPurchased(false);
        } else if (meal.getIngredientsPurchased() == null) {
            meal.setIngredientsPurchased(Boolean.TRUE.equals(existing.getIngredientsPurchased()));
        }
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
            recipe.setSourceUrl(RecipeSourceUrl.normalize(recipe.getSourceUrl()));
            recipe = recipeRepository.save(recipe);
        }
        Meal newMeal = new Meal();
        newMeal.setHousehold(user.getHousehold());
        newMeal.setDate(normalizeDate(meal.getDate()));
        newMeal.setLocation(meal.getLocation());
        newMeal.setIsThawingNeeded(meal.getIsThawingNeeded());
        newMeal.setIsThawed(Boolean.TRUE.equals(meal.getIsThawed()));
        newMeal.setIngredientsPurchased(Boolean.TRUE.equals(meal.getIngredientsPurchased()));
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
                recipe.setSourceUrl(RecipeSourceUrl.normalize(recipe.getSourceUrl()));
                recipe = recipeRepository.save(recipe);
            }

            // FIX: UPSERT LOGIC
            // Before, it was trying to create new meals even if one existed, causing a crash.
            // Now, it finds the existing meal and silently overwrites it.
            List<Meal> existingMeals = repository.findByDateAndHouseholdIdOrderByIdAsc(normalizedDate, user.getHousehold().getId());
            Meal existingMeal = existingMeals.isEmpty() ? null : existingMeals.get(0);

            if (existingMeal != null) {
                Long previousRecipeId = existingMeal.getRecipe() != null ? existingMeal.getRecipe().getId() : null;
                Recipe resolvedRecipe = byId.orElse(recipe);
                Long nextRecipeId = resolvedRecipe != null ? resolvedRecipe.getId() : null;
                boolean recipeChanged = previousRecipeId != null ? !previousRecipeId.equals(nextRecipeId) : nextRecipeId != null;

                existingMeal.setRecipe(resolvedRecipe);
                existingMeal.setLocation(meal.getLocation());
                existingMeal.setIsThawingNeeded(meal.getIsThawingNeeded());
                if (!Boolean.TRUE.equals(meal.getIsThawingNeeded()) || recipeChanged) {
                    existingMeal.setIsThawed(false);
                }
                if (recipeChanged) {
                    existingMeal.setIngredientsPurchased(false);
                }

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
        return repository.findByDateBetweenAndHouseholdId(startDate, endDate, user.getHousehold().getId())
                .stream()
                .sorted(java.util.Comparator.comparing(Meal::getDate, java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder()))
                        .thenComparing(Meal::getId, java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder())))
                .map(MealDto::new)
                .toList();
    }

    public MealDto retrieveDtoByDate(Date date, CTMUser user) {
        Meal meal = retrieveByDate(date, user);
        if(meal == null) return null;
        return new MealDto(meal);
    }

    public List<MealDto> retrieveListDtoByDate(Date date, CTMUser user) {
        return StreamUtils.mapToList(
                repository.findByDateAndHouseholdIdOrderByIdAsc(normalizeDate(date), user.getHousehold().getId()),
                MealDto::new
        );
    }

    private Meal retrieveByDate(Date date, CTMUser user) {
        List<Meal> meals = repository.findByDateAndHouseholdIdOrderByIdAsc(normalizeDate(date), user.getHousehold().getId());
        return meals.isEmpty() ? null : meals.get(0);
    }

    public MealDto moveMealToNewDate(Long id, Date newDate, CTMUser user) {
        Date normalizedNewDate = normalizeDate(newDate);
        Meal meal = repository.findById(id).orElseThrow(()-> new NoSuchElementException("Meal with id " + id + " not found."));
        if (!meal.getHousehold().getId().equals(user.getHousehold().getId())) {
            throw new IllegalArgumentException("This meal is not part of your household");
        }

        meal.setDate(normalizedNewDate);
        return new MealDto(repository.save(meal));
    }

    public MealDto swapMealToNewDate(Long id, Date newDate, CTMUser user) {
        Date normalizedNewDate = normalizeDate(newDate);
        Meal meal1 = repository.findById(id).orElseThrow(()-> new NoSuchElementException("Meal with id " + id + " not found."));
        Meal meal2 = retrieveByDate(normalizedNewDate, user);
        if (meal2 == null) {
            return moveMealToNewDate(id, newDate, user);
        }
        return swapMeals(meal1.getId(), meal2.getId(), user);
    }

    public MealDto swapMeals(Long id, Long targetMealId, CTMUser user) {
        Meal meal1 = repository.findById(id).orElseThrow(()-> new NoSuchElementException("Meal with id " + id + " not found."));
        Meal meal2 = repository.findById(targetMealId).orElseThrow(()-> new NoSuchElementException("Meal with id " + targetMealId + " not found."));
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

    /**
     * Returns [startDate, endDate] covering meals eligible for thawing reminders at the given Toronto time:
     * starting at 17:00 the evening before (includes today + tomorrow) and continuing until the end of the meal day.
     */
    public Date[] getActiveThawWindowBounds(ZonedDateTime nowToronto) {
        LocalDate torontoToday = nowToronto.toLocalDate();
        LocalDate endLocalDate = nowToronto.getHour() >= THAW_REMINDER_START_HOUR
                ? torontoToday.plusDays(1)
                : torontoToday;

        ZoneId serverZone = ZoneId.systemDefault();
        Date startDate = Date.from(torontoToday.atStartOfDay(serverZone).toInstant());
        Date endDate = Date.from(endLocalDate.atTime(23, 59, 59, 999_000_000).atZone(serverZone).toInstant());
        return new Date[]{startDate, endDate};
    }

    public List<MealDto> getPendingThawMeals(CTMUser user) {
        return getPendingThawMeals(user, ZonedDateTime.now(TORONTO_ZONE));
    }

    public List<MealDto> getPendingThawMeals(CTMUser user, ZonedDateTime nowToronto) {
        if (user == null || user.getHousehold() == null) {
            return List.of();
        }
        Date[] bounds = getActiveThawWindowBounds(nowToronto);
        return StreamUtils.ofNullable(
                        repository.findPendingThawMealsForHouseholdBetween(user.getHousehold().getId(), bounds[0], bounds[1]))
                .filter(meal -> isTargetCookOrUnassigned(meal, user))
                .map(MealDto::new)
                .toList();
    }

    public MealDto markMealAsThawed(Long mealId, CTMUser user) {
        Meal meal = repository.findById(mealId)
                .orElseThrow(() -> new NoSuchElementException("Meal with id " + mealId + " not found."));
        if (user == null || user.getHousehold() == null
                || !meal.getHousehold().getId().equals(user.getHousehold().getId())) {
            throw new AccessDeniedException("This meal is not part of your household");
        }
        if (!isTargetCookOrUnassigned(meal, user)) {
            throw new AccessDeniedException("Only the assigned cook can mark this meal as thawed");
        }
        meal.setIsThawed(true);
        return new MealDto(repository.save(meal));
    }

    private boolean isTargetCookOrUnassigned(Meal meal, CTMUser user) {
        return meal.getAssignedUser() == null || meal.getAssignedUser().getId().equals(user.getId());
    }

    public List<MealDto> markIngredientsPurchased(List<Long> mealIds, boolean purchased, CTMUser user) {
        if (user == null || user.getHousehold() == null) {
            throw new AccessDeniedException("User does not belong to a household");
        }
        if (mealIds == null || mealIds.isEmpty()) {
            return List.of();
        }
        Long householdId = user.getHousehold().getId();
        List<Meal> toSave = new java.util.ArrayList<>();
        for (Long mealId : mealIds) {
            if (mealId == null) continue;
            Meal meal = repository.findById(mealId)
                    .orElseThrow(() -> new NoSuchElementException("Meal with id " + mealId + " not found."));
            if (!meal.getHousehold().getId().equals(householdId)) {
                throw new AccessDeniedException("This meal is not part of your household");
            }
            meal.setIngredientsPurchased(purchased);
            toSave.add(meal);
        }
        return repository.saveAll(toSave).stream().map(MealDto::new).toList();
    }
}