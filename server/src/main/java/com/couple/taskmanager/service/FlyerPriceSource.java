package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;

/** Optional server-region FlyerKit catalogue. No list data goes to Flipp. */
@Service
public class FlyerPriceSource {
    public record Entry(String name, String store, BigDecimal price, String link, String terms,
                        Instant start, Instant end) {}
    private record Edition(Instant refreshed, List<Entry> entries) {}
    private final Map<String, Edition> editions = new ConcurrentHashMap<>();
    private final ScheduledExecutorService worker = Executors.newSingleThreadScheduledExecutor();
    private final RestClient client;
    private final String token, postal, merchants, region;

    public FlyerPriceSource(@Value("${shopping.flipp.token:}") String token,
                             @Value("${shopping.flipp.postal:}") String postal,
                             @Value("${shopping.flipp.merchants:}") String merchants,
                             @Value("${shopping.flipp.region:}") String region) {
        this.token = token;
        this.postal = postal;
        this.merchants = merchants;
        this.region = region;
        var factory = new SimpleClientHttpRequestFactory();
        factory.setConnectTimeout(2500);
        factory.setReadTimeout(4000);
        client = RestClient.builder().baseUrl("https://api.flipp.com/flyerkit/v3.0")
                .requestFactory(factory).build();
    }

    public boolean covers(String code) { return postal.replace(" ", "").equalsIgnoreCase(code); }
    public String region() { return region; }

    @PostConstruct
    void start() {
        if (!token.isBlank() && !postal.isBlank() && !region.isBlank() && !merchants.isBlank())
            worker.scheduleWithFixedDelay(this::refresh, 0, 60, TimeUnit.MINUTES);
    }

    @PreDestroy
    void stop() { worker.shutdownNow(); }

    private void refresh() {
        for (String merchant : merchants.split(",")) {
            var parts = merchant.trim().split("=", 2);
            if (parts.length != 2 || !parts[1].matches("[a-zA-Z0-9_-]+")) continue;
            String store = parts[0].strip().toLowerCase(Locale.ROOT);
            try {
                var publications = client.get().uri("/publications/{merchant}?locale=fr-CA&postal_code={postal}&access_token={token}",
                        parts[1], postal, token).retrieve().body(JsonNode.class);
                if (publications == null || !publications.isArray()) continue;
                var entries = new ArrayList<Entry>();
                for (var pub : publications) {
                    var start = date(pub, "valid_from", null);
                    var end = date(pub, "valid_to", null);
                    var now = Instant.now();
                    if (start == null || end == null || now.isBefore(start) || !now.isBefore(end)
                            || !pub.path("id").canConvertToLong()) continue;
                    var products = client.get().uri("/publication/{id}/products?display_type=1&access_token={token}",
                            pub.get("id").asLong(), token).retrieve().body(JsonNode.class);
                    entries.addAll(parse(store, start, end, products));
                }
                editions.put(store, new Edition(Instant.now(), List.copyOf(entries)));
            } catch (RuntimeException ex) {
                // Avoid logging request URLs containing the provider token.
                LoggerFactory.getLogger(getClass()).warn("Flyer refresh unavailable for {}", store);
            }
        }
    }

    private static Instant date(JsonNode node, String field, Instant fallback) {
        if (!node.hasNonNull(field)) return fallback;
        try {
            String raw = node.get(field).asText();
            if (raw.length() != 10) return Instant.parse(raw);
            // FlyerKit may give an inclusive calendar date instead of a timestamp.
            var day = LocalDate.parse(raw);
            var zone = ZoneId.of("America/Toronto");
            return "valid_to".equals(field) ? day.plusDays(1).atStartOfDay(zone).toInstant().minusMillis(1)
                    : day.atStartOfDay(zone).toInstant();
        }
        catch (DateTimeException ignored) { return null; }
    }

    static List<Entry> parse(String store, Instant from, Instant to, JsonNode products) {
        if (products == null || !products.isArray()) throw new IllegalArgumentException("Invalid flyer");
        var entries = new ArrayList<Entry>();
        for (var item : products) {
            var start = date(item, "valid_from", from);
            var end = date(item, "valid_to", to);
            if (start == null || end == null || !item.path("current_price").isNumber()
                    || !item.path("current_price_range").asText("").isBlank()) continue;
            String terms = String.join(" ", item.path("pre_price_text").asText(""),
                    item.path("price_text").asText(""), item.path("post_price_text").asText(""),
                    item.path("sale_story").asText(""), item.path("description").asText("")).strip();
            entries.add(new Entry(item.path("name").asText(""), store, item.get("current_price").decimalValue(),
                    item.path("web_url").asText(""), terms, start.isBefore(from) ? from : start, end.isAfter(to) ? to : end));
        }
        return entries;
    }

    public List<Entry> active(Instant now) {
        return editions.values().stream().filter(e -> e.refreshed().isAfter(now.minus(Duration.ofHours(6))))
                .flatMap(e -> e.entries().stream())
                .filter(e -> !now.isBefore(e.start()) && now.isBefore(e.end())).toList();
    }
}
