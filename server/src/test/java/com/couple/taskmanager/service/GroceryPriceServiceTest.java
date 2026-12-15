package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import java.math.BigDecimal;
import java.time.*;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class GroceryPriceServiceTest {
    @Test void filtersDifferentProductsAndRetailerSearchPages() {
        assertTrue(GroceryPriceService.matches("beurre salé", "Beurre sale 454 g"));
        assertFalse(GroceryPriceService.matches("beurre", "Nettoyant au beurre de karité"));
        assertFalse(GroceryPriceService.matches("beurre salé", "Beurre non salé"));
        assertFalse(GroceryPriceService.matches("oeufs", "Pâtes aux œufs"));
        assertFalse(GroceryPriceService.matches("poitrine de poulet", "Croquettes de poitrine de poulet"));
        assertTrue(GroceryPriceService.productLink("iga", "https://www.iga.ca/fr/produits/beurre-salé"));
        assertFalse(GroceryPriceService.productLink("iga", "https://www.iga.ca/fr/recherche"));
        assertFalse(GroceryPriceService.productLink("metro", "https://www.maxi.ca/fr/p/123"));
    }

    @Test void hidesStalePricesButPreservesDirectLinksAndCachesLookups() {
        var source = mock(EpiceriesPriceSource.class);
        var service = new GroceryPriceService(source, mock(FlyerPriceSource.class));
        when(source.lookup("Lait")).thenReturn(List.of(
            new EpiceriesPriceSource.Quote("Lait", "metro", "2 L", BigDecimal.TEN, "https://metro.ca/p/123",
                    Instant.now().minus(Duration.ofDays(8)), true)));
        var result = service.compare("Lait");
        assertNull(result.offers().getFirst().price());
        assertEquals("https://metro.ca/p/123", result.offers().getFirst().link());
        assertEquals(result, service.compare("Lait"));
        verify(source).lookup("Lait");
    }

    @Test void interpretsInclusiveQuebecDatesAcrossDaylightSavingTime() throws Exception {
        var items = new ObjectMapper().readTree("""
            [{"name":"Lait","current_price":4.99,"valid_from":"2026-03-08","valid_to":"2026-03-08"}]
            """);
        var entry = FlyerPriceSource.parse("metro", Instant.EPOCH, Instant.MAX, items).getFirst();
        assertEquals(Instant.parse("2026-03-08T05:00:00Z"), entry.start());
        assertEquals(Instant.parse("2026-03-09T03:59:59.999Z"), entry.end());
    }

    @Test void flyerSurvivesCatalogueFailureAndClampsToPublicationDates() throws Exception {
        var now = Instant.now();
        var products = new ObjectMapper().readTree("""
            [{"name":"Lait", "web_url":"https://www.maxi.ca/fr/lait/p/1", "current_price":3.50,
              "valid_from":"2020-01-01T00:00:00Z", "sale_story":"Avec carte"},
             {"current_price":2,"valid_from":"invalid"}, {"current_price":1,"current_price_range":"1-3"}]
            """);
        var entries = FlyerPriceSource.parse("maxi", now.minusSeconds(60), now.plusSeconds(60), products);
        assertEquals(1, entries.size());
        assertEquals(now.minusSeconds(60), entries.getFirst().start());
        var flyers = mock(FlyerPriceSource.class);
        when(flyers.active(any())).thenReturn(entries);
        var source = mock(EpiceriesPriceSource.class);
        when(source.lookup("Lait")).thenThrow(new IllegalStateException());
        var result = new GroceryPriceService(source, flyers).compare("Lait");
        assertTrue(result.unavailable());
        assertEquals("Avec carte", result.offers().getFirst().terms());
        assertEquals(now.plusSeconds(60), result.offers().getFirst().validTo());
    }

    @Test void prefersBackflippLiveOffersAndAllowsFlippFlyerCutoutUrls() {
        var now = Instant.now();
        var catalog = mock(EpiceriesPriceSource.class);
        var flyers = mock(FlyerPriceSource.class);
        var backflipp = mock(BackflippPriceSource.class);

        when(flyers.active(any())).thenReturn(List.of());
        when(backflipp.lookup("Beurre")).thenReturn(List.of(
                new BackflippPriceSource.Entry("Beurre Lactantia", "maxi", "454 g", new BigDecimal("4.99"),
                        "https://www.maxi.ca/p/20028450_EA", now, now.plusSeconds(86400), "", "Québec"),
                new BackflippPriceSource.Entry("Beurre sans nom", "superc", "454 g", new BigDecimal("4.49"),
                        "https://flipp.com/fr-ca/flyer/123?item_id=456", now, now.plusSeconds(86400), "", "Québec")
        ));

        var result = new GroceryPriceService(catalog, flyers, backflipp).compare("beurre");
        assertFalse(result.unavailable());
        assertEquals(2, result.offers().size());
        verifyNoInteractions(catalog);
    }
}
