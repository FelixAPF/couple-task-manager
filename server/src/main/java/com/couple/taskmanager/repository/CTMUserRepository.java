package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.Meal;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.*;

@Repository
public interface CTMUserRepository extends JpaRepository<CTMUser, Long> {
    Optional<CTMUser> findByEmail(String email);
    boolean existsByEmail(String email);

    @Modifying
    @Transactional
    @Query("UPDATE CTMUser u SET u.lastLoginAt = :lastLoginAt WHERE u.id = :userId")
    int updateLastLoginAt(@Param("userId") Long userId, @Param("lastLoginAt") Instant lastLoginAt);

    @Query("SELECT u FROM CTMUser u WHERE u.id = :userId AND u.household.id = :householdId")
    Optional<CTMUser> findByIdAndHouseholdId(@Param("userId") Long userId, @Param("householdId") Long householdId);

    @Modifying
    @Transactional
    @Query("UPDATE CTMUser u SET u.imageUrl = :imageUrl WHERE u.id = :userId AND u.household.id = :householdId")
    int updateHouseholdMemberImage(@Param("userId") Long userId, @Param("householdId") Long householdId,
                                   @Param("imageUrl") String imageUrl);

    @Query("SELECT u FROM CTMUser u WHERE u.id IN :userIds AND u.household.id = :householdId")
    List<CTMUser> findAllByIdInAndHouseholdId(@Param("userIds") Set<Long> userIds, @Param("householdId") Long householdId);
}
