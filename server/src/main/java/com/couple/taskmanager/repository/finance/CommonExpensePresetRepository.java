package com.couple.taskmanager.repository.finance;

import com.couple.taskmanager.model.finance.CommonExpensePreset;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface CommonExpensePresetRepository extends JpaRepository<CommonExpensePreset, String> {
    List<CommonExpensePreset> findByHouseholdIdOrderByCreatedAtAsc(Long householdId);
}
