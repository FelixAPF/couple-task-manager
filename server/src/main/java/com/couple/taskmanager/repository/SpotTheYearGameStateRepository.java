package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.SpotTheYearGameState;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface SpotTheYearGameStateRepository extends JpaRepository<SpotTheYearGameState, String> {
    Optional<SpotTheYearGameState> findByHouseholdId(Long householdId);
    void deleteByHouseholdId(Long householdId);
}
