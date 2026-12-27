package com.couple.taskmanager.repository.blindbox;

import com.couple.taskmanager.model.blindbox.BlindBoxCollection;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface BlindBoxCollectionRepository extends JpaRepository<BlindBoxCollection, Long> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select collection from BlindBoxCollection collection where collection.id = :id")
    Optional<BlindBoxCollection> findByIdForUpdate(@Param("id") Long id);

    List<BlindBoxCollection> findByActiveTrueOrderByDisplayOrderAsc();
    List<BlindBoxCollection> findAllByOrderByDisplayOrderAsc();
}