package com.couple.taskmanager.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import reactor.core.publisher.Mono;
import reactor.netty.http.client.HttpClient;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.text.Normalizer;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

@Service
public class AnimeImportCatalogService {
    private static final Logger LOGGER = LoggerFactory.getLogger(AnimeImportCatalogService.class);
    private static final String ONE_PIECE = "one-piece";
    private static final String NARUTO = "naruto";
    private static final String BLEACH = "bleach";
    private static final String ONE_PIECE_API = "https://www.onepieceapi.com/api/";
    private static final String ONE_PIECE_DATA = "https://raw.githubusercontent.com/bluelliam-ops/one-piece-relational-etl/master/data/processed/";
    private static final String NARUTO_DATA = "https://raw.githubusercontent.com/sriniously/narutodb/master/src/data/characters.json";
    private static final String BLEACH_DATA = "https://raw.githubusercontent.com/ashishk1331/bleach-database/main/data/";
    private static final String SHIPPUDEN = "Naruto Shippūden";
    private static final Pattern NARUTO_EPISODE = Pattern.compile("^naruto(?: (shippuden))? episode #(\\d+)$");
    private static final Pattern BLEACH_EPISODE = Pattern.compile("^Episode #?(\\d+)$");
    private static final Set<String> ANIME_ONLY_ARCS = Set.of(
            "land-of-tea", "land-of-rice", "mizuki", "bikochu", "kurosuki", "gosunkugi",
            "cursed-warrior", "kaima", "buried-gold", "star-guard", "peddlers", "third-great-beast",
            "konoha-plans", "yakumo", "gantetsu", "menma", "suna-support", "guardian-shinobi",
            "three-tails", "six-tails", "locus-of-konoha", "boat", "power", "kakashi-anbu",
            "jiraiya-handbook", "childhood", "bount", "bount-assault", "amagai", "zanpakuto",
            "beast-swords", "invading-army");
    private static final int PAGE_SIZE = 100;
    private static final int MAX_PAGES = 25;
    private static final int MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
    private static final Duration CACHE_TTL = Duration.ofHours(12);
    private static final Duration RETRY_TTL = Duration.ofMinutes(2);

    private final ObjectMapper objectMapper;
    private final CatalogSource source;
    private final Map<String, List<ArcRange>> fixedArcs;
    private final Map<String, Profile> profiles;
    private final Map<String, CacheEntry> cache = new ConcurrentHashMap<>();
    private final Map<String, Object> locks = Map.of(ONE_PIECE, new Object(), NARUTO, new Object(), BLEACH, new Object());

    @Autowired
    public AnimeImportCatalogService(ObjectMapper objectMapper) {
        this(objectMapper, new HttpCatalogSource());
    }

    AnimeImportCatalogService(ObjectMapper objectMapper, CatalogSource source) {
        this.objectMapper = objectMapper;
        this.source = source;
        this.fixedArcs = readFixedArcs();
        this.profiles = readProfiles();
    }

    public record Catalog(List<Arc> arcs, List<Character> characters) {}
    public record Arc(String id, String name, String group, int start, int end) {}
    public record Character(String id, String name, List<String> aliases, List<String> images, List<String> arcIds,
                            String debutArcId, Integer episode, Boolean canon, String subtitle, String description,
                            int importance, String reason, Map<String,Integer> appearances) {}

    private record CacheEntry(Catalog catalog, Instant freshUntil) {}
    private record Interval(int start, int end) {
        boolean includes(Integer episode) {
            return episode != null && start <= episode && episode <= end;
        }
    }
    private record ArcRange(Arc arc, List<Interval> episodes, Interval chapters, boolean animeOnly) {
        boolean includes(Integer episode) {
            return episodes.stream().anyMatch(interval -> interval.includes(episode));
        }
    }
    private record Profile(int importance, String subtitle, String description, List<String> aliases) {}
    private record Appearances(Map<String,Integer> byArc, int episodes) {
        private static final Appearances EMPTY = new Appearances(Map.of(), 0);
    }

    public Catalog getCatalog(String series) {
        Object lock = locks.get(series);
        if (lock == null) {
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Catalogue de série introuvable");
        }

        synchronized (lock) {
            CacheEntry previous = cache.get(series);
            if (previous != null && Instant.now().isBefore(previous.freshUntil())) {
                return previous.catalog();
            }
            try {
                Catalog catalog = switch (series) {
                    case ONE_PIECE -> loadOnePiece();
                    case NARUTO -> loadNaruto();
                    case BLEACH -> loadBleach();
                    default -> throw new IllegalArgumentException("Unknown catalog");
                };
                if (catalog.characters().isEmpty()) {
                    throw new IOException("Catalog contained no characters");
                }
                cache.put(series, new CacheEntry(catalog, Instant.now().plus(CACHE_TTL)));
                return catalog;
            } catch (IOException ex) {
                LOGGER.warn("Could not refresh the {} anime import catalog", series, ex);
                if (previous != null) {
                    cache.put(series, new CacheEntry(previous.catalog(), Instant.now().plus(RETRY_TTL)));
                    return previous.catalog();
                }
                throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Le catalogue de la série est indisponible", ex);
            }
        }
    }

    private Catalog loadOnePiece() throws IOException {
        List<ArcRange> ranges = new ArrayList<>();
        for (JsonNode row : array(ONE_PIECE_API + "arcs?limit=100")) {
            Integer start = number(row.path("episode_start"));
            Integer end = number(row.path("episode_end"));
            String id = row.path("slug").asText("");
            String name = row.path("name").path("en").asText("");
            if (start == null || id.isBlank() || name.isBlank()) {
                continue;
            }

            Integer chapterStart = number(row.path("chapter_start"));
            Integer chapterEnd = number(row.path("chapter_end"));
            int actualEnd = end == null ? latestOnePieceEpisode(row.path("id").asText(""), start) : end;
            Arc arc = new Arc(id, name, row.path("saga").asText("One Piece"), start, actualEnd);
            ranges.add(new ArcRange(arc, List.of(new Interval(start, end == null ? Integer.MAX_VALUE : end)),
                    chapterStart == null ? null : new Interval(chapterStart, chapterEnd == null ? Integer.MAX_VALUE : chapterEnd),
                    "filler".equals(row.path("type").asText())));
        }
        if (ranges.isEmpty()) {
            throw new IOException("The One Piece API returned no episode ranges");
        }
        ranges.sort(Comparator.comparingInt(range -> range.arc().start()));

        Map<String, Appearances> appearances;
        try {
            appearances = loadOnePieceAppearances(ranges);
        } catch (IOException ex) {
            LOGGER.warn("One Piece episode appearances unavailable; using the confirmed debut arcs", ex);
            appearances = Map.of();
        }

        Map<String, Character> characters = new LinkedHashMap<>();
        for (int page = 1; page <= MAX_PAGES; page++) {
            JsonNode rows = array(ONE_PIECE_API + "characters?limit=" + PAGE_SIZE + "&page=" + page);
            int before = characters.size();
            for (JsonNode row : rows) {
                JsonNode names = row.path("name");
                String name = names.path("en").asText("");
                String id = row.path("id").asText("");
                if (name.isBlank() || id.isBlank() || characters.containsKey(id)) {
                    continue;
                }

                LinkedHashSet<String> aliases = new LinkedHashSet<>();
                aliases.addAll(strings(names.path("romaji")));
                aliases.addAll(strings(names.path("jp")));
                Profile profile = profile(ONE_PIECE, name);
                if (profile != null) {
                    aliases.addAll(profile.aliases());
                }
                Integer episode = number(row.path("first_episode"));
                Integer chapter = number(row.path("first_chapter"));
                ArcRange debut = onePieceDebut(ranges, episode, chapter);
                Appearances observed = appearances.getOrDefault(key(name), Appearances.EMPTY);
                if (observed.episodes() == 0) {
                    for (String alias : aliases) {
                        Appearances candidate = appearances.get(key(alias));
                        if (candidate != null) {
                            observed = candidate;
                            break;
                        }
                    }
                }
                Set<String> arcIds = new LinkedHashSet<>();
                if (debut != null) {
                    arcIds.add(debut.arc().id());
                }
                arcIds.addAll(observed.byArc().keySet());
                int importance = observed.episodes() >= 75 ? 4 : observed.episodes() >= 20 ? 3 : observed.episodes() >= 5 ? 2 : 1;
                String subtitle = observed.episodes() >= 20 ? "Figure récurrente de One Piece" : "Personnage de One Piece";
                String reason = observed.episodes() > 0 ? "Présences répertoriées dans " + observed.episodes()
                        + (observed.episodes() == 1 ? " épisode." : " épisodes.") : "Présences à confirmer.";
                JsonNode canon = row.path("canon");
                characters.put(id, character(ONE_PIECE, id, name, aliases, images(row.path("image_url")),
                        arcIds, debut, episode, canon.isBoolean() ? Boolean.valueOf(canon.booleanValue()) : animeOnlyDebut(debut),
                        subtitle, importance, reason, profile, observed.byArc()));
            }
            if (rows.size() < PAGE_SIZE || characters.size() == before) {
                break;
            }
        }
        return catalog(ranges, characters.values());
    }

    private int latestOnePieceEpisode(String arcId, int start) {
        if (!arcId.matches("[0-9a-f-]{36}")) {
            return start;
        }
        try {
            int latest = start;
            JsonNode episodes = array(ONE_PIECE_API + "episodes?limit=100&arc=" + arcId);
            for (JsonNode row : episodes) {
                Integer episode = number(row.path("number"));
                if (episode != null) {
                    latest = Math.max(latest, episode);
                }
            }
            return latest;
        } catch (IOException ex) {
            LOGGER.warn("Could not determine the latest episode of One Piece arc {}", arcId, ex);
            return start;
        }
    }

    private static ArcRange onePieceDebut(List<ArcRange> arcs, Integer episode, Integer chapter) {
        ArcRange mangaArc = arcs.stream().filter(range -> range.chapters() != null && range.chapters().includes(chapter))
                .findFirst().orElse(null);
        if (mangaArc != null && mangaArc.includes(episode)) {
            return mangaArc;
        }
        ArcRange animeArc = episodeArc(arcs, null, episode);
        return animeArc != null ? animeArc : mangaArc;
    }

    private Map<String, Appearances> loadOnePieceAppearances(List<ArcRange> ranges) throws IOException {
        Map<Integer, String> names = new HashMap<>();
        String characters = new String(source.fetch(ONE_PIECE_DATA + "characters.csv"), StandardCharsets.UTF_8);
        characters.lines().skip(1).forEach(line -> {
            var columns = CSV_CHARACTER.matcher(line);
            if (columns.find()) {
                Integer id = positiveInteger(columns.group(1));
                String name = columns.group(2) == null ? columns.group(3) : columns.group(2).replace("\"\"", "\"");
                if (id != null && !name.isBlank()) {
                    names.put(id, key(name));
                }
            }
        });
        Map<String, Set<Integer>> episodesByName = new HashMap<>();
        String appearances = new String(source.fetch(ONE_PIECE_DATA + "character_episode_appearances.csv"), StandardCharsets.UTF_8);
        appearances.lines().skip(1).forEach(line -> {
            String[] columns = line.split(",", 4);
            if (columns.length < 3) {
                return;
            }
            Integer characterId = positiveInteger(columns[2]);
            Integer episode = positiveInteger(columns[1]);
            String name = names.get(characterId);
            if (name != null && episode != null) {
                // In this feed, episodes are numbered by their actual anime episode number.
                episodesByName.computeIfAbsent(name, ignored -> new LinkedHashSet<>()).add(episode);
            }
        });

        Map<String, Appearances> result = new HashMap<>();
        Map<Integer, ArcRange> arcByEpisode = new HashMap<>();
        episodesByName.forEach((name, episodes) -> {
            Map<String,Integer> counts = new LinkedHashMap<>();
            for (Integer episode : episodes) {
                ArcRange range = arcByEpisode.computeIfAbsent(episode, number -> episodeArc(ranges, null, number));
                if (range != null) {
                    counts.merge(range.arc().id(), 1, Integer::sum);
                }
            }
            result.put(name, new Appearances(counts, episodes.size()));
        });
        return result;
    }

    // Only the first two CSV columns are needed. CSV names may contain commas and escaped quotes.
    private static final Pattern CSV_CHARACTER = Pattern.compile("^(\\d+),(?:\"((?:[^\"]|\"\")*)\"|([^,]*)),");

    private Catalog loadNaruto() throws IOException {
        List<ArcRange> ranges = fixedArcs.get(NARUTO);
        List<Character> characters = new ArrayList<>();
        for (JsonNode row : array(NARUTO_DATA)) {
            String id = row.path("id").asText("");
            String name = row.path("name").asText("");
            if (id.isBlank() || name.isBlank()) {
                continue;
            }
            JsonNode debutData = row.path("debut");
            List<String> animeEntries = strings(debutData.path("anime"));
            var episodeMatch = NARUTO_EPISODE.matcher(animeEntries.isEmpty() ? "" : key(animeEntries.getFirst()));
            String group = null;
            Integer episode = null;
            if (episodeMatch.matches()) {
                group = episodeMatch.group(1) == null ? "Naruto" : SHIPPUDEN;
                episode = positiveInteger(episodeMatch.group(2));
            }
            ArcRange debut = episodeArc(ranges, group, episode);
            int techniques = row.path("jutsu").size();
            int importance = debut == null ? 1 : techniques >= 20 ? 4 : techniques >= 8 ? 3 : techniques >= 2 ? 2 : 1;
            String subtitle = techniques > 0 ? "Combattant du monde ninja" : "Personnage du monde ninja";
            String reason = techniques > 0 ? techniques + (techniques == 1 ? " technique répertoriée."
                    : " techniques répertoriées.") : "Rôle à préciser.";
            characters.add(character(NARUTO, id, name, List.of(), images(row.path("images")),
                    oneArc(debut), debut, episode, animeOnlyDebut(debut), subtitle, importance, reason, profile(NARUTO, name), Map.of()));
        }
        return catalog(ranges, characters);
    }

    private Catalog loadBleach() throws IOException {
        List<ArcRange> ranges = fixedArcs.get(BLEACH);
        Map<String, Character> characters = new LinkedHashMap<>();
        Map<String, String> categories = Map.of("shinigami", "Shinigami", "humans", "Monde des humains",
                "quincy", "Quincy", "arrancar", "Arrancar");
        for (String file : List.of("shinigami", "humans", "quincy", "arrancar")) {
            for (JsonNode row : array(BLEACH_DATA + file + ".json")) {
                String id = row.path("id").asText("");
                JsonNode names = row.path("name");
                String name = names.path("english").asText(names.path("romaji").asText(names.asText("")));
                if (id.isBlank() || name.isBlank() || characters.containsKey(id)) {
                    continue;
                }
                JsonNode stats = row.path("stats");
                Integer episode = strings(stats.path("First Appearance").path("anime")).stream()
                        .map(AnimeImportCatalogService::bleachEpisode).filter(java.util.Objects::nonNull)
                        .min(Integer::compare).orElse(null);
                ArcRange debut = episodeArc(ranges, null, episode);
                String position = String.join(" ", strings(stats.path("Professional Status").path("position"))).toLowerCase(Locale.ROOT);
                int importance = position.contains("captain") && !position.contains("lieutenant") ? 4
                        : position.contains("lieutenant") || position.contains("espada") ? 3 : debut == null ? 1 : 2;
                String reason = importance >= 3 ? "Rôle de premier plan dans la hiérarchie du groupe." : "Rôle à préciser.";
                List<String> aliases = new ArrayList<>(strings(names.path("romaji")));
                aliases.addAll(strings(names.path("kanji")));
                characters.put(id, character(BLEACH, id, name, aliases, images(row.path("avatar")),
                        oneArc(debut), debut, episode, animeOnlyDebut(debut), categories.get(file), importance, reason, profile(BLEACH, name), Map.of()));
            }
        }
        return catalog(ranges, characters.values());
    }

    private static Integer bleachEpisode(String text) {
        var matcher = BLEACH_EPISODE.matcher(text.strip());
        return matcher.matches() ? positiveInteger(matcher.group(1)) : null;
    }

    private static Boolean animeOnlyDebut(ArcRange debut) {
        return debut != null && debut.animeOnly() ? Boolean.FALSE : null;
    }

    private static List<String> oneArc(ArcRange debut) {
        return debut == null ? List.of() : List.of(debut.arc().id());
    }

    private static ArcRange episodeArc(List<ArcRange> ranges, String group, Integer episode) {
        if (episode == null) {
            return null;
        }
        return ranges.stream()
                .filter(range -> group == null || group.equals(range.arc().group()))
                .filter(range -> range.includes(episode))
                .min(Comparator.comparingInt(range -> range.animeOnly() ? 0 : 1))
                .orElse(null);
    }

    private static Character character(String series, String id, String name, Iterable<String> aliases, List<String> images,
                                       Iterable<String> arcIds, ArcRange debut, Integer episode, Boolean canon, String subtitle,
                                       int importance, String reason, Profile profile, Map<String,Integer> appearances) {
        List<String> allAliases = new ArrayList<>();
        aliases.forEach(allAliases::add);
        if (profile != null) {
            allAliases.addAll(profile.aliases());
        }
        List<String> cleanAliases = allAliases.stream().filter(alias -> !name.equalsIgnoreCase(alias)).distinct().limit(12).toList();
        List<String> cleanArcIds = new ArrayList<>();
        arcIds.forEach(cleanArcIds::add);
        String description = debut == null ? "Première apparition dans l’anime à confirmer."
                : "Première apparition répertoriée dans l’arc « " + debut.arc().name() + " »"
                        + (episode == null ? "." : " (épisode " + episode + ").");
        if (profile != null) {
            description = profile.description();
            subtitle = profile.subtitle();
            importance = profile.importance();
            reason = importance == 5 ? "Figure centrale de la série." : "Figure marquante de son arc.";
        }
        return new Character(series + "-" + id, name, cleanAliases, images, List.copyOf(cleanArcIds),
                debut == null ? null : debut.arc().id(), episode, canon, subtitle, description, importance, reason, appearances);
    }

    private static Catalog catalog(List<ArcRange> arcs, java.util.Collection<Character> characters) {
        return new Catalog(arcs.stream().map(ArcRange::arc).toList(),
                characters.stream().sorted(Comparator.comparingInt(Character::importance).reversed()
                        .thenComparing(Character::name, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(Character::id)).toList());
    }

    private JsonNode array(String url) throws IOException {
        JsonNode result = objectMapper.readTree(source.fetch(url));
        if (result == null || !result.isArray()) {
            throw new IOException("Unexpected anime source response");
        }
        return result;
    }

    private Profile profile(String series, String name) {
        return profiles.get(series + "|" + key(name));
    }

    private static List<String> images(JsonNode node) {
        return strings(node).stream().filter(url -> url.startsWith("https://") && url.length() <= 2048)
                .distinct().limit(8).toList();
    }

    private static List<String> strings(JsonNode node) {
        if (node.isTextual()) {
            String value = node.asText().strip();
            return value.isBlank() ? List.of() : List.of(value);
        }
        if (node.isArray()) {
            List<String> result = new ArrayList<>();
            node.forEach(value -> {
                if (value.isTextual() && !value.asText().isBlank()) {
                    result.add(value.asText().strip());
                }
            });
            return result;
        }
        return List.of();
    }

    private static Integer number(JsonNode node) {
        return positiveInteger(node.asText());
    }

    private static Integer positiveInteger(String text) {
        try {
            int number = Integer.parseInt(text);
            return number > 0 ? number : null;
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private static String key(String name) {
        return Normalizer.normalize(name, Normalizer.Form.NFKD).replaceAll("\\p{M}+", "")
                .toLowerCase(Locale.ROOT).strip();
    }

    private static Map<String, List<ArcRange>> readFixedArcs() {
        Map<String, List<ArcRange>> arcs = new HashMap<>();
        for (String line : resourceLines("arcs.txt")) {
            String[] fields = line.split("\\|", -1);
            List<Interval> intervals = new ArrayList<>();
            for (String interval : fields[4].split(",")) {
                String[] limits = interval.split("-");
                intervals.add(new Interval(Integer.parseInt(limits[0]), Integer.parseInt(limits[1])));
            }
            Arc arc = new Arc(fields[1], fields[2], fields[3], intervals.getFirst().start(), intervals.getLast().end());
            arcs.computeIfAbsent(fields[0], ignored -> new ArrayList<>()).add(new ArcRange(arc, List.copyOf(intervals), null, ANIME_ONLY_ARCS.contains(arc.id())));
        }
        return arcs;
    }

    private static Map<String, Profile> readProfiles() {
        Map<String, Profile> result = new HashMap<>();
        for (String line : resourceLines("profiles.txt")) {
            String[] fields = line.split("\\|", -1);
            List<String> aliases = fields[5].isBlank() ? List.of() : List.of(fields[5].split(";"));
            Profile profile = new Profile(Integer.parseInt(fields[2]), fields[3], fields[4], aliases);
            result.put(fields[0] + "|" + key(fields[1]), profile);
            for (String alias : aliases) {
                result.putIfAbsent(fields[0] + "|" + key(alias), profile);
            }
        }
        return Map.copyOf(result);
    }

    private static List<String> resourceLines(String file) {
        try (var input = new ClassPathResource("anime-import/" + file).getInputStream()) {
            return new String(input.readAllBytes(), StandardCharsets.UTF_8).lines().map(String::strip)
                    .filter(line -> !line.isBlank() && !line.startsWith("#")).toList();
        } catch (IOException ex) {
            throw new IllegalStateException("Missing anime catalog metadata: " + file, ex);
        }
    }

    @FunctionalInterface
    interface CatalogSource {
        byte[] fetch(String url) throws IOException;
    }

    private static final class HttpCatalogSource implements CatalogSource {
        private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(6);
        private final HttpClient client = HttpClient.create()
                .followRedirect(false).disableRetry(true).responseTimeout(REQUEST_TIMEOUT)
                .headers(headers -> headers.set("User-Agent", "CoupleTaskManager-AnimeCatalog/1.0"));

        @Override
        public byte[] fetch(String url) throws IOException {
            try {
                byte[] body = client.get().uri(url).response((response, content) -> {
                    if (response.status().code() != 200) {
                        return Mono.error(new IOException("Anime source returned HTTP " + response.status().code()));
                    }
                    return content.asByteArray().collect(ByteArrayOutputStream::new, (buffer, chunk) -> {
                        if (chunk.length > MAX_RESPONSE_BYTES - buffer.size()) {
                            throw new IllegalArgumentException("Anime catalog response exceeds size limit");
                        }
                        buffer.writeBytes(chunk);
                    }).map(ByteArrayOutputStream::toByteArray);
                }).single().block(REQUEST_TIMEOUT);
                if (body == null || body.length > MAX_RESPONSE_BYTES) {
                    throw new IOException("Missing or oversized anime catalog response");
                }
                return body;
            } catch (RuntimeException ex) {
                throw new IOException("Could not load anime source", ex);
            }
        }
    }
}
