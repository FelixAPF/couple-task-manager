package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.nio.charset.StandardCharsets;
import static org.junit.jupiter.api.Assertions.*;

class AnimeImportCatalogTest {
    private final AnimeImportCatalogService service = new AnimeImportCatalogService(new ObjectMapper(), url -> {
        String data;
        if (url.contains("/arcs?")) data = """
                [{"slug":"jaya","episode_start":144,"episode_end":152,"name":{"en":"Jaya"}},
                 {"slug":"skypiea","episode_start":153,"episode_end":195,"name":{"en":"Skypiea"}}]
                """;
        else if (url.contains("/characters?")) data = """
                [{"id":"a","name":{"en":"Bellamy"},"first_episode":146,"canon":true},
                 {"id":"b","name":{"en":"Enel"},"first_episode":167,"canon":true}]
                """;
        else if (url.endsWith("characters.csv")) data = "character_id,canonical_name,origin\n3,Bellamy,North";
        else if (url.endsWith("appearances.csv")) data = "id,episode,character,order\n1,146,3,1\n2,154,3,1";
        else if (url.contains("narutodb")) data = """
                [{"id":1,"name":"Lee","debut":{"anime":"Naruto Episode #21"}},
                 {"id":2,"name":"Test","debut":{"anime":"Naruto Shippūden Episode #21"}},
                 {"id":3,"name":"Unmapped"}]
                """;
        else if (url.endsWith("shinigami.json")) data = """
                [{"id":"x","name":{"english":"Test"},"stats":{"First Appearance":{"anime":"Episode 40"}},
                  "avatar":["https://example.org/a.png","https://example.org/b.png"]}]
                """;
        else data = "[]";
        return data.getBytes(StandardCharsets.UTF_8);
    });

    @Test void arcSelectionSeparatesDebutsFromLaterAppearances() {
        var catalog = service.getCatalog("one-piece");
        assertSame(catalog, service.getCatalog("one-piece"));
        var card = catalog.characters().stream().filter(c -> c.name().equals("Bellamy")).findFirst().orElseThrow();
        assertEquals("jaya", card.debutArcId());
        assertTrue(card.arcIds().contains("skypiea"));
        assertTrue(card.canon());
        assertEquals(1, card.appearances().get("skypiea"));
        assertEquals("skypiea", catalog.characters().stream().filter(c -> c.name().equals("Enel")).findFirst().orElseThrow().debutArcId());
    }

    @Test void narutoEpisodeNumbersRestartAndUnmappedEntriesStaySearchable() {
        var characters = service.getCatalog("naruto").characters();
        assertEquals(3, characters.size());
        var debut = characters.stream().filter(c -> c.name().equals("Lee")).findFirst().orElseThrow();
        var sequel = characters.stream().filter(c -> c.name().equals("Test")).findFirst().orElseThrow();
        assertEquals("chunin-exams", debut.debutArcId());
        assertNotNull(sequel.debutArcId());
        assertNotEquals(debut.debutArcId(), sequel.debutArcId());
        assertTrue(characters.stream().anyMatch(c -> c.name().equals("Unmapped") && c.debutArcId() == null));
    }

    @Test void bleachAlternativesAndUnknownSources() {
        var c = service.getCatalog("bleach").characters().getFirst();
        assertEquals(2, c.images().size());
        assertNotNull(c.debutArcId());
        assertThrows(ResponseStatusException.class, () -> service.getCatalog("unknown"));
    }
}
