package com.couple.taskmanager.model.blindbox;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "blind_box_import_batches", uniqueConstraints =
        @UniqueConstraint(columnNames = {"collection_id", "batch_id"}))
@Getter
@Setter
public class BlindBoxImportBatch {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "collection_id", nullable = false)
    private Long collectionId;

    @Column(name = "batch_id", nullable = false, length = 36)
    private String batchId;

    @Column(nullable = false, length = 64)
    private String series;

    @Column(nullable = false, length = 64)
    private String requestFingerprint;

    @Column(nullable = false)
    private Instant createdAt;

    // Snapshot IDs deliberately have no foreign key to the cards.
    @ElementCollection
    @CollectionTable(name = "blind_box_import_entries", joinColumns = @JoinColumn(name = "import_id"))
    @OrderColumn(name = "import_position")
    private List<Entry> items = new ArrayList<>();

    @Embeddable
    @Getter
    @AllArgsConstructor
    @NoArgsConstructor(access = AccessLevel.PROTECTED)
    public static class Entry {
        @Column(nullable = false)
        private Long cardId;

        @Column(nullable = false, length = 180)
        private String sourceId;

        @Column(nullable = false)
        private String arc;

        @Column(nullable = false)
        private String name;

        @Column(nullable = false)
        private Integer itemNumber;
    }
}
