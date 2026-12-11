package com.couple.taskmanager.repository.finance;

import com.couple.taskmanager.model.finance.PersonalExpensePreset;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;

@Repository
public interface PersonalExpensePresetRepository extends JpaRepository<PersonalExpensePreset, String> {
    List<PersonalExpensePreset> findByUserIdOrderByCreatedAtAsc(Long userId);
}
