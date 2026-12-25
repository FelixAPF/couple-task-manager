package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.Frequency;
import com.couple.taskmanager.enums.Room;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.TaskActivityRequest;
import com.couple.taskmanager.model.dto.TaskDto;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.Date;
import java.util.List;
import java.util.NoSuchElementException;

import static com.couple.taskmanager.model.TaskActivity.Mode.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@Transactional
class TaskActivityIntegrationTest {
    @Autowired EntityManager em;
    @Autowired TaskService service;
    @Autowired WebApplicationContext context;
    private final CTMUser actor = new CTMUser();
    private final LocalDate today = TaskActivity.today();
    private MockMvc mvc;
    private Long id;

    @BeforeEach
    void setup() {
        Household home = new Household();
        em.persist(home);
        actor.setHousehold(home);
        actor.setId(9999L);
        Task task = new Task();
        task.setTitle("Spa");
        task.setDescription("Filters");
        task.setRoom(Room.OUTSIDE);
        task.setFrequency(Frequency.WEEKLY);
        task.setDueDate(Date.from(today.minusDays(75).atStartOfDay(TaskActivity.ZONE).toInstant()));
        id = service.create(task, actor).getId();
        em.flush();
        em.clear();
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(actor, null, List.of()));
    }

    @AfterEach
    void close() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void datesRoundTripAndPausedTasksOnlyAppearInManagement() throws Exception {
        mvc.perform(get("/tasks")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].active").value(true))
                .andExpect(jsonPath("$[0].activityMode").value("ENABLED"));
        mvc.perform(put("/tasks/activity").contentType("application/json").content("""
                {"taskIds":[%d],"activityMode":"PERIOD","pauseStart":"%s","resumeOn":"%s"}
                """.formatted(id, today, today.plusDays(7))))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].active").value(false));
        em.flush();
        em.clear();
        assertEquals(today, em.find(Task.class, id).getActivity().getActivityConfiguredOn());
        mvc.perform(get("/tasks").param("includePaused", "true")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].active").value(false))
                .andExpect(jsonPath("$[0].pauseStart").value(today.toString()))
                .andExpect(jsonPath("$[0].resumeOn").value(today.plusDays(7).toString()));
        mvc.perform(get("/tasks/library")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].pauseStart").value(today.toString()))
                .andExpect(jsonPath("$[0].resumeOn").value(today.plusDays(7).toString()));
        mvc.perform(get("/tasks")).andExpect(jsonPath("$").isEmpty());
        mvc.perform(get("/tasks/dashboard")).andExpect(jsonPath("$").isEmpty());
        mvc.perform(put("/tasks/activity").contentType("application/json").content("""
                {"taskIds":[%d],"activityMode":"ENABLED"}
                """.formatted(id))).andExpect(status().isOk());
        TaskDto resumed = service.getDashboardTasks("WEEK", actor).getFirst();
        assertTrue(resumed.isActive());
        assertEquals(today, resumed.getDueDate().toInstant().atZone(TaskActivity.ZONE).toLocalDate());
        assertTrue(service.getTaskHistory(id, actor).isEmpty());
    }

    @Test
    void winterPausePreservesBothCalendarDays() {
        LocalDate start = LocalDate.of(2001, 11, 1);
        LocalDate resume = LocalDate.of(2001, 5, 1);
        service.setActivity(new TaskActivityRequest(List.of(id), ANNUAL, start, resume), actor);
        em.flush();
        em.clear();
        TaskActivity saved = em.find(Task.class, id).getActivity();
        assertEquals(start, saved.getPauseStart());
        assertEquals(resume, saved.getResumeOn());
    }

    @Test
    void crossHouseholdSelectionIsRejectedBeforeAnyChanges() {
        Household other = new Household();
        em.persist(other);
        Task foreign = new Task();
        foreign.setTitle("Other");
        foreign.setDescription("Other");
        foreign.setRoom(Room.OFFICE);
        foreign.setFrequency(Frequency.MONTHLY);
        foreign.setHousehold(other);
        em.persist(foreign);
        assertThrows(NoSuchElementException.class, () -> service.setActivity(
                new TaskActivityRequest(List.of(id, foreign.getId()), DISABLED, null, null), actor));
        assertTrue(service.library(actor).getFirst().isActive());
        assertNull(foreign.getActivity());
    }

    @Test
    void staleEditAndCompletionCannotReactivateDisabledTask() throws Exception {
        Task stale = new Task();
        stale.setId(id);
        stale.setTitle("Updated spa");
        stale.setDescription("Filters");
        stale.setFrequency(Frequency.MONTHLY);
        stale.setRoom(Room.OUTSIDE);
        service.setActivity(new TaskActivityRequest(List.of(id), DISABLED, null, null), actor);
        assertFalse(service.create(stale, actor).isActive());
        em.flush();
        em.clear();
        mvc.perform(post("/tasks/{id}/complete", id)).andExpect(status().isConflict());
        assertTrue(service.getTaskHistory(id, actor).isEmpty());
        assertThrows(ResponseStatusException.class, () -> service.skipTask(id, actor));
        assertThrows(ResponseStatusException.class, () -> service.claimTask(id, actor));
    }
}
