package com.couple.taskmanager.model.dto.blindbox;

import com.couple.taskmanager.model.blindbox.CardCrop;
import java.util.List;

public final class BlindBoxImportDto {
    private BlindBoxImportDto() {}

    public record Request(Long collectionId, String batchId, String series, List<Item> items) {}

    public record Item(String sourceId, String arc, boolean variant, Integer itemNumber, String name,
                       String subtitle, String description, Long rarityId, String imageUrl,
                       String overrideEffectType, boolean combineEffects, CardCrop crop) {}

    public record Result(String batchId, int count) {}

    public record History(String batchId, String createdAt, String series, List<HistoryItem> items) {}

    public record HistoryItem(Long id, String sourceId, String arc, String name, Integer itemNumber) {}
}
