package com.couple.taskmanager.service;

import com.couple.taskmanager.exception.TokenRefreshException;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.RefreshToken;
import com.couple.taskmanager.model.dto.RefreshTokenRequest;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.RefreshTokenRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

@Service
public class RefreshTokenService {
    private static final int MAX_ACTIVE_DEVICES_PER_USER = 10;

    @Value("${app.jwt.refresh-ms:15552000000}")
    private Long refreshTokenDurationMs;

    @Autowired
    private RefreshTokenRepository refreshTokenRepository;

    @Autowired
    private CTMUserRepository userRepository;

    @Transactional
    public RefreshToken createRefreshToken(String email) {
        CTMUser user = userRepository.findByEmail(email)
                .orElseThrow(() -> new RuntimeException("User not found"));

        // Clean up expired tokens for this user and enforce a per-user device cap
        Instant now = Instant.now();
        List<RefreshToken> existingTokens = refreshTokenRepository.findAllByUserOrderByCreatedAtAscIdAsc(user);
        List<RefreshToken> validTokens = existingTokens.stream()
                .filter(t -> t.getExpiryDate() != null && t.getExpiryDate().isAfter(now))
                .toList();

        List<RefreshToken> expiredTokens = existingTokens.stream()
                .filter(t -> t.getExpiryDate() == null || !t.getExpiryDate().isAfter(now))
                .toList();
        if (!expiredTokens.isEmpty()) {
            refreshTokenRepository.deleteAll(expiredTokens);
        }

        if (validTokens.size() >= MAX_ACTIVE_DEVICES_PER_USER) {
            int excess = validTokens.size() - MAX_ACTIVE_DEVICES_PER_USER + 1;
            refreshTokenRepository.deleteAll(validTokens.subList(0, excess));
        }

        RefreshToken refreshToken = new RefreshToken();
        refreshToken.setUser(user);
        refreshToken.setToken(UUID.randomUUID().toString());
        refreshToken.setCreatedAt(now);
        refreshToken.setExpiryDate(now.plusMillis(refreshTokenDurationMs));

        return refreshTokenRepository.save(refreshToken);
    }

    @Transactional
    public RefreshToken rotateRefreshToken(RefreshToken existingToken) {
        existingToken.setToken(UUID.randomUUID().toString());
        existingToken.setExpiryDate(Instant.now().plusMillis(refreshTokenDurationMs));
        if (existingToken.getCreatedAt() == null) {
            existingToken.setCreatedAt(Instant.now());
        }
        return refreshTokenRepository.save(existingToken);
    }

    public Optional<RefreshToken> findByToken(RefreshTokenRequest request) {
        if (request == null || request.getRefreshToken() == null || request.getRefreshToken().isBlank()) {
            return Optional.empty();
        }
        return refreshTokenRepository.findByToken(request.getRefreshToken());
    }

    @Transactional
    @Scheduled(cron = "0 0 0 * * ?")
    public void purgeExpiredRefreshTokens() {
        refreshTokenRepository.deleteByExpiryDateBefore(Instant.now());
    }

    public RefreshToken verifyExpiration(RefreshToken token) {
        if (token.getExpiryDate().compareTo(Instant.now()) < 0) {
            refreshTokenRepository.delete(token);
            throw new TokenRefreshException("Refresh token was expired. Please make a new signin request");
        }
        return token;
    }

    @Transactional
    public void deleteByTokenAndUser(String token, CTMUser user) {
        if (token != null && !token.isBlank() && user != null) {
            refreshTokenRepository.deleteByTokenAndUserId(token, user.getId());
        }
    }

    @Transactional
    public int deleteByUserId(Long userId) {
        return refreshTokenRepository.deleteByUser(userRepository.findById(userId).orElseThrow());
    }
}
