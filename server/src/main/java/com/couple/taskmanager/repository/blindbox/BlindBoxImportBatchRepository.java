package com.couple.taskmanager.repository.blindbox;

import com.couple.taskmanager.model.blindbox.BlindBoxImportBatch;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;
import java.util.Set;

public interface BlindBoxImportBatchRepository extends JpaRepository<BlindBoxImportBatch, Long> {
    Optional<BlindBoxImportBatch> findByCollectionIdAndBatchId(Long collectionId, String batchId);

    @Query("""
            select distinct batch from BlindBoxImportBatch batch left join fetch batch.items
            where batch.collectionId = :collectionId
            order by batch.createdAt desc, batch.id desc
            """)
    List<BlindBoxImportBatch> findHistory(Long collectionId);

    @Query("""
            select distinct entry.sourceId from BlindBoxImportBatch batch join batch.items entry
            where batch.collectionId = :collectionId and batch.series = :series
              and exists (select card.id from BlindBoxItem card
                          where card.id = entry.cardId and card.collection.id = :collectionId)
            """)
    Set<String> findActiveSourceIds(Long collectionId, String series);
}
