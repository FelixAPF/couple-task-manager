package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.dto.RegisterRequestDto;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.crypto.password.PasswordEncoder;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class CTMUserRegistrationTest {
    @Mock
    private CTMUserRepository users;

    @Mock
    private HouseholdRepository households;

    @Mock
    private PasswordEncoder passwordEncoder;

    @InjectMocks
    private CTMUserService service;

    private RegisterRequestDto request;

    @BeforeEach
    void setUp() {
        request = new RegisterRequestDto();
        request.setEmail("person@example.com");
        request.setName("Person");
        request.setPassword("a sample test password");
    }

    @Test
    void invalidInvitationIsRejectedBeforeCheckingEmail() {
        request.setHouseholdToken("invalid");

        assertThrows(AccessDeniedException.class, () -> service.register(request));
        verifyNoInteractions(users, passwordEncoder);
        verify(households, never()).save(any());
    }

    @Test
    void publicRegistrationCreatesAnIndependentHouseholdWithoutACode() {
        request.setCreateNewHousehold(true);
        request.setNewHouseholdName("Household");

        service.register(request);

        verify(households, never()).findByToken(any());
        var created = org.mockito.ArgumentCaptor.forClass(Household.class);
        verify(households).save(created.capture());
        assertEquals("Household", created.getValue().getName());
        assertNotNull(created.getValue().getHouseholdJoinKey());
        verify(users).save(argThat(user -> user.getHousehold() == created.getValue()));
    }

    @Test
    void joiningWithoutACodeIsRejected() {
        assertThrows(AccessDeniedException.class, () -> service.register(request));
        verifyNoInteractions(users, households, passwordEncoder);
    }

    @Test
    void validInvitationJoinsOnlyItsExistingHousehold() {
        Household household = new Household();
        household.setId(1L);
        request.setHouseholdToken("valid");
        when(households.findByToken("valid")).thenReturn(Optional.of(household));

        service.register(request);

        verify(households, never()).save(any());
        verify(users).save(argThat(user -> user.getHousehold() == household));
    }

    @Test
    void authorizedDuplicateLeavesExistingAccountIntact() {
        Household household = new Household();
        household.setId(1L);
        request.setHouseholdToken("valid");
        when(households.findByToken("valid")).thenReturn(Optional.of(household));
        when(users.existsByEmail(request.getEmail())).thenReturn(true);

        service.register(request);

        verify(users, never()).save(any());
        verify(households, never()).save(any());
    }

    @Test
    void weakPasswordsAndBcryptTruncationAreRejected() {
        request.setHouseholdToken("valid");
        when(households.findByToken("valid")).thenReturn(Optional.of(new Household()));
        for (String password : new String[]{"short", " ".repeat(20), "é".repeat(37)}) {
            request.setPassword(password);
            assertThrows(IllegalArgumentException.class, () -> service.register(request));
        }
        verifyNoInteractions(users, passwordEncoder);
    }

    @Test
    void userSerializationOmitsPassword() {
        CTMUser user = new CTMUser();
        user.setEmail("person@example.com");
        user.setPassword("password-hash");

        var json = new ObjectMapper().valueToTree(user);

        assertFalse(json.has("password"));
        assertEquals("person@example.com", json.get("email").asText());
    }
}
