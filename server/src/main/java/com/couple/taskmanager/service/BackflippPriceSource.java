package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.JsonNode;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.net.http.HttpClient;
import java.time.*;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Queries Flipp's regional flyer backend (no commercial API token required)
 * for live Québec circular prices across Maxi, Super C, Metro, IGA, Provigo, and Walmart.
 */
@Service
public class BackflippPriceSource {

    public record Entry(
            String name,
            String store,
            String size,
            BigDecimal price,
            String link,
            Instant start,
            Instant end,
            String terms,
            String region
    ) {}

    private static final Logger log = LoggerFactory.getLogger(BackflippPriceSource.class);
    private static final String BASE_URL = "https://backflipp.wishabi.com/flipp";
    private static final ZoneId QUEBEC_ZONE = ZoneId.of("America/Toronto");
    private static final DateTimeFormatter SHORT_FR_DATE = DateTimeFormatter.ofPattern("d MMM", Locale.FRENCH);
    private static final Pattern SINGLE_SIZE_PATTERN =
            Pattern.compile("(?<![\\d.,-])(\\d+(?:[.,]\\d+)?)\\s*(kg|g|ml|l)\\b(?!\\s*[-–])", Pattern.CASE_INSENSITIVE);
    private static final Pattern PER_UNIT_DESC_PATTERN =
            Pattern.compile("\\d+(?:[.,]\\d+)?\\s*\\$?\\s*/\\s*(kg|lb)\\b", Pattern.CASE_INSENSITIVE);
    private static final int MAX_CANDIDATES = 12;
    private static final int MAX_DETAIL_FETCHES = 8;
    private static final int MAX_PER_STORE = 3;

    private final RestClient client;
    private final Clock clock;
    private final String postal;
    private final String region;

    @Autowired
    public BackflippPriceSource(
            @Value("${shopping.backflipp.postal:${SHOPPING_FLIPP_POSTAL:J5M1A1}}") String postal,
            @Value("${shopping.backflipp.region:${SHOPPING_FLIPP_REGION:Québec}}") String region) {
        this(buildClient(), Clock.systemUTC(), postal, region);
    }

    BackflippPriceSource(RestClient client, Clock clock, String postal, String region) {
        this.client = client;
        this.clock = clock;
        this.postal = (postal == null || postal.isBlank()) ? "J5M1A1" : postal.replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
        this.region = (region == null || region.isBlank()) ? "Québec" : region.strip();
    }

    private static RestClient buildClient() {
        var http = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(2500))
                .followRedirects(HttpClient.Redirect.NORMAL)
                .build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofMillis(4500));
        return RestClient.builder()
                .baseUrl(BASE_URL)
                .requestFactory(factory)
                .defaultHeader("Accept", "application/json")
                .defaultHeader("User-Agent", "Mozilla/5.0 (compatible; CoupleTaskManager/1.0)")
                .build();
    }

    public List<Entry> lookup(String query, String householdPostal) {
        if (householdPostal == null || householdPostal.isBlank()) return lookup(query);
        return new BackflippPriceSource(client, clock, householdPostal, householdPostal.substring(0, 3)).lookup(query);
    }

    public List<Entry> lookup(String query) {
        if (query == null || query.strip().length() < 2) return List.of();
        JsonNode searchJson = client.get()
                .uri("/items/search?locale=fr&postal_code={postal}&q={q}", postal, query.strip())
                .retrieve()
                .body(JsonNode.class);

        if (searchJson == null || !searchJson.path("items").isArray()) {
            throw new IllegalStateException("Invalid Backflipp search response");
        }

        Instant now = clock.instant();
        List<Candidate> filtered = filterCandidates(query.strip(), searchJson.path("items"), now);
        if (filtered.isEmpty()) return List.of();

        long deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(3500);
        List<Entry> results = new ArrayList<>();
        int detailsFetched = 0;

        for (Candidate cand : filtered) {
            JsonNode detail = null;
            if (cand.id > 0 && detailsFetched < MAX_DETAIL_FETCHES && System.nanoTime() < deadline) {
                try {
                    JsonNode wrapper = client.get()
                            .uri("/items/{id}?locale=fr&postal_code={postal}", cand.id, postal)
                            .retrieve()
                            .body(JsonNode.class);
                    if (wrapper != null && wrapper.path("item").isObject()) {
                        detail = wrapper.path("item");
                    }
                    detailsFetched++;
                } catch (RuntimeException ex) {
                    log.debug("Backflipp detail lookup skipped for item {}", cand.id);
                }
            }
            Entry entry = toEntry(cand, detail, now);
            if (entry != null) {
                results.add(entry);
            }
        }
        return List.copyOf(results);
    }

    private record Candidate(long id, long flyerId, String store, String name, BigDecimal price,
                             String prePrice, String postPrice, String saleStory,
                             Instant start, Instant end) {}

    private List<Candidate> filterCandidates(String query, JsonNode items, Instant now) {
        Map<String, Integer> perStoreCounts = new HashMap<>();
        Set<String> seenKeys = new HashSet<>();
        List<Candidate> selected = new ArrayList<>();

        for (JsonNode item : items) {
            String store = normalizeStore(item.path("merchant_name").asText(""));
            if (store == null) continue;

            BigDecimal price = parsePrice(item.path("current_price"));
            if (price == null || price.signum() <= 0) continue;

            String name = item.path("name").asText("").strip();
            if (name.isEmpty() || !GroceryPriceService.matches(query, name)) continue;

            Instant start = parseInstant(item.path("valid_from"));
            Instant end = parseInstant(item.path("valid_to"));
            if (end == null || !end.isAfter(now)) continue;

            String dedupKey = store + "|" + name.toLowerCase(Locale.ROOT) + "|" + price;
            if (!seenKeys.add(dedupKey)) continue;

            int storeCount = perStoreCounts.getOrDefault(store, 0);
            if (storeCount >= MAX_PER_STORE) continue;
            perStoreCounts.put(store, storeCount + 1);

            selected.add(new Candidate(
                    item.path("id").asLong(0),
                    item.path("flyer_id").asLong(0),
                    store,
                    name,
                    price,
                    textOrEmpty(item.path("pre_price_text")),
                    textOrEmpty(item.path("post_price_text")),
                    textOrEmpty(item.path("sale_story")),
                    start,
                    end
            ));

            if (selected.size() >= MAX_CANDIDATES) break;
        }
        return selected;
    }

    private Entry toEntry(Candidate cand, JsonNode detail, Instant now) {
        String description = detail != null ? textOrEmpty(detail.path("description")) : "";
        String prePrice = detail != null && !textOrEmpty(detail.path("pre_price_text")).isEmpty()
                ? textOrEmpty(detail.path("pre_price_text")) : cand.prePrice;
        String postPrice = detail != null && !textOrEmpty(detail.path("post_price_text")).isEmpty()
                ? textOrEmpty(detail.path("post_price_text")) : cand.postPrice;
        String priceText = detail != null ? textOrEmpty(detail.path("price_text")) : "";
        String saleStory = detail != null && !textOrEmpty(detail.path("sale_story")).isEmpty()
                ? textOrEmpty(detail.path("sale_story")) : cand.saleStory;

        String ttmUrl = detail != null ? textOrEmpty(detail.path("ttm_url")) : "";
        String link = resolveLink(cand.store, cand.flyerId, cand.id, ttmUrl);
        if (link == null) return null;

        String size = extractSize(cand.name, description);
        String terms = buildTerms(prePrice, postPrice, priceText, saleStory, description);
        String regionLabel = formatRegion(cand.start, now);

        return new Entry(
                cand.name,
                cand.store,
                size,
                cand.price,
                link,
                cand.start != null ? cand.start : now,
                cand.end,
                terms,
                regionLabel
        );
    }

    private String formatRegion(Instant start, Instant now) {
        if (start != null && start.isAfter(now)) {
            LocalDate startDate = start.atZone(QUEBEC_ZONE).toLocalDate();
            return region + " · Dès le " + startDate.format(SHORT_FR_DATE);
        }
        return region;
    }

    static String normalizeStore(String merchantName) {
        if (merchantName == null || merchantName.isBlank()) return null;
        String lower = merchantName.toLowerCase(Locale.ROOT).trim();
        if (lower.startsWith("maxi")) return "maxi";
        if (lower.startsWith("super c")) return "superc";
        if (lower.startsWith("metro")) return "metro";
        if (lower.equals("iga") || lower.startsWith("iga ")) return "iga";
        if (lower.startsWith("provigo")) return "provigo";
        if (lower.startsWith("walmart")) return "walmart";
        return null;
    }

    static String resolveLink(String store, long flyerId, long itemId, String ttmUrl) {
        if (ttmUrl != null && !ttmUrl.isBlank() && GroceryPriceService.productLink(store, ttmUrl)) {
            return ttmUrl.strip();
        }
        if (flyerId > 0 && itemId > 0) {
            return "https://flipp.com/fr-ca/flyer/" + flyerId + "?item_id=" + itemId;
        }
        return null;
    }

    static String extractSize(String name, String description) {
        String matchFromName = matchSingleSize(name);
        if (!matchFromName.isEmpty()) return matchFromName;
        // Guard against descriptions listing ranges like "150-220 g" or unrelated alternate products
        if (description != null && !description.contains("-") && !PER_UNIT_DESC_PATTERN.matcher(description).find()) {
            return matchSingleSize(description);
        }
        return "";
    }

    private static String matchSingleSize(String text) {
        if (text == null || text.isBlank()) return "";
        Matcher m = SINGLE_SIZE_PATTERN.matcher(text);
        if (!m.find()) return "";
        String first = m.group(1) + " " + m.group(2).toLowerCase(Locale.ROOT);
        // If multiple distinct sizes appear in one flyer block, avoid picking an arbitrary one
        if (m.find()) return "";
        return first;
    }

    private static String buildTerms(String pre, String post, String priceText, String saleStory, String description) {
        if (!post.isBlank()) return post;
        if (!priceText.isBlank()) return priceText;
        if (!pre.isBlank()) return pre;
        if (!saleStory.isBlank()) return saleStory;
        return "";
    }

    private static BigDecimal parsePrice(JsonNode node) {
        if (node == null || node.isMissingNode() || node.isNull()) return null;
        if (node.isNumber()) return node.decimalValue();
        if (node.isTextual()) {
            try {
                return new BigDecimal(node.asText().replace(',', '.').replaceAll("[^0-9.]", ""));
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return null;
    }

    private static Instant parseInstant(JsonNode node) {
        if (node == null || !node.isTextual()) return null;
        try {
            return Instant.parse(node.asText());
        } catch (DateTimeException ignored) {
            return null;
        }
    }

    private static String textOrEmpty(JsonNode node) {
        return node != null && node.isTextual() ? node.asText().strip() : "";
    }
}
