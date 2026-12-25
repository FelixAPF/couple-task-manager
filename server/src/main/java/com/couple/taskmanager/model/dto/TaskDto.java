package com.couple.taskmanager.model.dto;

import com.couple.taskmanager.enums.Frequency;
import com.couple.taskmanager.enums.Room;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Task;
import com.couple.taskmanager.model.TaskActivity;
import java.time.LocalDate;
import com.fasterxml.jackson.annotation.JsonInclude;
import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.springframework.security.core.GrantedAuthority;

import java.util.Date;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class TaskDto {
    private Long id;
    private String title;
    private String description;
    private Frequency frequency;
    private Room room;

    // --- NEW FIELDS ---
    private TaskActivity.Mode activityMode;
    private LocalDate pauseStart;
    private LocalDate resumeOn;
    private boolean active;
    private Date startDate;
    private Date dueDate;
    private HouseholdMemberDto assignee;
    private HouseholdMemberDto claimedBy;
    private Boolean isFixedDay;
    private Date referenceDate;

    private Boolean doNotify;
    private ProcedureDto procedure;
    private Long procedureId;
    private Long rewardKeyId;
    private int rewardKeyQuantity;

    @JsonInclude(JsonInclude.Include.NON_NULL)
    private String offlineSyncStatus;

    public TaskDto(Task task) {
        this(task, TaskActivity.today());
    }

    public TaskDto(Task task, LocalDate day) {
        TaskActivity rule = task.getActivity();
        // Keep the previous resume boundary internally, but present an expired one-off as active.
        if (rule != null && rule.getMode() == TaskActivity.Mode.PERIOD && !day.isBefore(rule.getResumeOn())) {
            rule = null;
        }
        this.activityMode = rule == null || rule.getMode() == null ? TaskActivity.Mode.ENABLED : rule.getMode();
        this.active = TaskActivity.active(task, day);
        this.pauseStart = rule == null ? null : rule.getPauseStart();
        this.resumeOn = rule == null ? null : rule.getResumeOn();
        this.id = task.getId();
        this.title = task.getTitle();
        this.description = task.getDescription();
        this.frequency = task.getFrequency();
        this.room = task.getRoom();
        this.startDate = task.getStartDate();
        this.dueDate = TaskActivity.effectiveDue(task, day);
        this.doNotify = task.isDoNotify();
        this.rewardKeyId =  (task.getRewardKey() != null) ? task.getRewardKey().getId() : null;
        this.rewardKeyQuantity = (task.getRewardKeyQuantity() != null) ? task.getRewardKeyQuantity() : 0;
        if(task.getProcedure() != null){
            this.procedure = new ProcedureDto(task.getProcedure());
        }
        this.isFixedDay = task.isFixedDay();
        this.referenceDate = task.getReferenceDate();

        CTMUser user = task.getAssignee();
        if (user != null) {
            this.assignee = new HouseholdMemberDto(
                    user.getId(),
                    user.getName(),
                    user.getEmail(),
                    user.getImageUrl(),
                    user.getBirthDay(),
                    user.getAuthorities().stream().map(GrantedAuthority::getAuthority).toList(),
                    user.getRewardColor(),
                    user.getRewardPoints()
            );
        }
        CTMUser claimer = task.getClaimedBy();
        if (claimer != null) {
            this.claimedBy = new HouseholdMemberDto(
                    claimer.getId(), claimer.getName(), claimer.getEmail(), claimer.getImageUrl(), claimer.getBirthDay(),
                    claimer.getAuthorities().stream().map(GrantedAuthority::getAuthority).toList(),
                    claimer.getRewardColor(), claimer.getRewardPoints()
            );
        }
    }
}