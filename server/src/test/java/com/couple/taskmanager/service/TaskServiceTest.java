package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.Frequency;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.blindbox.BlindBoxKey;
import com.couple.taskmanager.model.dto.TaskDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.TaskCompletionReceiptRepository;
import com.couple.taskmanager.repository.TaskHistoryRepository;
import com.couple.taskmanager.repository.TaskRepository;
import com.couple.taskmanager.repository.blindbox.BlindBoxKeyRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.util.Date;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class TaskServiceTest {

    @Mock private TaskRepository taskRepository;
    @Mock private TaskHistoryRepository taskHistoryRepository;
    @Mock private BlindBoxService blindBoxService;
    @Mock private FirebaseMessagingService pushNotificationService;
    @Mock private HouseholdRepository householdRepository;
    @Mock private CTMUserRepository ctmUserRepository;
    @Mock private BlindBoxKeyRepository keyRepository;
    @Mock private TaskCompletionReceiptRepository taskCompletionReceiptRepository;

    @InjectMocks
    private TaskService taskService;

    private Household household;
    private CTMUser actor;
    private CTMUser partner;
    private Task task;

    @BeforeEach
    void setup() {
        household = new Household();
        household.setId(1L);

        actor = new CTMUser();
        actor.setId(10L);
        actor.setName("Felix");
        actor.setHousehold(household);

        partner = new CTMUser();
        partner.setId(20L);
        partner.setName("Alex");
        partner.setHousehold(household);

        household.setUsers(List.of(actor, partner));

        task = new Task();
        task.setId(100L);
        task.setTitle("Passer l'aspirateur");
        task.setHousehold(household);
        task.setFrequency(Frequency.WEEKLY);
        task.setDueDate(new Date());
    }

    @Test
    void pausedTasksDoNotSendRemindersOrAwardKeys() {
        TaskActivity.schedule(TaskActivity.Mode.DISABLED, null, null, java.time.Instant.now()).applyTo(task);
        when(taskRepository.findAllTaskDue(any())).thenReturn(List.of(task));
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        taskService.notifyScheduledTaskDue();
        assertThrows(org.springframework.web.server.ResponseStatusException.class,
                () -> taskService.completeTask(100L, actor));
        verifyNoInteractions(pushNotificationService, blindBoxService, taskHistoryRepository);
    }

    @Test
    void completesTaskOnBehalfOfHouseholdMemberAsIfTheyDidIt() {
        BlindBoxKey key = new BlindBoxKey();
        key.setId(5L);

        when(taskRepository.findByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(ctmUserRepository.findByIdAndHouseholdId(20L, 1L)).thenReturn(Optional.of(partner));
        when(keyRepository.findAllActivatedTrue()).thenReturn(List.of(key));
        when(taskRepository.save(any(Task.class))).thenAnswer(inv -> inv.getArgument(0));

        taskService.completeTask(100L, actor, 20L);

        ArgumentCaptor<TaskHistory> historyCaptor = ArgumentCaptor.forClass(TaskHistory.class);
        verify(taskHistoryRepository).save(historyCaptor.capture());
        assertEquals(20L, historyCaptor.getValue().getCompletedBy().getId());
        verify(blindBoxService).grantKeyToUser(20L, 5L, 1);
        verify(blindBoxService, never()).grantKeyToUser(eq(10L), any(), anyInt());
    }

    @Test
    void claimsTaskForOneTimeOnBehalfOfHouseholdMemberEvenIfAssigned() {
        task.setAssignee(actor);
        when(taskRepository.findByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(ctmUserRepository.findByIdAndHouseholdId(20L, 1L)).thenReturn(Optional.of(partner));
        when(taskRepository.save(any(Task.class))).thenAnswer(inv -> inv.getArgument(0));
        when(householdRepository.findById(1L)).thenReturn(Optional.of(household));

        TaskDto dto = taskService.claimTask(100L, actor, 20L);

        assertNotNull(dto.getClaimedBy());
        assertEquals(20L, dto.getClaimedBy().getId());
        assertEquals(10L, task.getAssignee().getId());
        verify(pushNotificationService).sendNotificationToUser(eq(partner), anyString(), contains("Alex"));
    }

    @Test
    void rejectsTargetMemberFromAnotherHousehold() {
        when(taskRepository.findByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(ctmUserRepository.findByIdAndHouseholdId(999L, 1L)).thenReturn(Optional.empty());

        assertThrows(AccessDeniedException.class, () -> taskService.completeTask(100L, actor, 999L));
        assertThrows(AccessDeniedException.class, () -> taskService.claimTask(100L, actor, 999L));
    }

    @Test
    void offlineCompleteAppliesAndSavesReceiptWhenExpectedDueDateMatches() {
        BlindBoxKey key = new BlindBoxKey();
        key.setId(5L);
        long dueMillis = 1_700_000_000_000L;
        task.setDueDate(new Date(dueMillis));

        when(taskCompletionReceiptRepository.findById("1:10:complete:op-apply")).thenReturn(Optional.empty());
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(taskHistoryRepository.existsByTaskIdAndCompletedDateAfter(eq(100L), any(Date.class))).thenReturn(false);
        when(keyRepository.findAllActivatedTrue()).thenReturn(List.of(key));
        when(taskRepository.save(any(Task.class))).thenAnswer(inv -> inv.getArgument(0));

        TaskDto dto = taskService.completeTask(100L, actor, null, "op-apply", dueMillis + 15_000L, dueMillis - 5_000L);

        assertEquals("APPLIED", dto.getOfflineSyncStatus());
        verify(taskHistoryRepository).save(any(TaskHistory.class));
        verify(blindBoxService).grantKeyToUser(10L, 5L, 1);

        ArgumentCaptor<TaskCompletionReceipt> receiptCaptor = ArgumentCaptor.forClass(TaskCompletionReceipt.class);
        verify(taskCompletionReceiptRepository).save(receiptCaptor.capture());
        assertEquals("1:10:complete:op-apply", receiptCaptor.getValue().getId());
        assertEquals(100L, receiptCaptor.getValue().getTaskId());
        assertEquals("APPLIED", receiptCaptor.getValue().getStatus());
        assertNotNull(receiptCaptor.getValue().getCreatedAt());
    }

    @Test
    void offlineCompleteSkipsWhenPartnerAlreadyMovedDueDate() {
        long expectedDueMillis = 1_700_000_000_000L;
        Date partnerUpdatedDueDate = new Date(expectedDueMillis + 7L * 24 * 60 * 60 * 1000);
        task.setDueDate(partnerUpdatedDueDate);
        task.setClaimedBy(partner);

        when(taskCompletionReceiptRepository.findById("1:10:complete:op-conflict-due")).thenReturn(Optional.empty());
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));

        TaskDto dto = taskService.completeTask(
                100L, actor, null, "op-conflict-due", expectedDueMillis, expectedDueMillis - 1_000L);

        assertEquals("SKIPPED_ALREADY_COMPLETED", dto.getOfflineSyncStatus());
        assertEquals(partnerUpdatedDueDate, task.getDueDate());
        assertEquals(partner, task.getClaimedBy());
        verify(taskHistoryRepository, never()).save(any());
        verify(blindBoxService, never()).grantKeyToUser(any(), any(), anyInt());
        verify(taskRepository, never()).save(any());

        ArgumentCaptor<TaskCompletionReceipt> receiptCaptor = ArgumentCaptor.forClass(TaskCompletionReceipt.class);
        verify(taskCompletionReceiptRepository).save(receiptCaptor.capture());
        assertEquals("SKIPPED_ALREADY_COMPLETED", receiptCaptor.getValue().getStatus());
    }

    @Test
    void offlineCompleteSkipsWhenTaskHistoryExistsAfterQueuedAt() {
        long dueMillis = 1_700_000_000_000L;
        long queuedAt = dueMillis - 10_000L;
        task.setDueDate(new Date(dueMillis));

        when(taskCompletionReceiptRepository.findById("1:10:complete:op-conflict-hist")).thenReturn(Optional.empty());
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(taskHistoryRepository.existsByTaskIdAndCompletedDateAfter(100L, new Date(queuedAt))).thenReturn(true);

        TaskDto dto = taskService.completeTask(100L, actor, null, "op-conflict-hist", dueMillis, queuedAt);

        assertEquals("SKIPPED_ALREADY_COMPLETED", dto.getOfflineSyncStatus());
        verify(taskHistoryRepository, never()).save(any());
        verify(blindBoxService, never()).grantKeyToUser(any(), any(), anyInt());
        verify(taskRepository, never()).save(any());

        ArgumentCaptor<TaskCompletionReceipt> receiptCaptor = ArgumentCaptor.forClass(TaskCompletionReceipt.class);
        verify(taskCompletionReceiptRepository).save(receiptCaptor.capture());
        assertEquals("SKIPPED_ALREADY_COMPLETED", receiptCaptor.getValue().getStatus());
    }

    @Test
    void duplicateOperationKeyReplayIsIdempotent() {
        BlindBoxKey key = new BlindBoxKey();
        key.setId(5L);
        long dueMillis = 1_700_000_000_000L;
        long queuedAt = dueMillis - 1_000L;
        task.setDueDate(new Date(dueMillis));

        Map<String, TaskCompletionReceipt> receiptStore = new HashMap<>();
        when(taskCompletionReceiptRepository.findById("1:10:complete:op-replay"))
                .thenAnswer(inv -> Optional.ofNullable(receiptStore.get(inv.getArgument(0))));
        when(taskCompletionReceiptRepository.save(any(TaskCompletionReceipt.class)))
                .thenAnswer(inv -> {
                    TaskCompletionReceipt r = inv.getArgument(0);
                    receiptStore.put(r.getId(), r);
                    return r;
                });
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(taskRepository.findByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(taskHistoryRepository.existsByTaskIdAndCompletedDateAfter(100L, new Date(queuedAt))).thenReturn(false);
        when(keyRepository.findAllActivatedTrue()).thenReturn(List.of(key));
        when(taskRepository.save(any(Task.class))).thenAnswer(inv -> inv.getArgument(0));

        TaskDto first = taskService.completeTask(100L, actor, null, "op-replay", dueMillis, queuedAt);
        TaskDto second = taskService.completeTask(100L, actor, null, "op-replay", dueMillis, queuedAt);

        assertEquals("APPLIED", first.getOfflineSyncStatus());
        assertEquals("APPLIED", second.getOfflineSyncStatus());
        verify(taskHistoryRepository, times(1)).save(any(TaskHistory.class));
        verify(blindBoxService, times(1)).grantKeyToUser(10L, 5L, 1);
        verify(taskRepository, times(1)).save(any(Task.class));
    }

    @Test
    void offlineSkipSkipsCleanlyWhenDueDateAlreadyChanged() {
        long expectedDueMillis = 1_700_000_000_000L;
        Date partnerUpdatedDueDate = new Date(expectedDueMillis + 7L * 24 * 60 * 60 * 1000);
        task.setDueDate(partnerUpdatedDueDate);
        task.setClaimedBy(partner);

        when(taskCompletionReceiptRepository.findById("1:10:skip:op-skip-conflict")).thenReturn(Optional.empty());
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));

        TaskDto dto = taskService.skipTask(100L, actor, "op-skip-conflict", expectedDueMillis, expectedDueMillis - 1_000L);

        assertEquals("SKIPPED_ALREADY_COMPLETED", dto.getOfflineSyncStatus());
        assertEquals(partnerUpdatedDueDate, task.getDueDate());
        assertEquals(partner, task.getClaimedBy());
        verify(taskRepository, never()).save(any());

        ArgumentCaptor<TaskCompletionReceipt> receiptCaptor = ArgumentCaptor.forClass(TaskCompletionReceipt.class);
        verify(taskCompletionReceiptRepository).save(receiptCaptor.capture());
        assertEquals("1:10:skip:op-skip-conflict", receiptCaptor.getValue().getId());
        assertEquals("SKIPPED_ALREADY_COMPLETED", receiptCaptor.getValue().getStatus());
    }

    @Test
    void offlineSkipAppliesWhenExpectedDueDateMatches() {
        long dueMillis = 1_700_000_000_000L;
        long queuedAt = dueMillis - 1_000L;
        task.setDueDate(new Date(dueMillis));
        task.setClaimedBy(actor);

        when(taskCompletionReceiptRepository.findById("1:10:skip:op-skip-apply")).thenReturn(Optional.empty());
        when(taskRepository.lockByIdAndHouseholdId(100L, 1L)).thenReturn(Optional.of(task));
        when(taskHistoryRepository.existsByTaskIdAndCompletedDateAfter(100L, new Date(queuedAt))).thenReturn(false);
        when(taskRepository.save(any(Task.class))).thenAnswer(inv -> inv.getArgument(0));

        TaskDto dto = taskService.skipTask(100L, actor, "op-skip-apply", dueMillis, queuedAt);

        assertEquals("APPLIED", dto.getOfflineSyncStatus());
        assertNull(task.getClaimedBy());
        verify(taskRepository).save(task);
        verify(taskCompletionReceiptRepository).save(any(TaskCompletionReceipt.class));
    }
}
