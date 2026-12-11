package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.TransferStatus;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.finance.CreatePendingTransferRequest;
import com.couple.taskmanager.model.dto.finance.PendingTransferDto;
import com.couple.taskmanager.model.finance.PendingTransfer;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.finance.PendingTransferRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PendingTransferServiceTest {

    @Mock
    private PendingTransferRepository repository;

    @Mock
    private CTMUserRepository userRepository;

    @Mock
    private HouseholdRepository householdRepository;

    @Mock
    private FirebaseMessagingService firebaseMessagingService;

    @InjectMocks
    private PendingTransferService service;

    private Household household;
    private CTMUser alice;
    private CTMUser bob;

    @BeforeEach
    void setup() {
        household = new Household();
        household.setId(1L);

        alice = new CTMUser();
        alice.setId(10L);
        alice.setName("Alice");
        alice.setHousehold(household);

        bob = new CTMUser();
        bob.setId(20L);
        bob.setName("Bob");
        bob.setHousehold(household);
    }

    @Test
    void createNotifiesOtherImplicatedMember() {
        when(householdRepository.findById(1L)).thenReturn(Optional.of(household));
        when(userRepository.findById(10L)).thenReturn(Optional.of(alice));
        when(userRepository.findById(20L)).thenReturn(Optional.of(bob));
        when(repository.save(any(PendingTransfer.class))).thenAnswer(inv -> {
            PendingTransfer t = inv.getArgument(0);
            t.setId(99L);
            return t;
        });

        CreatePendingTransferRequest req = new CreatePendingTransferRequest(10L, 20L, 50.0, "Billets");
        PendingTransferDto dto = service.create(req, alice);

        assertEquals(TransferStatus.PENDING, dto.getStatus());
        assertTrue(dto.isCanMarkPaid());
        assertFalse(dto.isCanValidate());
        verify(firebaseMessagingService, times(1)).sendNotificationWithNavigation(
                eq(bob), anyString(), anyString(), eq("FINANCE_TRANSFER"), eq(99L)
        );
        verify(firebaseMessagingService, never()).sendNotificationWithNavigation(
                eq(alice), anyString(), anyString(), anyString(), any()
        );
    }

    @Test
    void markAsPaidTransitionsToAwaitingValidationAndNotifiesOtherUser() {
        PendingTransfer transfer = new PendingTransfer();
        transfer.setId(5L);
        transfer.setHousehold(household);
        transfer.setFromUser(alice);
        transfer.setToUser(bob);
        transfer.setAmount(35.0);
        transfer.setDescription("Souper");
        transfer.setStatus(TransferStatus.PENDING);

        when(repository.findByIdAndHouseholdId(5L, 1L)).thenReturn(Optional.of(transfer));
        when(repository.save(any(PendingTransfer.class))).thenAnswer(inv -> inv.getArgument(0));

        PendingTransferDto dtoForBob = service.markAsPaid(5L, bob);

        assertEquals(TransferStatus.AWAITING_VALIDATION, dtoForBob.getStatus());
        assertEquals(20L, dtoForBob.getMarkedPaidById());
        assertFalse(dtoForBob.isCanValidate()); // Bob marked it paid, so Bob cannot self-validate

        PendingTransferDto dtoForAlice = new PendingTransferDto(transfer, alice);
        assertTrue(dtoForAlice.isCanValidate()); // Alice is the other implicated user

        verify(firebaseMessagingService).sendNotificationWithNavigation(
                eq(alice),
                eq("Validation de transfert requise"),
                contains("Bob"),
                eq("FINANCE_TRANSFER"),
                eq(5L)
        );
    }

    @Test
    void sameUserCannotSelfValidatePayment() {
        PendingTransfer transfer = new PendingTransfer();
        transfer.setId(5L);
        transfer.setHousehold(household);
        transfer.setFromUser(alice);
        transfer.setToUser(bob);
        transfer.setAmount(35.0);
        transfer.setStatus(TransferStatus.AWAITING_VALIDATION);
        transfer.setMarkedPaidBy(bob);

        when(repository.findByIdAndHouseholdId(5L, 1L)).thenReturn(Optional.of(transfer));

        assertThrows(AccessDeniedException.class, () -> service.validateTransfer(5L, bob));
    }

    @Test
    void otherImplicatedUserCanValidateAndNotifiesInitiator() {
        PendingTransfer transfer = new PendingTransfer();
        transfer.setId(5L);
        transfer.setHousehold(household);
        transfer.setFromUser(alice);
        transfer.setToUser(bob);
        transfer.setAmount(35.0);
        transfer.setStatus(TransferStatus.AWAITING_VALIDATION);
        transfer.setMarkedPaidBy(bob);

        when(repository.findByIdAndHouseholdId(5L, 1L)).thenReturn(Optional.of(transfer));
        when(repository.save(any(PendingTransfer.class))).thenAnswer(inv -> inv.getArgument(0));

        PendingTransferDto result = service.validateTransfer(5L, alice);

        assertEquals(TransferStatus.PAID, result.getStatus());
        assertEquals(10L, result.getValidatedById());
        assertFalse(result.isCanMarkPaid());
        assertFalse(result.isCanValidate());

        verify(firebaseMessagingService).sendNotificationWithNavigation(
                eq(bob),
                eq("Transfert validé"),
                contains("Alice"),
                eq("FINANCE_TRANSFER"),
                eq(5L)
        );
    }
}
