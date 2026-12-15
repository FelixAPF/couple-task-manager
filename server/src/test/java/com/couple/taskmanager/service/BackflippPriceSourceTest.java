package com.couple.taskmanager.service;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class BackflippPriceSourceTest {
    private static final String BASE = "https://backflipp.wishabi.com/flipp";
    private MockRestServiceServer server;
    private BackflippPriceSource source;

    @BeforeEach
    void setup() {
        var builder = RestClient.builder().baseUrl(BASE);
        server = MockRestServiceServer.bindTo(builder).build();
        var clock = Clock.fixed(Instant.parse("2026-12-15T18:00:00Z"), ZoneOffset.UTC);
        source = new BackflippPriceSource(builder.build(), clock, "J5M 1A1", "Québec");
    }

    @Test
    void extractsDirectRetailerLinkAndPackageSizeAndFallsBackToFlippCutoutLink() {
        server.expect(requestTo(BASE + "/items/search?locale=fr&postal_code=J5M1A1&q=beurre"))
                .andRespond(withSuccess("""
                        {"items":[
                          {"id":101,"flyer_id":501,"merchant_name":"Maxi","name":"Beurre Lactantia","current_price":4.99,
                           "valid_from":"2026-12-17T05:00:00+00:00","valid_to":"2026-12-24T04:59:59+00:00"},
                          {"id":102,"flyer_id":502,"merchant_name":"Super C","name":"Beurre de culture","current_price":5.49,
                           "valid_from":"2026-12-10T05:00:00+00:00","valid_to":"2026-12-17T04:59:59+00:00"},
                          {"id":103,"flyer_id":503,"merchant_name":"Metro","name":"Beurre expiré","current_price":3.99,
                           "valid_from":"2026-12-01T05:00:00+00:00","valid_to":"2026-12-10T04:59:59+00:00"},
                          {"id":104,"flyer_id":504,"merchant_name":"Canadian Tire","name":"Beurre outillage","current_price":2.00,
                           "valid_from":"2026-12-10T05:00:00+00:00","valid_to":"2026-12-20T04:59:59+00:00"}
                        ]}
                        """, MediaType.APPLICATION_JSON));

        server.expect(requestTo(BASE + "/items/101?locale=fr&postal_code=J5M1A1"))
                .andRespond(withSuccess("""
                        {"item":{"id":101,"description":"454 g","ttm_url":"https://www.maxi.ca/p/20028450_EA","sale_story":"Spécial"}}
                        """, MediaType.APPLICATION_JSON));

        server.expect(requestTo(BASE + "/items/102?locale=fr&postal_code=J5M1A1"))
                .andRespond(withSuccess("""
                        {"item":{"id":102,"description":"250 g","ttm_url":""}}
                        """, MediaType.APPLICATION_JSON));

        var results = source.lookup("beurre");
        assertEquals(2, results.size());

        var maxi = results.get(0);
        assertEquals("maxi", maxi.store());
        assertEquals(new BigDecimal("4.99"), maxi.price());
        assertEquals("454 g", maxi.size());
        assertEquals("https://www.maxi.ca/p/20028450_EA", maxi.link());
        assertTrue(maxi.region().contains("Dès le"));

        var superC = results.get(1);
        assertEquals("superc", superC.store());
        assertEquals("250 g", superC.size());
        assertEquals("https://flipp.com/fr-ca/flyer/502?item_id=102", superC.link());
        assertEquals("Québec", superC.region());

        server.verify();
    }
}
