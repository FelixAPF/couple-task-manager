package com.couple.taskmanager.component;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.Meal;
import com.couple.taskmanager.model.Recipe;
import com.couple.taskmanager.repository.MealRepository;
import com.couple.taskmanager.service.FirebaseMessagingService;
import com.couple.taskmanager.service.MealService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.transaction.annotation.Transactional;

import java.lang.reflect.Method;
import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ThawingReminderJobTest {

    @Mock
    private MealRepository mealRepository;
    @Mock
    private MealService mealService;
    @Mock
    private FirebaseMessagingService notificationService;

    @InjectMocks
    private ThawingReminderJob job;

    @Test
    void checkThawingNeeded_isNotReadOnlyTransaction() throws NoSuchMethodException {
        Method method = ThawingReminderJob.class.getMethod("checkThawingNeeded");
        Transactional tx = method.getAnnotation(Transactional.class);
        assertNotNull(tx);
        assertFalse(tx.readOnly(), "ThawingReminderJob must stay read-write so DB notifications can persist");
    }

    @Test
    void checkThawingNeeded_notifiesAssignedSpouseAndContinuesOnErrors() {
        Household household = new Household();
        household.setId(1L);

        CTMUser spouse = new CTMUser();
        spouse.setId(20L);
        spouse.setName("Spouse");
        spouse.setHousehold(household);

        CTMUser user = new CTMUser();
        user.setId(10L);
        user.setName("Felix");
        user.setHousehold(household);
        household.setUsers(List.of(user, spouse));

        Recipe chicken = new Recipe();
        chicken.setName("Poulet mariné");

        Meal failingMeal = new Meal();
        failingMeal.setId(101L);
        failingMeal.setRecipe(chicken);
        failingMeal.setAssignedUser(user);
        failingMeal.setHousehold(household);
        failingMeal.setDate(new Date());

        Meal spouseMeal = new Meal();
        spouseMeal.setId(102L);
        spouseMeal.setRecipe(chicken);
        spouseMeal.setAssignedUser(spouse);
        spouseMeal.setHousehold(household);
        spouseMeal.setDate(new Date());

        when(mealService.getActiveThawWindowBounds(any())).thenReturn(new Date[]{new Date(), new Date()});
        when(mealRepository.findPendingThawMealsBetween(any(), any())).thenReturn(List.of(failingMeal, spouseMeal));
        doThrow(new RuntimeException("transient failure"))
                .when(notificationService)
                .sendNotificationWithNavigation(eq(user), anyString(), anyString(), eq("MEAL"), eq(101L));

        job.checkThawingNeeded();

        verify(notificationService, times(1))
                .sendNotificationWithNavigation(eq(spouse), contains("Décongélation"), contains("Poulet mariné"), eq("MEAL"), eq(102L));
    }
}
