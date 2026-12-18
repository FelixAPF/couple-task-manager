package com.couple.taskmanager.repository;

import com.couple.taskmanager.model.Receipt;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import java.util.List;
import java.util.Optional;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

@Repository
public interface ReceiptRepository extends JpaRepository<Receipt, Long> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Receipt> findByIdAndHouseholdId(Long id, Long householdId);

    @Modifying
    @Query("update Receipt r set r.analysisStatus = 'FAILED' where r.status = 'DRAFT' and r.analysisStatus = 'PROCESSING' and r.date < ?1")
    void expireInterruptedScans(java.util.Date cutoff);

    List<Receipt> findByHouseholdId(Long householdId);
}