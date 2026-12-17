package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.blindbox.*;
import com.couple.taskmanager.repository.blindbox.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class BlindBoxRevealTest {
    @Mock BlindBoxRarityRepository rarities;
    @Mock BlindBoxItemRepository items;
    @Mock BlindBoxRepository boxes;
    @Mock BlindBoxKeyRepository keys;
    @Mock UserKeyInventoryRepository inventories;
    @Mock UserCollectionItemRepository cards;
    @InjectMocks BlindBoxService service;

    @Test void returnsTheRolledGroupsNormalizedOddsWithOverridesAndNoEmptyGroups() {
        var user = new CTMUser();
        user.setId(1L);
        var collection = new BlindBoxCollection();
        collection.setId(2L);
        var box = new BlindBox();
        box.setCollection(collection);
        var key = new BlindBoxKey();
        key.setId(3L);
        var inventory = new UserKeyInventory();
        inventory.setQuantity(2);
        when(boxes.findById(4L)).thenReturn(Optional.of(box));
        when(keys.findByBlindBoxId(4L)).thenReturn(Optional.of(key));
        when(inventories.findByUserIdAndKeyId(1L, 3L)).thenReturn(Optional.of(inventory));

        var first = rarity(11L, 40);
        var second = rarity(12L, 19);
        var empty = rarity(13L, 500);
        var override = new CollectionRarityRateOverride();
        override.setRarity(first);
        override.setCustomDropRate(1.0);
        collection.setRateOverrides(List.of(override));
        when(rarities.findAll()).thenReturn(List.of(first, second, empty));
        when(items.findByCollectionId(2L)).thenReturn(List.of(
                card(5L, first), card(6L, second), card(7L, second)));

        var result = service.openBox(4L, user);
        assertEquals(95.0, result.getRarityOdds().mostCommonPercent());
        assertEquals(result.getItem().getRarity() == first ? 5.0 : 95.0, result.getRarityOdds().chancePercent());
        assertEquals(1, result.getRemainingKeys());
        verify(inventories).save(inventory);
        verify(cards).save(any());
    }

    private BlindBoxRarity rarity(long id, double weight) {
        var rarity = new BlindBoxRarity();
        rarity.setId(id);
        rarity.setDefaultDropRate(weight);
        return rarity;
    }

    private BlindBoxItem card(long id, BlindBoxRarity rarity) {
        var item = new BlindBoxItem();
        item.setId(id);
        item.setRarity(rarity);
        return item;
    }
}
