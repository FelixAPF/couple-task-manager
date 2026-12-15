package com.couple.taskmanager.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class EpiceriesPriceSourceTest {
    private static final String BASE = "https://epiceries.ca/api";
    private static final String SEARCH = BASE + "?endpoint=search&q=lait&limit=50";
    private MockRestServiceServer server;
    private EpiceriesPriceSource source;

    @BeforeEach
    void setup() {
        var builder = RestClient.builder().baseUrl(BASE);
        server = MockRestServiceServer.bindTo(builder).build();
        var clock = Clock.fixed(Instant.parse("2026-12-15T12:00:00Z"), ZoneOffset.UTC);
        source = new EpiceriesPriceSource(builder.build(), clock, Duration.ZERO);
    }

    @Test
    void usesEachStoresOwnPriceAndDateInsteadOfTheSummary() {
        server.expect(requestTo(SEARCH)).andRespond(withSuccess("""
                {"ok":true,"data":{"results":[{"id":"abc","price":1,"updated":"2026-12-14T00:00:00Z"}]}}
                """, MediaType.APPLICATION_JSON));
        server.expect(requestTo(BASE + "?endpoint=product&id=abc")).andRespond(withSuccess("""
                {"ok":true,"data":{"name":"Lait","size":"2 L","price":1,"prices":[
                  {"store":"maxi","price":4.99,"date":"2026-12-08T12:00:00+00:00","discounted":true},
                  {"store":"iga","price":1,"date":"2026-12-08T11:59:59Z","discounted":true,"link":"https://www.iga.net/lait"},
                  {"store":"metro","price":2,"date":"invalid"},
                  {"store":"metro","price":3,"date":"2030-12-01T01:00:00Z"}
                ]}}
                """, MediaType.APPLICATION_JSON));
        var quotes = source.lookup("lait");
        assertEquals(2, quotes.size());
        assertEquals(new BigDecimal("4.99"), quotes.getFirst().price());
        assertTrue(quotes.getFirst().discounted());
        assertEquals("2 L", quotes.getFirst().size());
        assertNull(quotes.getLast().price());
        assertFalse(quotes.getLast().discounted());
        server.verify();
    }

    @Test
    void staleSearchHitOnlyReturnsLinkWithoutRequestingDetails() {
        server.expect(requestTo(SEARCH)).andRespond(withSuccess("""
                {"ok":true,"data":{"results":[{"id":"abc","price":1,"discounted":true,"store":"iga",
                  "name":"Lait","link":"https://www.iga.net/lait","updated":"2026-10-29T12:00:00Z"}]}}
                """, MediaType.APPLICATION_JSON));
        var quote = source.lookup("lait").getFirst();
        assertNull(quote.price());
        assertFalse(quote.discounted());
        assertEquals("https://www.iga.net/lait", quote.link());
        server.verify();
    }

    @Test
    void distinguishesProviderFailureFromNoMatches() {
        server.expect(requestTo(SEARCH)).andRespond(withSuccess("{\"ok\":false}", MediaType.APPLICATION_JSON));
        assertThrows(IllegalStateException.class, () -> source.lookup("lait"));
        server.verify();
    }
}
