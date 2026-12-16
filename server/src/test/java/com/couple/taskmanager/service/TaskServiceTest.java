package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.Frequency;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.blindbox.BlindBoxKey;
import com.couple.taskmanager.model.dto.TaskDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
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
import java.util.List;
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
}
