package com.couple.taskmanager.service;

import com.couple.taskmanager.model.GroceryPreferences;
import com.couple.taskmanager.service.GroceryPriceService.Offer;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.annotation.PreDestroy;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;

import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Function;

@Service
public class ReefPriceSource {
    public record Product(String brand, String image, String upc, String branchId, BigDecimal regularPrice) {}
    public record Branch(String store, String id, String label) {}
    public record Batch<T>(List<T> items, String status) {}
    private record CacheEntry(Instant expires, JsonNode data) {}
    private static final ZoneId ZONE = ZoneId.of("America/Toronto");
    private static final Map<String,String> ENGINES = Map.of(
            "maxi","maxi", "iga","iga-qc", "metro","metro-ca", "superc","super-c");
    private final Map<String,CacheEntry> cache = new LinkedHashMap<>();
    private final ConcurrentMap<String,CompletableFuture<JsonNode>> pending = new ConcurrentHashMap<>();
    private final ExecutorService pool = Executors.newVirtualThreadPerTaskExecutor();
    private final Semaphore slots = new Semaphore(8);
    private final RestClient client;
    private final GroceryBudget budget;
    private final Clock clock;
    private static class LimitReached extends RuntimeException {}

    @Autowired
    public ReefPriceSource(@Value("${shopping.reef.key:${REEF_API_KEY:}}") String key, GroceryBudget budget) {
        this(key.isBlank() ? null : buildClient(key), budget, Clock.systemUTC());
    }

    ReefPriceSource(RestClient client, GroceryBudget budget, Clock clock) {
        this.client = client;
        this.budget = budget;
        this.clock = clock;
    }

    private static RestClient buildClient(String key) {
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(2)).build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofSeconds(7));
        return RestClient.builder().baseUrl("https://api.reefapi.com")
                .defaultHeader("x-api-key", key).requestFactory(factory).build();
    }

    @PreDestroy
    void close() { pool.shutdownNow(); }

    public Batch<Branch> branches(String area) {
        String term = area == null ? "" : area.strip();
        if (term.matches("(?i)[ghj]\\d[a-z](?: ?\\d[a-z]\\d)?")) term = term.substring(0,3).toUpperCase(Locale.ROOT);
        else if (!term.matches("[\\p{L} .’'-]{2,55}")) throw new IllegalArgumentException("Ville ou code postal requis");
        final String location = term;
        return parallel(ENGINES.keySet(), store -> {
            String param = Character.isDigit(location.charAt(1)) ? "postal_code" : store.equals("iga") ? "query" : "city";
            var data = request(store, "stores", Map.of(param, location, "limit", 30));
            JsonNode rows = data.isArray() ? data : data.has("stores") ? data.get("stores") : data.path("results");
            if (!rows.isArray()) throw new IllegalStateException("Invalid store list");
            List<Branch> result = new ArrayList<>();
            for (var row : rows) {
                String id = row.path("store_id").asText("");
                if (!id.matches("[0-9]{1,8}")) continue;
                if (store.equals("iga") && id.length() < 4) id = "0".repeat(4-id.length()) + id;
                var name = row.path("name").asText(row.path("store_name").asText(""));
                String address = row.path("address").asText(row.path("store_address").asText(""));
                result.add(new Branch(store, id, (name + " " + address + " " + row.path("city").asText("")).strip()));
            }
            return result;
        });
    }

    public Batch<Offer> lookup(String query, GroceryPreferences prefs) {
        var branches = prefs.branches();
        return parallel(branches.keySet(), store -> {
            var params = new TreeMap<String,Object>();
            params.put("query", query.toLowerCase(Locale.ROOT));
            params.put("store_id", branches.get(store));
            if (store.equals("iga")) params.put("language", "fr");
            var response = request(store, "search", params);
            return parse(response, store, branches.get(store), query, clock.instant());
        });
    }

    private <T> Batch<T> parallel(Set<String> stores, Function<String,List<T>> action) {
        if (client == null) return new Batch<>(List.of(), "disabled");
        if (stores.isEmpty()) return new Batch<>(List.of(), "setup");
        var jobs = stores.stream().sorted().map(store -> CompletableFuture.supplyAsync(
                () -> action.apply(store), pool).orTimeout(9, TimeUnit.SECONDS)).toList();
        String status = "ok";
        List<T> rows = new ArrayList<>();
        for (var job : jobs) {
            try { rows.addAll(job.join()); }
            catch (CompletionException e) {
                if (e.getCause() instanceof Error failure) throw failure;
                if (e.getCause() instanceof LimitReached) status = "limit";
                else if (!status.equals("limit")) status = "partial";
            }
        }
        return new Batch<>(List.copyOf(rows), status);
    }

    private JsonNode request(String store, String action, Map<String,Object> params) {
        String path = "/" + ENGINES.get(store) + "/v1/" + action;
        String key = path + new TreeMap<>(params);
        var task = new CompletableFuture<JsonNode>();
        var inProgress = pending.putIfAbsent(key, task);
        if (inProgress != null) return inProgress.join();
        try {
            synchronized (cache) {
                var hit = cache.get(key);
                if (hit != null && hit.expires.isAfter(clock.instant())) {
                    task.complete(hit.data);
                    return hit.data;
                }
            }
            if (!slots.tryAcquire()) throw new IllegalStateException("Busy");
            try {
                int cost = action.equals("stores") ? (store.equals("iga") ? 1 : 2)
                        : (store.equals("maxi") || store.equals("iga") ? 2 : 3);
                if (!budget.reserve(cost)) throw new LimitReached();
                var body = client.post().uri(path).contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                        .accept(org.springframework.http.MediaType.APPLICATION_JSON).body(params).retrieve().body(JsonNode.class);
                if (body == null || !body.path("ok").asBoolean() || !body.hasNonNull("data"))
                    throw new IllegalStateException("No provider data");
                JsonNode data = body.get("data");
                Instant now = clock.instant();
                if (action.equals("search")) {
                    if (!data.path("results").isArray()) throw new IllegalStateException("Invalid search");
                    if (!data.hasNonNull("fetched_at")) ((com.fasterxml.jackson.databind.node.ObjectNode)data)
                            .put("fetched_at", body.path("meta").path("fetched_at").asText(now.toString()));
                }
                var expiry = now.atZone(ZONE).toLocalDate().plusDays(1).atStartOfDay(ZONE).toInstant();
                synchronized (cache) {
                    if (cache.size() >= 128) cache.remove(cache.keySet().iterator().next());
                    cache.put(key, new CacheEntry(expiry, data));
                }
                task.complete(data);
                return data;
            } finally { slots.release(); }
        } catch (RuntimeException e) {
            task.completeExceptionally(e);
            throw e;
        } finally { pending.remove(key, task); }
    }

    static List<Offer> parse(JsonNode data, String store, String id, String query, Instant now) {
        if (!id.equals(data.path("store_id").asText()) || data.path("store_defaulted").asBoolean()
                || !data.path("store_confirmed").asBoolean(true))
            throw new IllegalStateException("Store mismatch");
        Instant observed = Instant.parse(data.path("fetched_at").asText());
        if (observed.isAfter(now.plusSeconds(60)) || observed.isBefore(now.minus(Duration.ofDays(1))))
            throw new IllegalStateException("Old observation");
        if (observed.isAfter(now)) observed = now;
        var offers = new LinkedHashMap<String, Offer>();
        for (var row : data.path("results")) {
            String title = row.path("title").asText("").strip();
            String brand = row.path("brand").asText("").strip();
            String url = row.path("url").asText("");
            if (row.path("sponsored").asBoolean() || row.path("inactive").asBoolean()
                    || !row.path("in_stock").asBoolean(true)
                    || Set.of("out_of_stock","unavailable").contains(row.path("stock_status").asText(""))
                    || !id.equals(row.path("store_id").asText(id))
                    || !"CAD".equals(row.path("currency").asText()) || !row.path("price").isNumber()
                    || !GroceryPriceService.productLink(store, url) || title.isEmpty()) continue;
            String size = row.path("package_size").asText("");
            if (!GroceryPriceService.matches(query, title + " " + brand + " " + size)) continue;
            var price = row.get("price").decimalValue();
            if (price.signum() <= 0) continue;
            var normal = row.hasNonNull("regular_price") ? row.get("regular_price") : row.path("original_price");
            BigDecimal regular = normal.isNumber() && normal.decimalValue().compareTo(price) > 0
                    ? normal.decimalValue() : null;
            Instant end = null;
            String until = row.path("sale_valid_to").asText(row.path("deal").path("expires").asText(""));
            String from = row.path("sale_valid_from").asText("");
            try {
                if (!from.isBlank() && LocalDate.parse(from.substring(0,10)).isAfter(now.atZone(ZONE).toLocalDate())) continue;
                if (!until.isBlank()) {
                    end = LocalDate.parse(until.substring(0,10)).plusDays(1).atStartOfDay(ZONE).toInstant().minusMillis(1);
                    if (!now.isBefore(end)) continue;
                }
            } catch (DateTimeException | IndexOutOfBoundsException e) { continue; }
            String terms = "";
            if (row.path("price_basis").asText("").equals("per_kg")) terms = "/kg";
            else if (row.path("price_is_estimate").asBoolean() || row.path("price_basis").asText("").equals("estimated_item"))
                terms = "Prix estimé";
            if (row.path("package_count").asInt(1) > 1) terms += " Emballage multiple";
            if (row.path("sale_requires_loyalty_card").asBoolean() || row.hasNonNull("multi_buy"))
                terms += " Conditions en magasin";
            String upc = row.path("upcs").path(0).asText("");
            if (store.equals("metro") || store.equals("superc")) upc = row.path("product_id").asText("");
            if (!upc.matches("[0-9]{12,14}")) upc = "";
            String branch = data.path("store_name").asText("");
            var product = new Product(brand, image(row.path("image").asText("")), upc, id, regular);
            offers.putIfAbsent(url, new Offer(title, store, size, price, url, observed, end, terms.strip(),
                    branch.isBlank() ? "Succursale " + id : branch, product));

        }
        return offers.values().stream().sorted(Comparator.comparing(Offer::price)).limit(24).toList();
    }

    private static String image(String url) {
        try {
            var uri = URI.create(url);
            String host = uri.getHost();
            if ("https".equals(uri.getScheme()) && host != null && uri.getUserInfo() == null && uri.getPort() == -1
                    && Set.of("product-images.metro.ca","digital.loblaws.ca","media.sobeys.com").contains(host)) return url;
        } catch (IllegalArgumentException ignored) {}
        return "";
    }
}
