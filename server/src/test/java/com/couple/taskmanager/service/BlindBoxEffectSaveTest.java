package com.couple.taskmanager.service;

import com.couple.taskmanager.controller.BlindBoxAdminController;
import com.couple.taskmanager.enums.CardEffectType;
import com.couple.taskmanager.model.dto.blindbox.PokedexCardDto;
import com.couple.taskmanager.model.blindbox.*;
import com.couple.taskmanager.repository.blindbox.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.hibernate.cfg.Configuration;
import org.junit.jupiter.api.Test;
import org.springframework.data.jpa.repository.support.JpaRepositoryFactory;

import static org.junit.jupiter.api.Assertions.*;

class BlindBoxEffectSaveTest {
    @Test
    void rejectsInvalidOrIncompleteFraming() {
        var crop = new CardCrop();
        crop.setZoom(1.0);
        crop.setOffsetX(50);
        assertFalse(crop.withinBounds());
        crop.setOffsetY(0);
        assertTrue(crop.withinBounds());
        crop.setOffsetY(101);
        assertFalse(crop.withinBounds());
        crop.setOffsetY(100);
        crop.setZoom(Double.NaN);
        assertFalse(crop.withinBounds());
        crop.setZoom(3.01);
        assertFalse(crop.withinBounds());
    }

    @Test
    void savesAndReloadsCardEffectsThroughTheAdminJsonContract() throws Exception {
        // Only the five entities involved in the editor. Do not boot scheduled jobs or Firebase.
        var config = new Configuration()
                .setProperty("hibernate.connection.url", "jdbc:h2:mem:effects")
                .setProperty("hibernate.hbm2ddl.auto", "create-drop")
                .addAnnotatedClass(BlindBoxCollection.class)
                .addAnnotatedClass(BlindBox.class)
                .addAnnotatedClass(BlindBoxItem.class)
                .addAnnotatedClass(BlindBoxRarity.class)
                .addAnnotatedClass(CollectionRarityRateOverride.class);
        var json = new ObjectMapper();

        try (var factory = config.buildSessionFactory(); var session = factory.openSession()) {
            var repos = new JpaRepositoryFactory(session);
            var collections = repos.getRepository(BlindBoxCollectionRepository.class);
            var rarities = repos.getRepository(BlindBoxRarityRepository.class);
            var items = repos.getRepository(BlindBoxItemRepository.class);
            var service = new BlindBoxService(collections, rarities, items, null, null, null,
                    null, null, null, null, null);
            var admin = new BlindBoxAdminController(service, rarities, collections, items, null, null);

            var tx = session.beginTransaction();
            var rarity = rarities.save(new BlindBoxRarity(null, "Moon", "#112233", "#445566",
                    CardEffectType.FLAMES, 1.0, 1, null));
            var collection = new BlindBoxCollection();
            collection.setName("Night");
            collections.save(collection);
            var card = new BlindBoxItem();
            card.setName("Lake");
            card.setCollection(collection);
            card.setRarity(rarity);
            card.setItemNumber(1);
            items.save(card);
            tx.commit();
            session.clear();

            tx = session.beginTransaction();
            var rankEdit = json.readValue(json.writeValueAsString(rarity), BlindBoxRarity.class);
            rankEdit.setRevealSound("GLASS");
            admin.saveRarity(rankEdit);
            tx.commit();
            session.clear();

            tx = session.beginTransaction();
            var request = json.readValue("""
                    {"id":%d, "itemNumber":1, "name":"Lake", "collection":{"id":%d},
                     "imageUrl":"lake.webp", "crop":{"offsetX":25,"offsetY":70,"zoom":1.65,"fit":true},
                     "rarity":{"id":%d}, "overrideEffectType":"CHERRY_BLOSSOM", "combineEffects":true}
                    """.formatted(card.getId(), collection.getId(), rarity.getId()), BlindBoxItem.class);
            var saved = json.valueToTree(admin.saveItem(request).getBody());
            assertEquals("CHERRY_BLOSSOM", saved.path("overrideEffectType").asText());
            tx.commit();
            session.clear();

            tx = session.beginTransaction();
            assertEquals("Night", collections.findById(collection.getId()).orElseThrow().getName());
            // A collection editor opened before this card existed must not remove it.
            var stale = new BlindBoxCollection();
            stale.setId(collection.getId());
            stale.setName("Dawn");
            admin.saveCollection(stale);
            tx.commit();
            session.clear();

            tx = session.beginTransaction();
            assertEquals("Dawn", collections.findById(collection.getId()).orElseThrow().getName());
            var reloaded = json.valueToTree(admin.getCollections().getBody()).get(0).get("items").get(0);
            assertEquals("CHERRY_BLOSSOM", reloaded.path("overrideEffectType").asText());
            assertTrue(reloaded.path("combineEffects").asBoolean());
            assertEquals("lake.webp", reloaded.path("imageUrl").asText());
            assertEquals(1.65, reloaded.path("crop").path("zoom").asDouble());
            assertTrue(reloaded.path("crop").path("fit").asBoolean());
            assertEquals(25, reloaded.path("crop").path("offsetX").asInt());
            assertEquals(70, reloaded.path("crop").path("offsetY").asInt());
            var stored = items.findById(card.getId()).orElseThrow();
            assertNull(new PokedexCardDto(stored, null).getCrop());
            var owned = new UserCollectionItem();
            owned.setCount(1);
            assertEquals(request.getCrop(), new PokedexCardDto(stored, owned).getCrop());
            assertEquals("FLAMES", reloaded.path("rarity").path("effectType").asText());
            assertEquals("GLASS", reloaded.path("rarity").path("revealSound").asText());
            assertEquals("Moon", reloaded.path("rarity").path("name").asText());
            tx.commit();
        }
    }
}
