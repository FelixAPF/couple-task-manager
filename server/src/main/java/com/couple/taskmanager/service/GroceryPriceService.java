package com.couple.taskmanager.service;

import com.couple.taskmanager.model.GroceryPreferences;
import com.couple.taskmanager.utils.GroceryNameNormalizer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.net.URI;
import java.time.*;
import java.util.*;
import java.util.concurrent.Semaphore;
import java.util.regex.Pattern;

@Service
public class GroceryPriceService {
    public record Offer(String name, String store, String size, BigDecimal price, String link,
                        Instant observedAt, Instant validTo, String terms, String region, ReefPriceSource.Product product) {
        public Offer(String name, String store, String size, BigDecimal price, String link, Instant observedAt,
                     Instant validTo, String terms, String region) {
            this(name, store, size, price, link, observedAt, validTo, terms, region, null);
        }
    }
    public record Result(List<Offer> offers, boolean unavailable, String reefStatus) {}
    private record Cached(Instant until, List<Offer> offers) {}
    private final Map<String, Cached> cache = new LinkedHashMap<>();
    private final Semaphore requests = new Semaphore(2);
    private final ReefPriceSource reef;
    private final EpiceriesPriceSource catalog;
    private final FlyerPriceSource flyers;
    private final BackflippPriceSource backflipp;

    public GroceryPriceService(EpiceriesPriceSource catalog, FlyerPriceSource flyers) {
        this(catalog, flyers, null);
    }

    public GroceryPriceService(EpiceriesPriceSource catalog, FlyerPriceSource flyers, BackflippPriceSource backflipp) {
        this(catalog, flyers, backflipp, null);
    }

    @Autowired
    public GroceryPriceService(EpiceriesPriceSource catalog, FlyerPriceSource flyers,
                               BackflippPriceSource backflipp, ReefPriceSource reef) {
        this.reef = reef;
        this.catalog = catalog;
        this.flyers = flyers;
        this.backflipp = backflipp;
    }

    private List<Offer> lookupLiveOffers(String query, Instant now, String postal) {
        var key = postal + "|" + query.toLowerCase(Locale.ROOT);
        synchronized (cache) {
            var hit = cache.get(key);
            if (hit != null && hit.until.isAfter(now)) return hit.offers;
        }
        if (!requests.tryAcquire()) throw new IllegalStateException("Price lookup busy");
        try {
            List<Offer> resolved = new ArrayList<>();
            boolean anySourceSucceeded = false;

            if (backflipp != null) {
                try {
                    for (var bf : postal.isEmpty() ? backflipp.lookup(query) : backflipp.lookup(query, postal)) {
                        if (bf.start().isAfter(now) || !bf.end().isAfter(now)) continue;
                        resolved.add(new Offer(bf.name(), bf.store(), bf.size(), bf.price(), bf.link(),
                                bf.start(), bf.end(), bf.terms(), bf.region()));
                    }
                    anySourceSucceeded = true;
                } catch (RuntimeException ignored) {
                    // Fall back to Epiceries catalog if configured or cached
                }
            }

            if (resolved.isEmpty()) {
                var quotes = catalog.lookup(query);
                for (var q : quotes) {
                    if (q.observedAt() == null || q.observedAt().isAfter(now)) continue;
                    var price = q.observedAt().isBefore(now.minus(Duration.ofDays(7))) ? null : q.price();
                    resolved.add(new Offer(q.name(), q.store(), q.size(), price, q.link(),
                            q.observedAt(), null, "", ""));
                }
                anySourceSucceeded = true;
            }

            if (!anySourceSucceeded) {
                throw new IllegalStateException("No grocery price source available");
            }

            List<Offer> immutable = List.copyOf(resolved);
            synchronized (cache) {
                if (cache.size() >= 200) cache.remove(cache.keySet().iterator().next());
                cache.put(key, new Cached(now.plusSeconds(900), immutable));
            }
            return immutable;
        } finally {
            requests.release();
        }
    }

    public Result compare(String input) { return compare(input, null); }

    public Result compare(String input, GroceryPreferences settings) {
        var prefs = settings == null ? new GroceryPreferences() : settings;
        String postal = Objects.toString(prefs.getPostal(), "");
        var branches = prefs.branches();
        String query = GroceryNameNormalizer.cleanDisplayName(input);
        if (query.length() < 2 || query.length() > 90) return new Result(List.of(), false, "empty");
        Instant now = Instant.now();
        var matches = new LinkedHashMap<String, Offer>();
        String status = "disabled";
        if (reef != null) {
            var prices = reef.lookup(query, prefs);
            status = prices.status();
            for (var offer : prices.items()) add(matches, query, offer);
        }
        var covered = new HashSet<String>();
        for (var row : matches.values()) covered.add(row.store());
        List<Offer> liveOffers;
        boolean unavailable = false;
        try {
            liveOffers = matches.isEmpty() || !covered.containsAll(branches.keySet()) ? lookupLiveOffers(query, now, postal) : List.of();
        } catch (RuntimeException ex) {
            unavailable = true;
            // A provider outage must not make a previously seen product unreachable.
            synchronized (cache) {
                var previous = cache.get(postal + "|" + query.toLowerCase(Locale.ROOT));
                liveOffers = previous != null && previous.until.isAfter(now.minus(Duration.ofDays(1)))
                        ? previous.offers : List.of();
            }
        }
        now = Instant.now();
        for (var item : flyers.active(now)) {
            if (covered.contains(item.store()) || (!postal.isEmpty() && !flyers.covers(postal))) continue;
            if (item.price().signum() <= 0) continue;
            add(matches, query, new Offer(item.name(), item.store(), "", item.price(), item.link(),
                    null, item.end(), item.terms(), flyers.region()));
        }
        for (var offer : liveOffers) {
            if (covered.contains(offer.store())) continue;
            var sanitized = unavailable && offer.validTo() == null
                    ? new Offer(offer.name(), offer.store(), offer.size(), null, offer.link(),
                    offer.observedAt(), null, offer.terms(), offer.region())
                    : offer;
            add(matches, query, sanitized);
        }
        if (!branches.isEmpty()) matches.values().removeIf(o -> !branches.containsKey(o.store()));
        return new Result(List.copyOf(matches.values()), unavailable && covered.isEmpty(), status);
    }

    private static void add(Map<String, Offer> matches, String query, Offer item) {
        boolean validLink = productLink(item.store(), item.link())
                || (item.validTo() != null && flippFlyerLink(item.link()));
        if (item.validTo() != null && !item.validTo().isAfter(Instant.now())) return;
        if (validLink && (item.product() != null || matches(query, item.name())))
            matches.putIfAbsent(item.link(), item);
    }

    static boolean flippFlyerLink(String link) {
        if (link == null) return false;
        try {
            var uri = URI.create(link);
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                    || uri.getPort() != -1) return false;
            String host = uri.getHost().toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
            String path = uri.getPath().toLowerCase(Locale.ROOT);
            return host.equals("flipp.com") && path.startsWith("/fr-ca/flyer/");
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }

    private static final Pattern UNRELATED = Pattern.compile(
            "\\b(body wash|ice cream|karite|nettoyant|savon|shampoing|croquette|friture|bonbon|mochi|caramel|biscuit|granola|chocolat|pate|soupe|sauce|pane|pizza|dessert|creme glacee|arachide|amande|coco|tartinade|gaufre|poudre|aromatise)\\b");

    private static final Map<String,String> LABELS = Map.ofEntries(
            Map.entry("soap","savon"), Map.entry("butter","beurre"), Map.entry("salted","sale"), Map.entry("unsalted","non sale"),
            Map.entry("milk","lait"), Map.entry("egg","oeuf"), Map.entry("chicken","poulet"),
            Map.entry("breast","poitrine"), Map.entry("ground","hache"), Map.entry("beef","boeuf"),
            Map.entry("cheese","fromage"), Map.entry("bread","pain"), Map.entry("apple","pomme"),
            Map.entry("banana","banane"), Map.entry("peanut","arachide"), Map.entry("almond","amande"),
            Map.entry("yogurt","yogourt"), Map.entry("yoghourt","yogourt"), Map.entry("flour","farine"),
            Map.entry("sugar","sucre"), Map.entry("juice","jus"), Map.entry("rice","riz"),
            Map.entry("coffee","cafe"), Map.entry("cream","creme"), Map.entry("chocolate","chocolat"),
            Map.entry("nugget","croquette"), Map.entry("breaded","pane"), Map.entry("cookie","biscuit"),
            Map.entry("pasta","pate"), Map.entry("soup","soupe"), Map.entry("coconut","coco"),
            Map.entry("shampoo","shampoing"), Map.entry("shea","karite"), Map.entry("spread","tartinade")
    );

    private static String words(String value) {
        String cleaned = GroceryNameNormalizer.toNormalizedKey(value).replaceAll("[^a-z0-9]+", " ").strip()
                .replaceAll("([a-z]{3,})s(?= |$)", "$1");
        cleaned = cleaned.replace("ice cream", "creme glacee");
        return Arrays.stream(cleaned.split(" ")).filter(t -> !Set.of("de","du","des","d","au","aux","a","la","le","l").contains(t))
                .map(t -> LABELS.getOrDefault(t,t)).collect(java.util.stream.Collectors.joining(" "));
    }

    static boolean matches(String query, String name) {
        var wanted = Arrays.asList(words(query).split(" "));
        String normalized = words(name);
        var actual = Arrays.asList(normalized.split(" "));
        if (wanted.contains("") || !actual.containsAll(wanted)) return false;
        if (wanted.contains("sale") && normalized.contains("non sale") && !wanted.contains("non")) return false;
        var unrelated = UNRELATED.matcher(normalized);
        while (unrelated.find()) {
            if (!wanted.containsAll(Arrays.asList(unrelated.group().split(" ")))) return false;
        }
        return true;
    }

    static boolean productLink(String store, String link) {
        if (link == null) return false;
        try {
            var uri = URI.create(link);
            if (!"https".equals(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                    || uri.getPort() != -1) return false;
            String host = uri.getHost().toLowerCase(Locale.ROOT).replaceFirst("^www\\.", "");
            String path = uri.getPath().toLowerCase(Locale.ROOT);
            return switch (store) {
                case "maxi", "provigo", "metro", "superc" -> host.equals(store + ".ca") && path.matches(".*/p/[^/]+/?");
                case "iga" -> Set.of("iga.ca", "iga.net", "commerce.iga.net").contains(host)
                        && path.matches(".*/(produits|produit|product|products)/.+");
                case "walmart" -> host.equals("walmart.ca") && path.contains("/ip/");
                default -> false;
            };
        } catch (IllegalArgumentException ex) {
            return false;
        }
    }
}
