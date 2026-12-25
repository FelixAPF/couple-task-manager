package com.couple.taskmanager.service;

import com.couple.taskmanager.model.Task;
import com.couple.taskmanager.model.TaskActivity;
import java.time.LocalDate;
import java.util.Date;
import org.junit.jupiter.api.Test;

import static com.couple.taskmanager.model.TaskActivity.*;
import static com.couple.taskmanager.model.TaskActivity.Mode.*;
import static org.junit.jupiter.api.Assertions.*;

class TaskActivityTest {
    private final Task task = new Task();
    private final LocalDate november = LocalDate.of(2026, 11, 1);
    private final LocalDate may = LocalDate.of(2027, 5, 1);

    private Date date(LocalDate day) {
        return Date.from(day.atStartOfDay(ZONE).toInstant());
    }

    @Test
    void existingRowsStayActiveAndWinterRepeatsWithoutCatchUp() {
        task.setDueDate(date(november.minusDays(10)));
        assertTrue(active(task, november));
        assertEquals(task.getDueDate(), effectiveDue(task, november));
        schedule(ANNUAL, november, may, date(november.minusDays(1)).toInstant()).applyTo(task);
        assertTrue(active(task, november.minusDays(1)));
        assertFalse(active(task, november));
        assertFalse(active(task, may.minusDays(1)));
        assertTrue(active(task, may));
        assertEquals(date(may), effectiveDue(task, may.plusDays(2)));
        assertFalse(active(task, november.plusYears(1)));
        assertEquals(date(may.plusYears(1)), effectiveDue(task, may.plusYears(1)));
    }

    @Test
    void oneOffPauseRespectsFixedWeekdayAndLaterDueDates() {
        task.setFixedDay(true);
        task.setReferenceDate(date(may.plusDays(3)));
        task.setDueDate(date(november));
        schedule(PERIOD, november, may, date(november).toInstant()).applyTo(task);
        assertEquals(date(may.plusDays(3)), effectiveDue(task, may));
        assertTrue(active(task, november.plusYears(1)));
        var dto = new com.couple.taskmanager.model.dto.TaskDto(task, may);
        assertEquals(ENABLED, dto.getActivityMode());
        assertEquals(date(may.plusDays(3)), dto.getDueDate());
        task.setDueDate(date(may.plusDays(17)));
        assertEquals(task.getDueDate(), effectiveDue(task, may));
    }

    @Test
    void summerPauseDoesNotRetroactivelyChangeAnOverdueTask() {
        task.setDueDate(date(may.minusYears(2)));
        schedule(ANNUAL, may, november, date(may.minusDays(1)).toInstant()).applyTo(task);
        assertEquals(task.getDueDate(), effectiveDue(task, may.minusDays(1)));
        assertFalse(active(task, may));
        assertTrue(active(task, november.plusYears(1)));
        assertEquals(date(november.plusYears(1)), effectiveDue(task, november.plusYears(1)));
    }

    @Test
    void rejectInvalidWindows() {
        var now = date(november).toInstant();
        assertThrows(IllegalArgumentException.class, () -> schedule(PERIOD, may, november, now));
        assertThrows(IllegalArgumentException.class, () -> schedule(ANNUAL, may, may.plusYears(1), now));
        assertThrows(IllegalArgumentException.class, () -> schedule(ANNUAL, LocalDate.of(2028, 2, 29), may, now));
        assertThrows(IllegalArgumentException.class, () -> schedule(PERIOD, null, may, now));
    }
}
