package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.DateTimeException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.concurrent.TimeUnit;

@Service
public class EpiceriesPriceSource {
    public record Quote(String name, String store, String size, BigDecimal price, String link,
                        Instant observedAt, boolean discounted) {}

    private static final Duration MAX_AGE = Duration.ofDays(7);
    private static final int MAX_DETAILS = 4;
    private final RestClient client;
    private final Clock clock;
    private final long intervalNanos;
    private long nextRequest = System.nanoTime();

    public EpiceriesPriceSource() {
        this(buildClient(), Clock.systemUTC(), Duration.ofMillis(500));
    }

    private static RestClient buildClient() {
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(3));
        return RestClient.builder().baseUrl("https://epiceries.ca/api").requestFactory(factory).build();
    }

    EpiceriesPriceSource(RestClient client, Clock clock, Duration interval) {
        this.client = client;
        this.clock = clock;
        this.intervalNanos = interval.toNanos();
    }

    /** Older observations are catalogue links only. Never expose their price or discount. */
    public List<Quote> lookup(String query) {
        if (query == null || query.strip().length() < 2) return List.of();
        var hits = fetch("?endpoint=search&q={query}&limit=50", query.strip()).path("results");
        if (!hits.isArray()) throw new IllegalStateException("Missing grocery search results");
        var quotes = new ArrayList<Quote>();
        var requested = new HashSet<String>();
        long stopAt = System.nanoTime() + TimeUnit.SECONDS.toNanos(4);
        for (var hit : hits) {
            if (hit.hasNonNull("name") && !GroceryPriceService.matches(query, hit.path("name").asText())) continue;
            var updated = parseDate(hit.path("updated"));
            if (updated == null || updated.isAfter(clock.instant())) continue;
            if (updated.isBefore(clock.instant().minus(MAX_AGE))) {
                addQuote(quotes, hit, hit, updated);
                continue;
            }
            String id = hit.path("id").asText("");
            if (id.isBlank() || requested.size() >= MAX_DETAILS || !requested.add(id) || System.nanoTime() > stopAt) {
                addLink(quotes, hit, updated);
                continue;
            }
            JsonNode product;
            try {
                product = fetch("?endpoint=product&id={id}", id);
            } catch (org.springframework.web.client.RestClientException | IllegalStateException unavailable) {
                addLink(quotes, hit, updated);
                continue;
            }
            var prices = product.path("prices");
            if (!prices.isArray() || prices.isEmpty()) {
                addLink(quotes, hit, updated);
                continue;
            }
            for (var row : prices) {
                var observed = parseDate(row.path("date"));
                if (observed != null && !observed.isAfter(clock.instant())) {
                    addQuote(quotes, product, row, observed);
                }
            }
        }
        return List.copyOf(quotes);
    }

    private void addLink(List<Quote> quotes, JsonNode hit, Instant updated) {
        quotes.add(new Quote(hit.path("name").asText(""), hit.path("store").asText(""),
                hit.path("size").asText(""), null, hit.path("link").asText(""), updated, false));
    }

    private void addQuote(List<Quote> quotes, JsonNode product, JsonNode row, Instant observed) {
        String name = product.path("name").asText("").strip();
        String store = row.path("store").asText("").strip();
        if (name.isEmpty() || store.isEmpty()) return;
        boolean stale = observed.isBefore(clock.instant().minus(MAX_AGE));
        JsonNode price = row.path("price");
        if (!stale && (!price.isNumber() || price.decimalValue().signum() <= 0)) return;
        quotes.add(new Quote(name, store, row.path("size").asText(product.path("size").asText("")),
                stale ? null : price.decimalValue(), row.path("link").asText(""), observed,
                !stale && row.path("discounted").asBoolean(false)));
    }

    private static Instant parseDate(JsonNode field) {
        try {
            return Instant.parse(field.asText(""));
        } catch (DateTimeException ignored) {
            return null;
        }
    }

    private JsonNode fetch(String template, String value) {
        pace();
        var body = client.get().uri(template, value).retrieve().body(JsonNode.class);
        if (body == null || !body.path("ok").asBoolean() || !body.path("data").isObject()) {
            throw new IllegalStateException("Invalid grocery provider response");
        }
        return body.path("data");
    }

    // Share the provider's request budget across households, without holding the lock during I/O.
    private synchronized void pace() {
        long wait = nextRequest - System.nanoTime();
        if (wait > 0) {
            try {
                TimeUnit.NANOSECONDS.sleep(wait);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException("Grocery lookup interrupted", e);
            }
        }
        nextRequest = System.nanoTime() + intervalNanos;
    }
}
