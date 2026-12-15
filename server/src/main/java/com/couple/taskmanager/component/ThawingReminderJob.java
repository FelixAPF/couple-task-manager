package com.couple.taskmanager.component;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Meal;
import com.couple.taskmanager.repository.MealRepository;
import com.couple.taskmanager.service.FirebaseMessagingService;
import com.couple.taskmanager.service.MealService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Date;
import java.util.List;

@Component
public class ThawingReminderJob {

    @Autowired
    private MealRepository mealRepository;
    @Autowired
    private MealService mealService;
    @Autowired
    private FirebaseMessagingService notificationService;

    // Starts alerting for tomorrow's meals at 5:00 PM Toronto time and repeats hourly until marked thawed
    @Scheduled(cron = "0 0 * * * *", zone = "America/Toronto")
    @Transactional
    public void checkThawingNeeded() {
        ZonedDateTime nowToronto = ZonedDateTime.now(MealService.TORONTO_ZONE);
        Date[] bounds = mealService.getActiveThawWindowBounds(nowToronto);
        LocalDate torontoToday = nowToronto.toLocalDate();

        List<Meal> meals = mealRepository.findPendingThawMealsBetween(bounds[0], bounds[1]);

        for (Meal meal : meals) {
            try {
                String recipeName = meal.getRecipe() != null ? meal.getRecipe().getName() : "Repas inconnu";
                LocalDate mealLocalDate = meal.getDate() != null
                        ? meal.getDate().toInstant().atZone(ZoneId.systemDefault()).toLocalDate()
                        : torontoToday.plusDays(1);
                boolean isForToday = !mealLocalDate.isAfter(torontoToday);

                String title = "Décongélation requise ❄️";
                String message = isForToday
                        ? "Pour aujourd'hui : " + recipeName + " (confirmez dès que c'est sorti !)"
                        : "Pour demain : " + recipeName;

                if (meal.getAssignedUser() != null) {
                    notificationService.sendNotificationWithNavigation(
                            meal.getAssignedUser(),
                            title,
                            message,
                            "MEAL",
                            meal.getId()
                    );
                } else if (meal.getHousehold() != null && meal.getHousehold().getUsers() != null) {
                    for (CTMUser user : meal.getHousehold().getUsers()) {
                        notificationService.sendNotificationWithNavigation(
                                user,
                                title,
                                message,
                                "MEAL",
                                meal.getId()
                        );
                    }
                }
            } catch (Exception e) {
                System.err.println("Failed to send thawing reminder for meal " + meal.getId() + ": " + e.getMessage());
            }
        }
    }
}
