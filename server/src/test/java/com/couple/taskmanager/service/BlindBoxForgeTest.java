package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.blindbox.BlindBoxKey;
import com.couple.taskmanager.model.blindbox.UserCollectionItem;
import com.couple.taskmanager.model.blindbox.UserKeyInventory;
import com.couple.taskmanager.repository.blindbox.BlindBoxKeyRepository;
import com.couple.taskmanager.repository.blindbox.UserCollectionItemRepository;
import com.couple.taskmanager.repository.blindbox.UserKeyInventoryRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class BlindBoxForgeTest {

    @Mock private UserCollectionItemRepository userCollectionRepository;
    @Mock private UserKeyInventoryRepository inventoryRepository;
    @Mock private BlindBoxKeyRepository keyRepository;

    @InjectMocks
    private BlindBoxService service;

    @Test
    void recyclesMultipleCopiesIntoProportionalKeysAndKeepsOriginals() {
        CTMUser user = new CTMUser();
        user.setId(1L);

        UserCollectionItem cardA = item(4); // 3 spare
        UserCollectionItem cardB = item(4); // 3 spare
        BlindBoxKey key = new BlindBoxKey();
        key.setId(99L);
        UserKeyInventory inv = new UserKeyInventory();
        inv.setUser(user);
        inv.setKey(key);
        inv.setQuantity(2);

        when(userCollectionRepository.findByUserIdAndItemId(1L, 10L)).thenReturn(Optional.of(cardA));
        when(userCollectionRepository.findByUserIdAndItemId(1L, 20L)).thenReturn(Optional.of(cardB));
        when(keyRepository.findById(99L)).thenReturn(Optional.of(key));
        when(inventoryRepository.findByUserIdAndKeyId(1L, 99L)).thenReturn(Optional.of(inv));
        when(inventoryRepository.save(any(UserKeyInventory.class))).thenAnswer(i -> i.getArgument(0));

        int keysForged = service.recycleDuplicates(List.of(10L, 10L, 10L, 20L, 20L, 20L), 99L, user);

        assertEquals(2, keysForged);
        assertEquals(1, cardA.getCount());
        assertEquals(1, cardB.getCount());
        assertEquals(4, inv.getQuantity());
        verify(inventoryRepository).save(inv);
    }

    @Test
    void grantsFirstKeyWithoutAnInventoryEntry() {
        CTMUser user = new CTMUser();
        user.setId(1L);
        BlindBoxKey key = new BlindBoxKey();
        key.setId(99L);
        when(userCollectionRepository.findByUserIdAndItemId(1L, 10L)).thenReturn(Optional.of(item(4)));
        when(keyRepository.findById(99L)).thenReturn(Optional.of(key));
        when(inventoryRepository.findByUserIdAndKeyId(1L, 99L)).thenReturn(Optional.empty());

        assertEquals(1, service.recycleDuplicates(List.of(10L, 10L, 10L), 99L, user));
        var saved = ArgumentCaptor.forClass(UserKeyInventory.class);
        verify(inventoryRepository).save(saved.capture());
        assertEquals(1L, saved.getValue().getUser().getId());
        assertEquals(99L, saved.getValue().getKey().getId());
        assertEquals(1, saved.getValue().getQuantity());
    }

    @Test
    void rejectsBurningOriginalCopy() {
        CTMUser user = new CTMUser();
        user.setId(1L);
        UserCollectionItem cardA = item(2); // only 1 spare

        when(userCollectionRepository.findByUserIdAndItemId(1L, 10L)).thenReturn(Optional.of(cardA));

        assertThrows(IllegalStateException.class,
                () -> service.recycleDuplicates(List.of(10L, 10L, 10L), 99L, user));
    }

    @Test
    void rejectsNonMultipleOfThree() {
        CTMUser user = new CTMUser();
        user.setId(1L);

        assertThrows(IllegalArgumentException.class,
                () -> service.recycleDuplicates(List.of(10L, 11L, 12L, 13L), 99L, user));
    }

    private UserCollectionItem item(int count) {
        UserCollectionItem i = new UserCollectionItem();
        i.setCount(count);
        return i;
    }
}
