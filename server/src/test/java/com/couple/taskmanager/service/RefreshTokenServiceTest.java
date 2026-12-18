package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.TokenRefreshException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.RefreshToken;
import com.couple.taskmanager.model.dto.RefreshTokenRequest;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.RefreshTokenRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class RefreshTokenServiceTest {

    @Mock
    private RefreshTokenRepository refreshTokenRepository;

    @Mock
    private CTMUserRepository userRepository;

    @InjectMocks
    private RefreshTokenService service;

    private CTMUser user;

    @BeforeEach
    void setup() {
        ReflectionTestUtils.setField(service, "refreshTokenDurationMs", 600000L);
        user = new CTMUser();
        user.setId(1L);
        user.setEmail("felix@example.com");
    }

    @Test
    void createRefreshTokenPreservesExistingActiveDeviceTokens() {
        RefreshToken existingPhoneToken = new RefreshToken();
        existingPhoneToken.setId(10L);
        existingPhoneToken.setUser(user);
        existingPhoneToken.setToken("phone-token");
        existingPhoneToken.setCreatedAt(Instant.now().minusSeconds(3600));
        existingPhoneToken.setExpiryDate(Instant.now().plusSeconds(3600));

        when(userRepository.findByEmail("felix@example.com")).thenReturn(Optional.of(user));
        when(refreshTokenRepository.findAllByUserOrderByCreatedAtAscIdAsc(user))
                .thenReturn(List.of(existingPhoneToken));
        when(refreshTokenRepository.save(any(RefreshToken.class))).thenAnswer(inv -> inv.getArgument(0));

        RefreshToken webToken = service.createRefreshToken("felix@example.com");

        assertNotNull(webToken.getToken());
        assertNotEquals("phone-token", webToken.getToken());
        verify(refreshTokenRepository, never()).deleteAll(any());
        verify(refreshTokenRepository, times(1)).save(any(RefreshToken.class));
    }

    @Test
    void rotateRefreshTokenUpdatesOnlyThatDeviceToken() {
        RefreshToken token = new RefreshToken();
        token.setId(11L);
        token.setUser(user);
        token.setToken("old-token");
        token.setExpiryDate(Instant.now().plusSeconds(100));

        when(refreshTokenRepository.save(any(RefreshToken.class))).thenAnswer(inv -> inv.getArgument(0));

        when(refreshTokenRepository.findByToken("old-token")).thenReturn(Optional.of(token), Optional.empty());
        RefreshTokenRequest request = new RefreshTokenRequest();
        request.setRefreshToken("old-token");

        RefreshToken rotated = service.rotateRefreshToken(request);

        assertEquals(11L, rotated.getId());
        assertNotEquals("old-token", rotated.getToken());
        assertThrows(TokenRefreshException.class, () -> service.rotateRefreshToken(request));
        verify(refreshTokenRepository, never()).deleteByUser(any());
    }

    @Test
    void deleteByTokenAndUserOnlyRemovesSpecifiedDeviceToken() {
        service.deleteByTokenAndUser("web-token", user);
        verify(refreshTokenRepository, times(1)).deleteByTokenAndUserId("web-token", 1L);
        verify(refreshTokenRepository, never()).deleteByUser(any());
    }
}
