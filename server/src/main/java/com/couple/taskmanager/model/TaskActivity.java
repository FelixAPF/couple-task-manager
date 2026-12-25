package com.couple.taskmanager.model;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import java.time.*;
import java.time.temporal.TemporalAdjusters;
import java.util.Date;

/** A pause includes its first day and excludes the day work resumes. Null columns mean always on. */
@Embeddable
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class TaskActivity {
    public enum Mode { ENABLED, DISABLED, PERIOD, ANNUAL }

    public static final ZoneId ZONE = ZoneId.of("America/Montreal");

    @Enumerated(EnumType.STRING)
    @Column(name = "activity_mode", length = 16)
    private Mode mode;
    // Bind calendar days directly, without java.sql.Date time zone conversion.
    @JdbcTypeCode(SqlTypes.LOCAL_DATE)
    private LocalDate pauseStart;
    @JdbcTypeCode(SqlTypes.LOCAL_DATE)
    private LocalDate resumeOn;
    @JdbcTypeCode(SqlTypes.LOCAL_DATE)
    private LocalDate activityConfiguredOn;
    private Instant activityChangedAt;

    public static LocalDate today() {
        return LocalDate.now(ZONE);
    }

    public static TaskActivity schedule(Mode mode, LocalDate start, LocalDate resume, Instant now) {
        if (mode == null) throw new IllegalArgumentException("Missing activity mode");
        TaskActivity rule = new TaskActivity();
        rule.mode = mode;
        rule.activityConfiguredOn = now.atZone(ZONE).toLocalDate();
        rule.activityChangedAt = now;
        if (mode == Mode.ENABLED || mode == Mode.DISABLED) return rule;
        if (start == null || resume == null) throw new IllegalArgumentException("Both dates are required");
        if (mode == Mode.PERIOD && (!start.isBefore(resume) || !resume.isAfter(rule.activityConfiguredOn))) {
            throw new IllegalArgumentException("Choose a future resume date after the start");
        }
        if (mode == Mode.ANNUAL) {
            MonthDay from = MonthDay.from(start), until = MonthDay.from(resume);
            if (from.equals(until) || from.equals(MonthDay.of(2, 29)) || until.equals(MonthDay.of(2, 29))) {
                throw new IllegalArgumentException("Annual boundaries must be distinct and valid every year");
            }
        }
        rule.pauseStart = start;
        rule.resumeOn = resume;
        return rule;
    }

    public static boolean active(Task task, LocalDate day) {
        TaskActivity rule = task.getActivity();
        if (rule == null || rule.mode == null) return true;
        return switch (rule.mode) {
            case ENABLED -> true;
            case DISABLED -> false;
            case PERIOD -> day.isBefore(rule.pauseStart) || !day.isBefore(rule.resumeOn);
            case ANNUAL -> {
                MonthDay from = MonthDay.from(rule.pauseStart), until = MonthDay.from(rule.resumeOn);
                MonthDay date = MonthDay.from(day);
                yield from.isBefore(until)
                        ? date.isBefore(from) || !date.isBefore(until)
                        : date.isBefore(from) && !date.isBefore(until);
            }
        };
    }

    // Deriving the last reopening boundary also handles a server that was offline on that date.
    @JdbcTypeCode(SqlTypes.LOCAL_DATE)
    private LocalDate lastResume(LocalDate day) {
        if (mode == Mode.PERIOD && !day.isBefore(resumeOn)) return resumeOn;
        if (mode != Mode.ANNUAL) return null;
        LocalDate last = MonthDay.from(resumeOn).atYear(day.getYear());
        if (last.isAfter(day)) last = last.minusYears(1);
        return last.isAfter(activityConfiguredOn) ? last : null;
    }

    public static Date effectiveDue(Task task, LocalDate day) {
        TaskActivity rule = task.getActivity();
        LocalDate last = rule == null ? null : rule.lastResume(day);
        return last == null ? task.getDueDate() : resumeDue(task, last);
    }

    private static Date resumeDue(Task task, LocalDate day) {
        Date due = task.getDueDate();
        if (due != null && !due.toInstant().atZone(ZONE).toLocalDate().isBefore(day)) return due;
        if (task.isFixedDay() && task.getReferenceDate() != null) {
            DayOfWeek weekday = task.getReferenceDate().toInstant().atZone(ZONE).getDayOfWeek();
            day = day.with(TemporalAdjusters.nextOrSame(weekday));
        }
        return Date.from(day.atStartOfDay(ZONE).toInstant());
    }

    public void applyTo(Task task) {
        LocalDate day = activityConfiguredOn;
        boolean wasPaused = !active(task, day);
        // Preserve the old rule's reopening boundary before changing it.
        task.setDueDate(effectiveDue(task, day));
        task.setActivity(this);
        if (wasPaused && active(task, day)) task.setDueDate(resumeDue(task, day));
        task.setNotified(false);
    }
}
