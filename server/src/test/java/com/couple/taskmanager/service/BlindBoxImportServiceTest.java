package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.CardEffectType;
import com.couple.taskmanager.model.blindbox.*;
import com.couple.taskmanager.model.dto.blindbox.BlindBoxImportDto;
import com.couple.taskmanager.repository.blindbox.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.Test;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class BlindBoxImportServiceTest {
    @Test
    void recordsSuccessfulImportsAndRejectsDuplicateSourcesAndNumbers() {
        var config = new Configuration()
                .setProperty("hibernate.connection.url", "jdbc:h2:mem:card-import")
                .setProperty("hibernate.hbm2ddl.auto", "create-drop")
                .addAnnotatedClass(BlindBoxCollection.class)
                .addAnnotatedClass(BlindBox.class)
                .addAnnotatedClass(BlindBoxItem.class)
                .addAnnotatedClass(BlindBoxRarity.class)
                .addAnnotatedClass(CollectionRarityRateOverride.class)
                .addAnnotatedClass(BlindBoxImportBatch.class);
        try (var factory = config.buildSessionFactory(); var session = factory.openSession()) {
            var repos = new JpaRepositoryFactory(session);
            var collections = repos.getRepository(BlindBoxCollectionRepository.class);
            var rarities = repos.getRepository(BlindBoxRarityRepository.class);
            var items = repos.getRepository(BlindBoxItemRepository.class);
            var batches = repos.getRepository(BlindBoxImportBatchRepository.class);
            var service = new BlindBoxImportService(collections, rarities, items, batches, new ObjectMapper(),
                    "https://example.test");
            var manual = new BlindBoxService(collections, rarities, items, null, null, null,
                    null, null, null, null, null);

            var transaction = session.beginTransaction();
            var rarity = rarities.save(new BlindBoxRarity(null, "Rare", "#112233", "#445566",
                    CardEffectType.FLAMES, 1.0, 1, null));
            var collection = new BlindBoxCollection();
            collection.setName("Import test");
            collections.save(collection);

            String catalogUrl = "https://example.test/files/catalog/" + UUID.randomUUID() + ".jpg";
            var original = request(collection, item(rarity, "source-a", 1, false, catalogUrl));
            assertEquals(1, service.createBatch(original).count());
            transaction.commit();
            session.clear();

            transaction = session.beginTransaction();
            assertEquals(original.batchId(), service.createBatch(original).batchId());
            var initialHistory = service.history(collection.getId()).getFirst();
            assertDoesNotThrow(() -> Instant.parse(initialHistory.createdAt()));
            assertEquals("Arc", initialHistory.items().getFirst().arc());
            var card = items.findById(initialHistory.items().getFirst().id()).orElseThrow();
            assertEquals(catalogUrl, card.getImageUrl());
            assertEquals(original.items().getFirst().crop(), card.getCrop());
            assertEquals(CardEffectType.FLAMES, card.getOverrideEffectType());
            assertTrue(card.getCombineEffects());

            assertStatus(HttpStatus.CONFLICT, () -> service.createBatch(new BlindBoxImportDto.Request(
                    collection.getId(), original.batchId(), "series", List.of(item(rarity, "source-a", 2, false, "")))));
            assertStatus(HttpStatus.CONFLICT, () -> service.createBatch(
                    request(collection, item(rarity, "source-a", 2, false, ""))));
            assertStatus(HttpStatus.CONFLICT, () -> service.createBatch(request(collection,
                    item(rarity, "source-b", 2, false, ""), item(rarity, "source-c", 1, false, ""))));
            assertStatus(HttpStatus.BAD_REQUEST, () -> service.createBatch(request(collection,
                    item(rarity, "source-b", 2, false, ""), item(rarity, "source-b", 3, true, ""))));
            assertStatus(HttpStatus.BAD_REQUEST, () -> service.createBatch(
                    request(collection, item(rarity, "source-b", 2, false, "https://elsewhere.test/image.jpg"))));
            assertEquals(1, items.count());
            assertEquals(1, service.history(collection.getId()).size());

            var variant = request(collection, item(rarity, "source-a", 2, true, ""));
            assertEquals(1, service.createBatch(variant).count());
            assertEquals(variant.batchId(), service.history(collection.getId()).getFirst().batchId());

            var manualCard = new BlindBoxItem();
            manualCard.setCollection(collection);
            manualCard.setRarity(rarity);
            manualCard.setName("Manual entry");
            manualCard.setItemNumber(2);
            assertStatus(HttpStatus.CONFLICT, () -> manual.saveItem(manualCard));

            card.setName("Edited name");
            manual.saveItem(card);
            assertEquals("Original name", service.history(collection.getId()).getLast().items().getFirst().name());
            for (var item : items.findByCollectionId(collection.getId())) {
                items.deleteById(item.getId());
            }
            transaction.commit();
            session.clear();

            transaction = session.beginTransaction();
            assertEquals(0, items.count());
            assertEquals(1, service.createBatch(original).count());
            assertEquals(0, items.count());
            assertEquals(1, service.createBatch(
                    request(collection, item(rarity, "source-a", 1, false, ""))).count());
            assertEquals(3, service.history(collection.getId()).size());
            transaction.commit();
        }
    }

    private static BlindBoxImportDto.Request request(BlindBoxCollection collection, BlindBoxImportDto.Item... items) {
        return new BlindBoxImportDto.Request(collection.getId(), UUID.randomUUID().toString(), "series", List.of(items));
    }

    private static BlindBoxImportDto.Item item(BlindBoxRarity rarity, String source, int number,
                                                boolean variant, String image) {
        var frame = new CardCrop();
        frame.setZoom(1.0);
        frame.setOffsetX(50);
        frame.setOffsetY(0);
        frame.setFit(true);
        return new BlindBoxImportDto.Item(source, "Arc", variant, number, "Original name", "", "",
                rarity.getId(), image, "FLAMES", true, frame);
    }

    private static void assertStatus(HttpStatus expected, Runnable operation) {
        assertEquals(expected, assertThrows(ResponseStatusException.class, operation::run).getStatusCode());
    }
}
