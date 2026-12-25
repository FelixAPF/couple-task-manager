package com.couple.taskmanager.controller;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Task;
import com.couple.taskmanager.model.dto.*;
import com.couple.taskmanager.service.TaskService;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.util.Date;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/tasks")
public class TaskController extends GenericController<Task, TaskDto, TaskService> {

    @GetMapping(params = "includePaused=true")
    public List<TaskDto> listIncludingPaused(@AuthenticationPrincipal CTMUser user) {
        return service.library(user);
    }

    // Keep the original route for clients running 3.67.
    @GetMapping("/library")
    public List<TaskDto> library(@AuthenticationPrincipal CTMUser user) {
        return service.library(user);
    }

    @PutMapping("/activity")
    public List<TaskDto> setActivity(@RequestBody TaskActivityRequest request, @AuthenticationPrincipal CTMUser user) {
        return service.setActivity(request, user);
    }

    @GetMapping("/keep-alive")
    public String keepAlive() {
        return "alive";
    }

    @PostMapping("/create")
    public TaskDto createTask(@RequestBody CreateTaskV1 rqst, @AuthenticationPrincipal UserDetails userDetails) {
        return this.service.createRqst(rqst, (CTMUser) userDetails);
    }

    @GetMapping("/{taskId}/history")
    public List<TaskHistoryDto> retrieveTaskHistory(@PathVariable Long taskId, @AuthenticationPrincipal UserDetails userDetails){
        return service.getTaskHistory(taskId, (CTMUser) userDetails);
    }

    @GetMapping("/history/today")
    public List<TaskHistoryDto> getTodayHistory(@AuthenticationPrincipal UserDetails userDetails) {
        return service.getTodayHistory((CTMUser) userDetails);
    }

    @GetMapping("/dashboard")
    public List<TaskDto> getDashboardTasks(
            @RequestParam(value = "horizon", defaultValue = "MONTH") String horizon,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.getDashboardTasks(horizon, (CTMUser) userDetails);
    }

    @PostMapping("/history/{historyId}/thank")
    public void sendThankYou(@PathVariable Long historyId, @AuthenticationPrincipal UserDetails userDetails) {
        service.sendThankYou(historyId, (CTMUser) userDetails);
    }

    @PostMapping("/{taskId}/claim")
    public TaskDto claimTask(
            @PathVariable Long taskId,
            @RequestParam(value = "targetUserId", required = false) Long targetUserId,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.claimTask(taskId, (CTMUser) userDetails, targetUserId);
    }

    @PostMapping("/{taskId}/unclaim")
    public TaskDto unclaimTask(@PathVariable Long taskId, @AuthenticationPrincipal UserDetails userDetails) {
        return service.unclaimTask(taskId, (CTMUser) userDetails);
    }

    @GetMapping("/history/unseen-thanks")
    public List<TaskHistoryDto> getUnseenThanks(@AuthenticationPrincipal UserDetails userDetails) {
        return service.getUnseenThanks((CTMUser) userDetails);
    }

    @PostMapping("/history/mark-thanks-seen")
    public void markThanksAsSeen(@AuthenticationPrincipal UserDetails userDetails) {
        service.markThanksAsSeen((CTMUser) userDetails);
    }

    @PostMapping("/{taskId}/complete")
    public TaskDto completeTask(
            @PathVariable Long taskId,
            @RequestParam(value = "targetUserId", required = false) Long targetUserId,
            @RequestParam(value = "operationKey", required = false) String operationKey,
            @RequestParam(value = "expectedDueDate", required = false) Long expectedDueDate,
            @RequestParam(value = "queuedAt", required = false) Long queuedAt,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.completeTask(taskId, (CTMUser) userDetails, targetUserId, operationKey, expectedDueDate, queuedAt);
    }

    @PostMapping("/{taskId}/skip")
    public TaskDto skipTask(
            @PathVariable Long taskId,
            @RequestParam(value = "operationKey", required = false) String operationKey,
            @RequestParam(value = "expectedDueDate", required = false) Long expectedDueDate,
            @RequestParam(value = "queuedAt", required = false) Long queuedAt,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.skipTask(taskId, (CTMUser) userDetails, operationKey, expectedDueDate, queuedAt);
    }

    @PutMapping("/{taskId}/reschedule")
    public TaskDto rescheduleTask(@PathVariable Long taskId, @RequestBody Map<String, Date> payload, @AuthenticationPrincipal UserDetails userDetails) {
        return service.rescheduleTask(taskId, payload.get("newDueDate"), (CTMUser) userDetails);
    }
}