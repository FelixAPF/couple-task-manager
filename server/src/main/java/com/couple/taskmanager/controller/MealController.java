// server/src/main/java/com/couple/taskmanager/controller/MealController.java
package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Meal;
import com.couple.taskmanager.model.dto.MealDateRangeDto;
import com.couple.taskmanager.model.dto.MealDto;
import com.couple.taskmanager.service.MealService;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.util.Date;
import java.util.List;

@RestController
@RequestMapping("/meals")
public class MealController extends GenericController<Meal, MealDto, MealService> {

    @PostMapping("/by-date-range")
    public List<MealDto> retrieveByDateRange(@RequestBody MealDateRangeDto dateRangeDto, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.retrieveByDateRange(dateRangeDto.getStartDate(), dateRangeDto.getEndDate(), (CTMUser) userDetails);
    }

    @GetMapping("/by-date/{date}")
    public MealDto retrieveMealByDate(@PathVariable("date") Date date, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.retrieveDtoByDate(date, (CTMUser) userDetails);
    }

    @GetMapping("/by-date/{date}/all")
    public List<MealDto> retrieveMealsByDate(@PathVariable("date") Date date, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.retrieveListDtoByDate(date, (CTMUser) userDetails);
    }

    @PutMapping("/{id}/move")
    public MealDto moveMealToNewDate(@PathVariable("id") Long id, @RequestBody Date newDate, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.moveMealToNewDate(id, newDate, (CTMUser) userDetails);
    }

    @PutMapping("/{id}/swap")
    public MealDto swapMealToNewDate(@PathVariable("id") Long id, @RequestBody Date newDate, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.swapMealToNewDate(id, newDate, (CTMUser) userDetails);
    }

    @PutMapping("/{id}/swap-with/{targetId}")
    public MealDto swapMeals(@PathVariable("id") Long id, @PathVariable("targetId") Long targetId, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.swapMeals(id, targetId, (CTMUser) userDetails);
    }

    @PostMapping("/{id}/assign/{userId}")
    public void assignUserToMeal(@PathVariable("id") Long mealId, @PathVariable("userId") Long userId, @AuthenticationPrincipal UserDetails userDetails){
        this.service.assignUserToMeal(mealId, userId, (CTMUser) userDetails);
    }

    @GetMapping("/meal/today")
    public MealDto getMealForToday(@AuthenticationPrincipal UserDetails userDetails){
        OffsetDateTime today = OffsetDateTime.now();
        Date date = java.sql.Date.valueOf(today.toLocalDate());
        return this.service.retrieveDtoByDate(date, (CTMUser) userDetails);
    }

    @PostMapping("/bulk")
    public List<MealDto> bulkSave(@RequestBody List<Meal> meals, @AuthenticationPrincipal UserDetails userDetails){
        return this.service.createBulk(meals, (CTMUser) userDetails);
    }

    @GetMapping("/pending-thaw")
    public List<MealDto> getPendingThawMeals(@AuthenticationPrincipal UserDetails userDetails) {
        return this.service.getPendingThawMeals((CTMUser) userDetails);
    }

    @PostMapping("/{id}/mark-thawed")
    public MealDto markMealAsThawed(@PathVariable("id") Long id, @AuthenticationPrincipal UserDetails userDetails) {
        return this.service.markMealAsThawed(id, (CTMUser) userDetails);
    }

    @PostMapping("/mark-ingredients-purchased")
    public List<MealDto> markIngredientsPurchased(
            @RequestBody MarkIngredientsPurchasedRequest request,
            @AuthenticationPrincipal UserDetails userDetails) {
        boolean purchased = request.purchased() == null || request.purchased();
        return this.service.markIngredientsPurchased(request.mealIds(), purchased, (CTMUser) userDetails);
    }

    public record MarkIngredientsPurchasedRequest(List<Long> mealIds, Boolean purchased) {}
}