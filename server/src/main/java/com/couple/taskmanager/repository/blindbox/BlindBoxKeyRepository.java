package com.couple.taskmanager.repository.blindbox;

import com.couple.taskmanager.model.blindbox.BlindBoxKey;
import com.couple.taskmanager.model.dto.blindbox.ForgeKeyDto;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

@Repository
public interface BlindBoxKeyRepository extends JpaRepository<BlindBoxKey, Long> {
    List<ForgeKeyDto> findAllByOrderByNameAscIdAsc();

    Optional<BlindBoxKey> findByBlindBoxId(Long blindBoxId);

    @Query("SELECT bk FROM BlindBoxKey bk WHERE bk.activated = true")
    List<BlindBoxKey> findAllActivatedTrue();
}