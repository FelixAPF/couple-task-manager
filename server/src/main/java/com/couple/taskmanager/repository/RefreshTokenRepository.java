package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.RefreshToken;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;

@Repository
public interface RefreshTokenRepository extends JpaRepository<RefreshToken, Long> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<RefreshToken> findByToken(String token);
    int deleteByUser(CTMUser user);
    void deleteByTokenAndUserId(String token, Long userId);
    int deleteByExpiryDateBefore(Instant now);
    long countByUserId(Long userId);

    List<RefreshToken> findAllByUserOrderByCreatedAtAscIdAsc(CTMUser user);
    List<RefreshToken> findAllByUser(CTMUser user);
}
