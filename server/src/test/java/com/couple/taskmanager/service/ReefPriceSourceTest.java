package com.couple.taskmanager.service;

import com.couple.taskmanager.model.GroceryPreferences;
import com.couple.taskmanager.repository.GroceryCreditRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.time.*;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class ReefPriceSourceTest {
    private final Instant now = Instant.parse("2026-12-15T19:36:34Z");
    private static final String DATA = """
        {"store_id":"6131","store_confirmed":true,"fetched_at":"2026-12-15T19:36:34Z","results":[
          {"product_id":"059749894784","title":"Salted Butter","brand":"Selection","package_size":"454 g",
           "currency":"CAD","price":5.99,"regular_price":6.99,"image":"https://product-images.metro.ca/1.jpg",
           "url":"https://www.superc.ca/en/aisles/butter/p/059749894784"},
          {"title":"Unsalted Butter","price":3,"currency":"CAD","url":"https://www.superc.ca/p/456"},
          {"title":"Salted Butter","price":2,"currency":"CAD","sponsored":true,"url":"https://www.superc.ca/p/123"}
        ]}
        """;

    @Test void exactBranchAndFreshOffersOnly() throws Exception {
        var data = new ObjectMapper().readTree(DATA);
        var result = ReefPriceSource.parse(data, "superc","6131","beurre salé",now);
        assertEquals(1, result.size());
        var product = result.getFirst().product();
        assertEquals("059749894784", product.upc());
        assertEquals("Selection", product.brand());
        assertEquals("6.99", product.regularPrice().toString());
        assertThrows(IllegalStateException.class, () -> ReefPriceSource.parse(data,"superc","12","beurre",now));
        assertThrows(IllegalStateException.class, () -> ReefPriceSource.parse(data,"superc","6131","beurre",now.plusSeconds(90000)));
    }

    @Test void dailyCacheDoesNotChargeTwiceOrMixBranches() {
        var builder = RestClient.builder().baseUrl("https://api.reefapi.com");
        var server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://api.reefapi.com/super-c/v1/search"))
                .andExpect(jsonPath("$.store_id").value("6131"))
                .andRespond(withSuccess("{\"ok\":true,\"data\":" + DATA + "}", MediaType.APPLICATION_JSON));
        var budget = mock(GroceryBudget.class);
        when(budget.reserve(3)).thenReturn(true, false);
        var source = new ReefPriceSource(builder.build(), budget, Clock.fixed(now, ZoneOffset.UTC));
        try {
            var prefs = new GroceryPreferences();
            assertEquals("setup", source.lookup("Beurre salé",prefs).status());
            prefs.setSuperc("6131");
            assertEquals(1, source.lookup("Beurre salé",prefs).items().size());
            assertEquals(1, source.lookup("beurre salé",prefs).items().size());
            prefs.setSuperc("6132");
            assertEquals("limit", source.lookup("beurre salé",prefs).status());
            verify(budget,times(2)).reserve(3);
            server.verify();
        } finally { source.close(); }
    }

    @Test void branchLookupPreservesIgaLeadingZeroAndPartialResults() {
        var builder = RestClient.builder().baseUrl("https://api.reefapi.com");
        var server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://api.reefapi.com/iga-qc/v1/stores"))
                .andExpect(jsonPath("$.query").value("Lévis"))
                .andRespond(withSuccess("""
                    {"ok":true,"data":{"stores":[{"store_id":"0444","name":"IGA","city":"Lévis"}]}}
                    """, MediaType.APPLICATION_JSON));
        var budget = mock(GroceryBudget.class);
        when(budget.reserve(1)).thenReturn(true);
        var source = new ReefPriceSource(builder.build(), budget, Clock.fixed(now, ZoneOffset.UTC));
        try {
            var result = source.branches("Lévis");
            assertEquals("limit", result.status());
            assertEquals("0444", result.items().getFirst().id());
            server.verify();
        } finally { source.close(); }
    }

    @Test void usesHouseholdPostalForUncoveredStoresOnly() throws Exception {
        var prefs = new GroceryPreferences();
        prefs.setSuperc("6131");
        prefs.setPostal("g6w 2s6");
        prefs.validate();
        var reef = mock(ReefPriceSource.class);
        var flyer = mock(BackflippPriceSource.class);
        var service = new GroceryPriceService(mock(EpiceriesPriceSource.class),mock(FlyerPriceSource.class),flyer,reef);
        var offers = ReefPriceSource.parse(new ObjectMapper().readTree(DATA),"superc","6131","beurre salé",now);
        when(reef.lookup(anyString(),eq(prefs))).thenReturn(new ReefPriceSource.Batch<>(offers,"ok"));
        assertEquals(1,service.compare("beurre salé",prefs).offers().size());
        verifyNoInteractions(flyer);
        prefs.setIga("0444");
        assertEquals(1,service.compare("beurre salé",prefs).offers().size());
        verify(flyer).lookup(anyString(),eq("G6W2S6"));
    }

    @Test void capUsesPreviouslyReservedCredits() {
        var repository = mock(GroceryCreditRepository.class);
        var usage = new com.couple.taskmanager.model.GroceryCreditUsage("reef");
        usage.reserve(998);
        when(repository.findById("reef")).thenReturn(Optional.of(usage));
        assertFalse(new GroceryBudget(repository,1000).reserve(3));
        assertTrue(new GroceryBudget(repository,1000).reserve(2));
        assertFalse(new GroceryBudget(repository,1000).reserve(1));
        verify(repository).saveAndFlush(usage);
    }
}
