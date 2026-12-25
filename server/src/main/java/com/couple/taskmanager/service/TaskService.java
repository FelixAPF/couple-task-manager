package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.Frequency;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.*;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.ProcedureRepository;
import com.couple.taskmanager.repository.TaskCompletionReceiptRepository;
import com.couple.taskmanager.repository.TaskHistoryRepository;
import com.couple.taskmanager.repository.TaskRepository;
import com.couple.taskmanager.repository.blindbox.BlindBoxKeyRepository;
import com.couple.taskmanager.utils.StreamUtils;
import lombok.NonNull;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.*;
import java.time.temporal.ChronoUnit;
import java.time.temporal.TemporalAdjusters;
import java.util.*;

@Service
public class TaskService implements IGenericService<Task, TaskDto> {

    @Autowired
    private TaskRepository taskRepository;

    @Autowired
    private TaskHistoryRepository taskHistoryRepository;

    @Autowired
    private ProcedureRepository procedureRepository;

    @Autowired
    private BlindBoxService blindBoxService;

    @Autowired
    private FirebaseMessagingService pushNotificationService;

    @Autowired
    private HouseholdRepository householdRepository;

    @Autowired
    private CTMUserService userService;

    @Autowired
    private CTMUserRepository ctmUserRepository;

    @Autowired
    private BlindBoxKeyRepository keyRepository;

    @Autowired(required = false)
    private TaskCompletionReceiptRepository taskCompletionReceiptRepository;

    private static final String SYNC_STATUS_APPLIED = "APPLIED";
    private static final String SYNC_STATUS_SKIPPED = "SKIPPED_ALREADY_COMPLETED";
    private static final long DUE_DATE_DRIFT_TOLERANCE_MS = 60_000L;

    // --- IGenericService Implementation ---

    @Override
    public TaskDto get(Long id, Long householdId, CTMUser user) {
        Task task = taskRepository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(() -> new NoSuchElementException("No task with id " + id));
        return new TaskDto(task);
    }

    @Transactional
    public void sendThankYou(Long historyId, CTMUser currentUser) {
        TaskHistory history = taskHistoryRepository.findById(historyId)
                .orElseThrow(() -> new NoSuchElementException("History log not found"));

        if (!history.getTask().getHousehold().getId().equals(currentUser.getHousehold().getId())) {
            throw new AccessDeniedException("Unauthorized");
        }

        // Prevent thanking yourself
        if (history.getCompletedBy().getId().equals(currentUser.getId())) return;

        history.setThanked(true);
        history.setThankYouSeen(false);
        taskHistoryRepository.save(history);

        // Fire off the Push Notification!
        String title = "👋 " + currentUser.getName() + " vous remercie !";
        String body = "Merci beaucoup d'avoir fait : " + history.getTask().getTitle();
        pushNotificationService.sendNotificationToUser(history.getCompletedBy(), title, body);
        // Note: adjust the method name above if your PushNotificationService uses a slightly different signature!
    }

    public List<TaskHistoryDto> getUnseenThanks(CTMUser user) {
        return taskHistoryRepository.findByCompletedByIdAndIsThankedTrueAndThankYouSeenFalse(user.getId())
                .stream().map(TaskHistoryDto::new).toList();
    }

    @Transactional
    public void markThanksAsSeen(CTMUser user) {
        List<TaskHistory> unseen = taskHistoryRepository.findByCompletedByIdAndIsThankedTrueAndThankYouSeenFalse(user.getId());
        unseen.forEach(h -> h.setThankYouSeen(true));
        taskHistoryRepository.saveAll(unseen);
    }

    @Override
    public List<TaskDto> list(Long householdId, CTMUser user) {
        LocalDate day = TaskActivity.today();
        return taskRepository.findAllByHouseholdId(householdId).stream()
                .filter(task -> TaskActivity.active(task, day)).map(task -> new TaskDto(task, day)).toList();
    }

    @Transactional(readOnly = true)
    public List<TaskDto> library(CTMUser actor) {
        LocalDate day = TaskActivity.today();
        return taskRepository.findAllByHouseholdId(actor.getHousehold().getId()).stream()
                .map(task -> new TaskDto(task, day)).toList();
    }

    @Transactional
    public List<TaskDto> setActivity(TaskActivityRequest request, CTMUser actor) {
        if (request.taskIds() == null || request.taskIds().isEmpty()
                || request.taskIds().stream().anyMatch(id -> id == null || id <= 0)) {
            throw new IllegalArgumentException("Select at least one task");
        }
        Set<Long> ids = new HashSet<>(request.taskIds());
        List<Task> tasks = taskRepository.lockSelection(ids, actor.getHousehold().getId());
        if (tasks.size() != ids.size()) throw new NoSuchElementException("Task not found");
        Instant now = Instant.now();
        for (Task task : tasks) {
            TaskActivity.schedule(request.activityMode(), request.pauseStart(), request.resumeOn(), now).applyTo(task);
        }
        LocalDate day = now.atZone(TaskActivity.ZONE).toLocalDate();
        return tasks.stream().map(task -> new TaskDto(task, day)).toList();
    }

    static void requireActive(Task task) {
        if (!TaskActivity.active(task, TaskActivity.today())) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Cette tâche est en pause.");
        }
    }

    @Override
    @Transactional
    public TaskDto update(Long id, Task task, CTMUser user) {
        Task existingTask = lockTaskForHousehold(id, user.getHousehold().getId());

        existingTask.setTitle(task.getTitle());
        existingTask.setDescription(task.getDescription());
        existingTask.setFrequency(task.getFrequency());
        existingTask.setRoom(task.getRoom());
        return new TaskDto(taskRepository.save(existingTask));
    }

    @Override
    @Transactional
    public void delete(Long id, Long householdId, CTMUser user) {
        Task taskToDelete = taskRepository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(() -> new NoSuchElementException("Task not found"));

        // Delete history logs before deleting task to prevent foreign key errors
        List<TaskHistory> history = taskHistoryRepository.findByTaskId(id);
        if (!history.isEmpty()) {
            taskHistoryRepository.deleteAll(history);
        }

        taskRepository.delete(taskToDelete);
    }

    @Override
    @Transactional
    public TaskDto create(Task task, CTMUser user) {
        // The edit dialog also posts to /create. Never merge a stale form over a pause,
        // a newer completion, reward configuration or a claim made by another member.
        if (task.getId() != null) {
            Task saved = lockTaskForHousehold(task.getId(), user.getHousehold().getId());
            saved.setTitle(task.getTitle());
            saved.setDescription(task.getDescription());
            saved.setFrequency(task.getFrequency());
            saved.setRoom(task.getRoom());
            saved.setReferenceDate(task.getReferenceDate());
            saved.setFixedDay(task.isFixedDay());
            saved.setDoNotify(task.isDoNotify());
            saved.setProcedure(task.getProcedure());
            saved.setAssignee(task.getAssignee());
            return new TaskDto(taskRepository.save(saved));
        }
        task.setActivity(null);
        task.setHousehold(user.getHousehold());
        if (task.getStartDate() == null) task.setStartDate(new Date());
        if (task.getDueDate() == null) task.setDueDate(new Date());
        return new TaskDto(taskRepository.save(task));
    }

    // --- Custom Logic ---

    @Transactional
    public TaskDto createRqst(CreateTaskV1 rqst, CTMUser user) {
        Task task = rqst.getTask();
        CTMUser assignee = rqst.getAssigneeUserId() != null ? userService.get(rqst.getAssigneeUserId(), user) : null;
        task.setAssignee(assignee);
        task.setProcedure(rqst.getProcedureId() == null || rqst.getProcedureId() == 0
                ? null : procedureRepository.findById(rqst.getProcedureId()).orElse(null));
        return create(task, user);
    }

    public List<TaskDto> getDashboardTasks(String horizon, CTMUser user) {
        Date maxDueDate = calculateMaxDueDateFromHorizon(horizon);

        // Calls an updated strict date-bounded query from the repository
        List<Task> tasks = taskRepository.findDashboardTasksWithHorizon(
                user.getHousehold().getId(), user.getId(), maxDueDate);

        LocalDate day = TaskActivity.today();
        return tasks.stream().filter(task -> TaskActivity.active(task, day))
                .map(task -> new TaskDto(task, day))
                .filter(dto -> dto.getDueDate() != null && !dto.getDueDate().after(maxDueDate)).toList();
    }

    public List<TaskHistoryDto> getTodayHistory(CTMUser user) {
        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, 0);
        cal.set(Calendar.MINUTE, 0);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);

        return taskHistoryRepository.findTodayByHousehold(user.getHousehold().getId(), cal.getTime())
                .stream().map(TaskHistoryDto::new).toList();
    }

    @Transactional
    public TaskDto completeTask(Long taskId, CTMUser user) {
        return completeTask(taskId, user, null);
    }

    @Transactional
    public TaskDto completeTask(Long taskId, CTMUser actor, Long targetUserId) {
        return completeTask(taskId, actor, targetUserId, null, null, null);
    }

    /**
     * Completes a task with optional offline idempotency and conflict protection so queued replays
     * do not double-grant rewards or overwrite a partner's newer completion.
     */
    @Transactional
    public TaskDto completeTask(
            Long taskId,
            CTMUser actor,
            Long targetUserId,
            String operationKey,
            Long expectedDueDate,
            Long queuedAt) {
        if (actor == null || actor.getHousehold() == null) {
            throw new AccessDeniedException("User does not belong to a household");
        }
        Long householdId = actor.getHousehold().getId();
        String receiptId = buildReceiptId(actor, "complete", operationKey);

        Optional<TaskCompletionReceipt> existingReceipt = findExistingReceipt(receiptId);
        if (existingReceipt.isPresent()) {
            return toSyncDto(loadTaskForReceiptReplay(taskId, householdId), existingReceipt.get().getStatus());
        }

        Task task = lockTaskForHousehold(taskId, householdId);
        requireActive(task);
        CTMUser effectiveUser = resolveHouseholdTargetMember(actor, targetUserId);

        if (isConflictingSyncState(task, taskId, expectedDueDate, queuedAt)) {
            saveReceiptIfNeeded(receiptId, taskId, SYNC_STATUS_SKIPPED);
            return toSyncDto(task, SYNC_STATUS_SKIPPED);
        }

        Date now = new Date();
        task.setNotified(false);
        task.setClaimedBy(null);

        taskHistoryRepository.save(new TaskHistory(task, effectiveUser, now));

        Date dueDate = task.isFixedDay()
                ? calculateNextDueDate(now, task.getReferenceDate(), task.getFrequency())
                : calculateNextDueDate(now, task.getFrequency());
        task.setDueDate(dueDate);

        StreamUtils.ofNullable(keyRepository.findAllActivatedTrue())
                .forEach(key -> blindBoxService.grantKeyToUser(effectiveUser.getId(), key.getId(), 1));

        Task savedTask = taskRepository.save(task);
        saveReceiptIfNeeded(receiptId, taskId, SYNC_STATUS_APPLIED);
        return toSyncDto(savedTask, receiptId != null ? SYNC_STATUS_APPLIED : null);
    }

    private Date calculateNextDueDate(Date completedDate, Date referenceDate, @NonNull Frequency frequency) {
        if (completedDate == null || referenceDate == null) {
            return null;
        }

        ZoneId zoneId = ZoneId.systemDefault();
        LocalDate completed = completedDate.toInstant().atZone(zoneId).toLocalDate();
        LocalDate reference = referenceDate.toInstant().atZone(zoneId).toLocalDate();

        DayOfWeek targetDayOfWeek = reference.getDayOfWeek();
        LocalDate targetDate = completed.plusDays(frequency.getDaysAmount());
        LocalDate nextDueDate = targetDate.with(TemporalAdjusters.previousOrSame(targetDayOfWeek));

        return Date.from(nextDueDate.atStartOfDay(zoneId).toInstant());
    }
    @Scheduled(cron = "0 0 7 * * *", zone = "America/Toronto")
    @Transactional
    public void notifyScheduledTaskDue(){
        ZoneId torontoZone = ZoneId.of("America/Toronto");
        ZonedDateTime nowInToronto = ZonedDateTime.now(torontoZone);

        Instant endOfToday = nowInToronto.toLocalDate()
                .atTime(LocalTime.MAX)
                .atZone(torontoZone)
                .toInstant();

        // Convert Instant to java.util.Date to match Task.dueDate's JPA mapping
        Date endOfTodayDate = Date.from(endOfToday);

        List<Task> allTaskDue = taskRepository.findAllTaskDue(endOfTodayDate);
        LocalDate day = nowInToronto.toLocalDate();
        allTaskDue.forEach((task) -> {
            if (!TaskActivity.active(task, day) || TaskActivity.effectiveDue(task, day).after(endOfTodayDate)) return;
            String title = "Tâche due aujourd'hui";
            String description = "N'oubliez pas de faire " + task.getTitle() + " aujourd'hui";
            boolean isAssigned = task.getAssignee() != null;
            List<CTMUser> assignedUsers = isAssigned ? Collections.singletonList(task.getAssignee()) : householdRepository.findUsersByHouseholdId(task.getHousehold().getId());
            Household byId = householdRepository.findById(task.getHousehold().getId()).orElse(null);
            if (byId == null) return;
            if(isAssigned){
                System.out.println("PUSHING TO single user" + task.getAssignee().getName());
                pushNotificationService.sendNotificationToUser(task.getAssignee(),title,description);
            } else {
                System.out.println("pushing to multiple users " + byId.getUsers().size());
                byId.getUsers().forEach((user -> pushNotificationService.sendNotificationToUser(user, title, description)));
            }
        });
    }

    @Transactional
    public TaskDto skipTask(Long taskId, CTMUser user) {
        return skipTask(taskId, user, null, null, null);
    }

    /**
     * Skips a task with optional offline idempotency and conflict protection.
     */
    @Transactional
    public TaskDto skipTask(
            Long taskId,
            CTMUser actor,
            String operationKey,
            Long expectedDueDate,
            Long queuedAt) {
        if (actor == null || actor.getHousehold() == null) {
            throw new AccessDeniedException("User does not belong to a household");
        }
        Long householdId = actor.getHousehold().getId();
        String receiptId = buildReceiptId(actor, "skip", operationKey);

        Optional<TaskCompletionReceipt> existingReceipt = findExistingReceipt(receiptId);
        if (existingReceipt.isPresent()) {
            return toSyncDto(loadTaskForReceiptReplay(taskId, householdId), existingReceipt.get().getStatus());
        }

        Task task = lockTaskForHousehold(taskId, householdId);
        requireActive(task);
        if (isConflictingSyncState(task, taskId, expectedDueDate, queuedAt)) {
            saveReceiptIfNeeded(receiptId, taskId, SYNC_STATUS_SKIPPED);
            return toSyncDto(task, SYNC_STATUS_SKIPPED);
        }

        // Changed task.getDueDate() to new Date() right here!
        task.setDueDate(calculateNextDueDate(new Date(), task.getFrequency()));
        task.setClaimedBy(null);
        Task savedTask = taskRepository.save(task);
        saveReceiptIfNeeded(receiptId, taskId, SYNC_STATUS_APPLIED);
        return toSyncDto(savedTask, receiptId != null ? SYNC_STATUS_APPLIED : null);
    }

    private String buildReceiptId(CTMUser actor, String action, String operationKey) {
        if (operationKey == null || operationKey.isBlank()) {
            return null;
        }
        return actor.getHousehold().getId() + ":" + actor.getId() + ":" + action + ":" + operationKey;
    }

    private Optional<TaskCompletionReceipt> findExistingReceipt(String receiptId) {
        if (receiptId == null || taskCompletionReceiptRepository == null) {
            return Optional.empty();
        }
        return taskCompletionReceiptRepository.findById(receiptId);
    }

    private Task lockTaskForHousehold(Long taskId, Long householdId) {
        Optional<Task> locked = taskRepository.lockByIdAndHouseholdId(taskId, householdId);
        if (locked != null && locked.isPresent()) {
            return locked.get();
        }
        return taskRepository.findByIdAndHouseholdId(taskId, householdId)
                .orElseThrow(() -> new NoSuchElementException("Task not found"));
    }

    private Task loadTaskForReceiptReplay(Long taskId, Long householdId) {
        Optional<Task> found = taskRepository.findByIdAndHouseholdId(taskId, householdId);
        if (found != null && found.isPresent()) {
            return found.get();
        }
        Optional<Task> locked = taskRepository.lockByIdAndHouseholdId(taskId, householdId);
        if (locked != null && locked.isPresent()) {
            return locked.get();
        }
        throw new NoSuchElementException("Task not found");
    }

    private boolean isConflictingSyncState(Task task, Long taskId, Long expectedDueDate, Long queuedAt) {
        LocalDate day = TaskActivity.today();
        if (expectedDueDate != null) {
            Date due = TaskActivity.effectiveDue(task, day);
            if (due == null || Math.abs(due.getTime() - expectedDueDate) > DUE_DATE_DRIFT_TOLERANCE_MS) {
                return true;
            }
        }
        if (queuedAt != null && task.getActivity() != null) {
            Instant queued = Instant.ofEpochMilli(queuedAt);
            if (queued.isBefore(task.getActivity().getActivityChangedAt())
                    || !TaskActivity.active(task, queued.atZone(TaskActivity.ZONE).toLocalDate())) return true;
        }
        if (queuedAt != null && taskHistoryRepository.existsByTaskIdAndCompletedDateAfter(taskId, new Date(queuedAt))) {
            return true;
        }
        return false;
    }

    private void saveReceiptIfNeeded(String receiptId, Long taskId, String status) {
        if (receiptId != null && taskCompletionReceiptRepository != null) {
            taskCompletionReceiptRepository.save(new TaskCompletionReceipt(receiptId, taskId, status, Instant.now()));
        }
    }

    private TaskDto toSyncDto(Task task, String offlineSyncStatus) {
        TaskDto dto = new TaskDto(task);
        dto.setOfflineSyncStatus(offlineSyncStatus);
        return dto;
    }

    @Transactional
    public TaskDto rescheduleTask(Long taskId, Date newDueDate, CTMUser user) {
        Task task = lockTaskForHousehold(taskId, user.getHousehold().getId());
        requireActive(task);

        task.setDueDate(newDueDate);
        return new TaskDto(taskRepository.save(task));
    }

    private Date calculateNextDueDate(Date baseDate, Frequency frequency) {
        long millisToAdd = (long) frequency.getDaysAmount() * 24 * 60 * 60 * 1000;
        return new Date(baseDate.getTime() + millisToAdd);
    }

    public List<TaskHistoryDto> getTaskHistory(Long taskId, CTMUser user) {
        // Verify the task belongs to the household for security
        Task task = taskRepository.findByIdAndHouseholdId(taskId, user.getHousehold().getId())
                .orElseThrow(() -> new NoSuchElementException("Task not found"));

        List<TaskHistory> historyList = taskHistoryRepository.findByTaskId(taskId);

        // Convert to DTOs and sort by newest first
        return historyList.stream()
                .map(TaskHistoryDto::new)
                .sorted((a, b) -> b.getCompletedDate().compareTo(a.getCompletedDate()))
                .toList();
    }
    @Transactional
    public TaskDto claimTask(Long taskId, CTMUser user) {
        return claimTask(taskId, user, null);
    }

    @Transactional
    public TaskDto claimTask(Long taskId, CTMUser actor, Long targetUserId) {
        Task task = lockTaskForHousehold(taskId, actor.getHousehold().getId());
        requireActive(task);

        CTMUser effectiveClaimant = resolveHouseholdTargetMember(actor, targetUserId);
        boolean assigningSomeoneElse = !effectiveClaimant.getId().equals(actor.getId());

        if (targetUserId == null && task.getAssignee() != null) {
            throw new IllegalArgumentException("Task is already permanently assigned");
        }

        if (task.getAssignee() != null && task.getAssignee().getId().equals(effectiveClaimant.getId())) {
            task.setClaimedBy(null);
        } else {
            task.setClaimedBy(effectiveClaimant);
        }
        Task savedTask = taskRepository.save(task);

        Household household = householdRepository.findById(actor.getHousehold().getId()).orElse(null);
        if (household != null && household.getUsers() != null) {
            String title = assigningSomeoneElse ? "Tâche assignée pour cette fois 🙋" : "Tâche prise en charge 🙋";
            String body = assigningSomeoneElse
                    ? actor.getName() + " a assigné à " + effectiveClaimant.getName() + " : " + task.getTitle()
                    : actor.getName() + " s'occupe de : " + task.getTitle();

            household.getUsers().stream()
                    .filter(member -> !member.getId().equals(actor.getId()))
                    .forEach(member -> pushNotificationService.sendNotificationToUser(member, title, body));
        }

        return new TaskDto(savedTask);
    }

    private CTMUser resolveHouseholdTargetMember(CTMUser actor, Long targetUserId) {
        if (actor == null || actor.getHousehold() == null) {
            throw new AccessDeniedException("User does not belong to a household");
        }
        if (targetUserId == null || targetUserId.equals(actor.getId())) {
            return actor;
        }
        return ctmUserRepository.findByIdAndHouseholdId(targetUserId, actor.getHousehold().getId())
                .orElseThrow(() -> new AccessDeniedException("Target user does not belong to the same household"));
    }

    @Transactional
    public TaskDto unclaimTask(Long taskId, CTMUser user) {
        Task task = lockTaskForHousehold(taskId, user.getHousehold().getId());
        requireActive(task);

        if (task.getClaimedBy() != null && task.getClaimedBy().getId().equals(user.getId())) {
            task.setClaimedBy(null);
        }
        return new TaskDto(taskRepository.save(task));
    }

    private Date calculateMaxDueDateFromHorizon(String horizon) {
        long now = System.currentTimeMillis();
        long dayMillis = 24L * 60 * 60 * 1000;

        switch (horizon.toUpperCase()) {
            case "WEEK":
                return new Date(now + 7 * dayMillis);
            case "BIWEEKLY":
                return new Date(now + 14 * dayMillis);
            case "MONTH":
                return new Date(now + 30 * dayMillis);
            case "QUARTER":
                return new Date(now + 90 * dayMillis);
            case "HALFYEAR":
                return new Date(now + 182 * dayMillis);
            case "YEAR":
            default:
                return new Date(now + 365 * dayMillis);
        }
    }
}