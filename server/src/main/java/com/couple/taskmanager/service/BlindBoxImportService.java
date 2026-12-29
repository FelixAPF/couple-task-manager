package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.CardEffectType;
import com.couple.taskmanager.model.blindbox.BlindBoxCollection;
import com.couple.taskmanager.model.blindbox.BlindBoxImportBatch;
import com.couple.taskmanager.model.blindbox.BlindBoxItem;
import com.couple.taskmanager.model.blindbox.BlindBoxRarity;
import com.couple.taskmanager.model.dto.blindbox.BlindBoxImportDto.*;
import com.couple.taskmanager.repository.blindbox.BlindBoxCollectionRepository;
import com.couple.taskmanager.repository.blindbox.BlindBoxImportBatchRepository;
import com.couple.taskmanager.repository.blindbox.BlindBoxItemRepository;
import com.couple.taskmanager.repository.blindbox.BlindBoxRarityRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectWriter;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.*;
import java.util.function.Function;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Service
public class BlindBoxImportService {
    private static final int BATCH_LIMIT = 100;
    private static final String UUID_PATTERN = "[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}";
    private static final Pattern BATCH_ID = Pattern.compile(UUID_PATTERN);
    private static final Pattern SERIES_KEY = Pattern.compile("[a-z0-9][a-z0-9_-]{0,63}");
    private static final Pattern CATALOG_FILE = Pattern.compile(UUID_PATTERN + "\\.(?:png|jpg)");
    private static final String CATALOG_PATH = "/files/catalog/";

    private final BlindBoxCollectionRepository collections;
    private final BlindBoxRarityRepository rarities;
    private final BlindBoxItemRepository cards;
    private final BlindBoxImportBatchRepository imports;
    private final ObjectWriter requestWriter;
    private final String catalogUrlPrefix;
    private final String normalizedCatalogUrlPrefix;

    public BlindBoxImportService(BlindBoxCollectionRepository collections, BlindBoxRarityRepository rarities,
                                 BlindBoxItemRepository cards, BlindBoxImportBatchRepository imports,
                                 ObjectMapper mapper, @Value("${app.base-url}") String baseUrl) {
        this.collections = collections;
        this.rarities = rarities;
        this.cards = cards;
        this.imports = imports;
        this.requestWriter = mapper.writerFor(Request.class);
        this.catalogUrlPrefix = baseUrl + CATALOG_PATH;
        this.normalizedCatalogUrlPrefix = baseUrl.replaceFirst("/+$", "") + CATALOG_PATH;
    }

    @Transactional
    public Result createBatch(Request request) {
        validateRequest(request);
        var collection = collections.findByIdForUpdate(request.collectionId())
                .orElseThrow(() -> invalid("La collection choisie est introuvable."));
        String batchId = UUID.fromString(request.batchId()).toString();
        String fingerprint = fingerprint(new Request(request.collectionId(), batchId, request.series(), request.items()));
        var previous = imports.findByCollectionIdAndBatchId(collection.getId(), batchId);
        if (previous.isPresent()) {
            if (!previous.get().getRequestFingerprint().equals(fingerprint)) {
                throw conflict("Cet identifiant appartient déjà à un lot différent.");
            }
            return new Result(batchId, previous.get().getItems().size());
        }

        var activeSourceIds = imports.findActiveSourceIds(collection.getId(), request.series());
        var itemNumbers = cards.findByCollectionId(collection.getId()).stream()
                .map(BlindBoxItem::getItemNumber).collect(Collectors.toSet());
        Set<String> sourceIdsInBatch = new HashSet<>();
        Map<Long, BlindBoxRarity> availableRarities = rarities.findAllById(
                request.items().stream().map(Item::rarityId).distinct().toList()).stream()
                .collect(Collectors.toMap(BlindBoxRarity::getId, Function.identity()));

        List<BlindBoxItem> newCards = new ArrayList<>(request.items().size());
        for (Item item : request.items()) {
            String sourceId = item.sourceId().strip();
            if (!sourceIdsInBatch.add(sourceId)) {
                throw invalid("La source « " + sourceId + " » figure plusieurs fois dans le lot.");
            }
            if (!item.variant() && activeSourceIds.contains(sourceId)) {
                throw conflict("La source « " + sourceId + " » a déjà été importée dans cette collection.");
            }
            if (!itemNumbers.add(item.itemNumber())) {
                throw conflict("Le numéro " + item.itemNumber() + " est déjà utilisé dans la collection ou le lot.");
            }
            var rarity = availableRarities.get(item.rarityId());
            if (rarity == null) {
                throw invalid("La rareté de la carte « " + item.name() + " » est introuvable.");
            }
            newCards.add(toCard(item, collection, rarity));
        }

        var batch = new BlindBoxImportBatch();
        batch.setCollectionId(collection.getId());
        batch.setBatchId(batchId);
        batch.setSeries(request.series());
        batch.setRequestFingerprint(fingerprint);
        batch.setCreatedAt(Instant.now());
        List<BlindBoxItem> savedCards = cards.saveAll(newCards);
        for (int index = 0; index < savedCards.size(); index++) {
            var card = savedCards.get(index);
            var item = request.items().get(index);
            batch.getItems().add(new BlindBoxImportBatch.Entry(
                    card.getId(), item.sourceId().strip(), item.arc() == null ? "" : item.arc().strip(), card.getName(), card.getItemNumber()));
        }
        imports.save(batch);
        return new Result(batchId, savedCards.size());
    }

    @Transactional(readOnly = true)
    public List<History> history(Long collectionId) {
        if (collectionId <= 0 || !collections.existsById(collectionId)) {
            throw invalid("La collection choisie est introuvable.");
        }
        return imports.findHistory(collectionId).stream()
                .map(batch -> new History(batch.getBatchId(), batch.getCreatedAt().toString(), batch.getSeries(),
                        batch.getItems().stream()
                                .map(item -> new HistoryItem(item.getCardId(), item.getSourceId(), item.getArc(),
                                        item.getName(), item.getItemNumber()))
                                .toList()))
                .toList();
    }

    private void validateRequest(Request request) {
        if (request == null || request.collectionId() == null || request.collectionId() <= 0) {
            throw invalid("Choisissez une collection pour l’import.");
        }
        if (request.batchId() == null || !BATCH_ID.matcher(request.batchId()).matches()) {
            throw invalid("L’identifiant du lot doit être un UUID valide.");
        }
        if (request.series() == null || !SERIES_KEY.matcher(request.series()).matches()) {
            throw invalid("La clé de la série est invalide.");
        }
        if (request.items() == null || request.items().isEmpty() || request.items().size() > BATCH_LIMIT) {
            throw invalid("Un lot doit contenir entre 1 et " + BATCH_LIMIT + " cartes.");
        }
        for (int i = 0; i < request.items().size(); i++) {
            Item item = request.items().get(i);
            String label = "Carte " + (i + 1) + " : ";
            if (item == null || !requiredText(item.sourceId(), 180) || !requiredText(item.name(), 255)) {
                throw invalid(label + "la source et le nom sont obligatoires et doivent respecter la longueur permise.");
            }
            if (!validText(item.arc(), 255) || !validText(item.subtitle(), 255)
                    || !validText(item.description(), 16_000)) {
                throw invalid(label + "l’arc, le sous-titre ou la description est trop long.");
            }
            if (item.itemNumber() == null || item.itemNumber() < 1 || item.rarityId() == null || item.rarityId() < 1) {
                throw invalid(label + "un numéro positif et une rareté sont requis.");
            }
            if (item.crop() != null && !item.crop().withinBounds()) {
                throw invalid(label + "le cadrage est invalide.");
            }
            if (!validImageUrl(item.imageUrl())) {
                throw invalid(label + "l’image doit provenir du catalogue de cette application.");
            }
        }
    }

    private BlindBoxItem toCard(Item item, BlindBoxCollection collection, BlindBoxRarity rarity) {
        var card = new BlindBoxItem();
        card.setCollection(collection);
        card.setRarity(rarity);
        card.setItemNumber(item.itemNumber());
        card.setName(item.name().strip());
        card.setSubtitle(item.subtitle());
        card.setDescription(item.description());
        card.setImageUrl(item.imageUrl() == null ? "" : item.imageUrl().strip());
        try {
            card.setOverrideEffectType(item.overrideEffectType() == null
                    ? null : CardEffectType.valueOf(item.overrideEffectType()));
        } catch (IllegalArgumentException exception) {
            throw invalid("L’effet de la carte « " + item.name() + " » est inconnu.");
        }
        card.setCombineEffects(item.combineEffects());
        card.setCrop(item.crop());
        return card;
    }

    private boolean validImageUrl(String value) {
        if (value == null || value.isBlank()) {
            return true;
        }
        String url = value.strip();
        return hasCatalogFilename(url, catalogUrlPrefix) || hasCatalogFilename(url, normalizedCatalogUrlPrefix)
                || hasCatalogFilename(url, CATALOG_PATH);
    }

    private static boolean hasCatalogFilename(String url, String prefix) {
        return url.startsWith(prefix) && CATALOG_FILE.matcher(url.substring(prefix.length())).matches();
    }

    private static boolean requiredText(String value, int limit) {
        return value != null && !value.isBlank() && validText(value, limit);
    }

    private static boolean validText(String value, int limit) {
        return value == null || (value.length() <= limit && value.indexOf(0) < 0);
    }

    private String fingerprint(Request request) {
        try {
            var digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(requestWriter.writeValueAsBytes(request)));
        } catch (JsonProcessingException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Impossible de vérifier l’identité du lot.", exception);
        }
    }

    private static ResponseStatusException invalid(String message) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    private static ResponseStatusException conflict(String message) {
        return new ResponseStatusException(HttpStatus.CONFLICT, message);
    }
}
