package com.couple.taskmanager.repository.finance;

import com.couple.taskmanager.model.finance.PendingTransfer;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface PendingTransferRepository extends JpaRepository<PendingTransfer, Long> {
    List<PendingTransfer> findAllByHouseholdIdOrderByCreatedAtDesc(Long householdId);
    Optional<PendingTransfer> findByIdAndHouseholdId(Long id, Long householdId);
}
