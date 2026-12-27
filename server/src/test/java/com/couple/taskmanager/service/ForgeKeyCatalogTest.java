package com.couple.taskmanager.service;

import com.couple.taskmanager.model.blindbox.*;
import com.couple.taskmanager.model.dto.blindbox.ForgeKeyDto;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.transaction.annotation.Transactional;

import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest
@Transactional
class ForgeKeyCatalogTest {
    @Autowired EntityManager em;
    @Autowired BlindBoxService service;

    @Test
    void listsKeysWithoutInventoryRegardlessOfDailyDistribution() {
        var collection = new BlindBoxCollection();
        collection.setName("Test");
        em.persist(collection);
        for (boolean daily : new boolean[]{true, false}) {
            var box = new BlindBox();
            box.setName("Box " + daily);
            box.setCollection(collection);
            em.persist(box);
            var key = new BlindBoxKey();
            key.setName("Key " + daily);
            key.setActivated(daily);
            key.setBlindBox(box);
            em.persist(key);
            assertTrue(service.getForgeKeys().contains(new ForgeKeyDto(key.getId(), key.getName())));
        }
    }
}
