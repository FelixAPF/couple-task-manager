package com.couple.taskmanager.service;

import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.blindbox.*;
import com.couple.taskmanager.model.dto.blindbox.*;
import com.couple.taskmanager.repository.CTMUserRepository;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.blindbox.*;
import jakarta.persistence.EntityNotFoundException;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class BlindBoxService {
    private final BlindBoxCollectionRepository collectionRepository;
    private final BlindBoxRarityRepository rarityRepository;
    private final BlindBoxItemRepository itemRepository;
    private final BlindBoxRepository boxRepository;
    private final BlindBoxKeyRepository keyRepository;
    private final UserKeyInventoryRepository inventoryRepository;
    private final UserCollectionItemRepository userCollectionRepository;
    private final CTMUserRepository userRepository;
    private final SystemConfigRepository systemConfigRepository;
    private final HouseholdRepository householdRepository;
    private final FirebaseMessagingService firebaseMessagingService;

    // === RECYCLAGE / FORGE DE DOUBLONS ===
    // Activation controls daily grants only. Forging does not require a prior grant.
    @Transactional(readOnly = true)
    public List<ForgeKeyDto> getForgeKeys() {
        return keyRepository.findAllByOrderByNameAscIdAsc();
    }

    @Transactional
    public int recycleDuplicates(List<Long> itemIdsToBurn, Long targetKeyId, CTMUser user) {
        if (itemIdsToBurn == null || itemIdsToBurn.size() < 3) {
            throw new IllegalArgumentException("Il faut au minimum 3 doublons pour forger une cl\u00e9.");
        }
        if (itemIdsToBurn.size() % 3 != 0) {
            throw new IllegalArgumentException("Le nombre de doublons doit \u00eatre un multiple de 3.");
        }

        // Aggregate required burns per card so multiple copies of the same card are validated atomically.
        Map<Long, Long> burnCountsByItem = itemIdsToBurn.stream()
                .collect(Collectors.groupingBy(id -> id, LinkedHashMap::new, Collectors.counting()));

        for (Map.Entry<Long, Long> burn : burnCountsByItem.entrySet()) {
            Long itemId = burn.getKey();
            long burnCount = burn.getValue();
            UserCollectionItem entry = userCollectionRepository.findByUserIdAndItemId(user.getId(), itemId)
                    .orElseThrow(() -> new IllegalArgumentException("Carte introuvable dans votre collection."));
            long spareCopies = entry.getCount() - 1;
            if (spareCopies < burnCount) {
                throw new IllegalStateException("Impossible de recycler un exemplaire unique !");
            }
            entry.setCount(entry.getCount() - (int) burnCount);
            userCollectionRepository.save(entry);
        }

        int keysToGrant = itemIdsToBurn.size() / 3;
        grantKeyToUser(user.getId(), targetKeyId, keysToGrant);
        return keysToGrant;
    }

    @Scheduled(cron = "0 0 6 * * *", zone = "America/Toronto")
    @Transactional
    public void grantDailyKeysToUsers() {
        List<BlindBoxKey> keys = keyRepository.findAllActivatedTrue();

        userCollectionRepository.findUsersWithAtLeastOneBox()
                .forEach(user -> keys.forEach(key -> grantKeyToUser(user.getId(), key.getId(), 1)));
    }

    // === OUVERTURE DE COFFRE AVEC NOTIFICATION AU PARTENAIRE ===
    @Transactional
    public UnboxResultDto openBox(Long boxId, CTMUser user) {
        return openPacks(boxId, user, 1).getFirst();
    }

    @Transactional
    public List<UnboxResultDto> openTen(Long boxId, CTMUser user) {
        return openPacks(boxId, user, 10);
    }

    private List<UnboxResultDto> openPacks(Long boxId, CTMUser user, int amount) {
        BlindBox box = boxRepository.findById(boxId)
                .orElseThrow(() -> new NoSuchElementException("Boîte introuvable"));
        BlindBoxKey key = keyRepository.findByBlindBoxId(boxId)
                .orElseThrow(() -> new NoSuchElementException("Aucune clé associée à cette boîte"));

        // The same write lock protects a single opening, a batch and concurrent grants.
        UserKeyInventory inventory = inventoryRepository.findByUserIdAndKeyId(user.getId(), key.getId())
                .filter(inv -> inv.getQuantity() >= amount)
                .orElseThrow(() -> new IllegalArgumentException("Pas assez de clés pour cette boîte."));

        BlindBoxCollection collection = box.getCollection();
        DrawPool pool = prepareDrawPool(collection);
        Map<Long, UserCollectionItem> changed = new LinkedHashMap<>();
        List<UnboxResultDto> results = new ArrayList<>(amount);
        int remaining = inventory.getQuantity() - amount;
        Date now = new Date();

        for (int i = 0; i < amount; i++) {
            Draw draw = pool.roll();
            BlindBoxItem item = draw.item();
            UserCollectionItem owned = changed.computeIfAbsent(item.getId(), id ->
                    userCollectionRepository.findByUserIdAndItemId(user.getId(), id).orElseGet(() -> {
                        var entry = new UserCollectionItem();
                        entry.setUser(user);
                        entry.setItem(item);
                        entry.setCount(0);
                        entry.setFirstObtainedDate(now);
                        return entry;
                    }));
            boolean isNew = owned.getCount() == 0;
            owned.setCount(owned.getCount() + 1);
            owned.setLastObtainedDate(now);
            // Snapshot counts before the next draw, even if it repeats this card.
            results.add(new UnboxResultDto(item, isNew, owned.getCount(), remaining, draw.odds()));
        }

        inventory.setQuantity(remaining);
        inventoryRepository.save(inventory);
        changed.values().forEach(userCollectionRepository::save);

        // At most one partner notification per opening.
        results.stream().filter(r -> r.getRarityOdds().chancePercent() <= 3.0)
                .min(Comparator.comparingDouble(r -> r.getRarityOdds().chancePercent()))
                .ifPresent(r -> notifyPartnerHighTierDrop(user, r.getItem(), collection));
        return results;
    }

    private void notifyPartnerHighTierDrop(CTMUser user, BlindBoxItem item, BlindBoxCollection collection) {
        if (user.getHousehold() == null) return;
        List<CTMUser> members = householdRepository.findUsersByHouseholdId(user.getHousehold().getId());
        CTMUser partner = members.stream()
                .filter(m -> !m.getId().equals(user.getId()))
                .findFirst()
                .orElse(null);

        if (partner != null) {
            String title = "⚡ Tirage Exceptionnel au Foyer !";
            String body = user.getName() + " vient d'obtenir " + item.getName() + " (" + item.getRarity().getName() + ") !";
            firebaseMessagingService.sendNotificationWithNavigation(partner, title, body, "POKEDEX", collection.getId());
        }
    }
    // === SYSTEM SETTINGS ===
    public boolean isPartnerInspectionAllowed() {
        return systemConfigRepository.findByConfigKey("ALLOW_HOUSEHOLD_INSPECTION")
                .map(c -> Boolean.parseBoolean(c.getConfigValue()))
                .orElse(false);
    }

    @Transactional
    public void setPartnerInspectionAllowed(boolean allowed) {
        SystemConfig config = systemConfigRepository.findByConfigKey("ALLOW_HOUSEHOLD_INSPECTION")
                .orElseGet(() -> {
                    SystemConfig c = new SystemConfig();
                    c.setConfigKey("ALLOW_HOUSEHOLD_INSPECTION");
                    return c;
                });
        config.setConfigValue(String.valueOf(allowed));
        systemConfigRepository.save(config);
    }

    // === USER ACTIONS ===
    public List<UserKeyInventoryDto> getUserKeys(CTMUser user) {
        return inventoryRepository.findByUserId(user.getId())
                .stream()
                .filter(inv -> inv.getQuantity() > 0)
                .map(UserKeyInventoryDto::new)
                .collect(Collectors.toList());
    }

    public List<CollectionProgressDto> getUserCollectionsProgress(CTMUser targetUser) {
        List<BlindBoxCollection> activeCollections = collectionRepository.findByActiveTrueOrderByDisplayOrderAsc();
        List<UserCollectionItem> userItems = userCollectionRepository.findByUserId(targetUser.getId());

        Set<Long> ownedItemIds = userItems.stream()
                .map(ui -> ui.getItem().getId())
                .collect(Collectors.toSet());

        return activeCollections.stream().map(col -> {
            long total = col.getItems().size();
            long owned = col.getItems().stream().filter(i -> ownedItemIds.contains(i.getId())).count();
            return new CollectionProgressDto(col, owned, total);
        }).collect(Collectors.toList());
    }

    public List<PokedexCardDto> getPokedex(Long collectionId, Long targetUserId, CTMUser currentUser) {
        if (!currentUser.getId().equals(targetUserId)) {
            if (!isPartnerInspectionAllowed()) {
                throw new AccessDeniedException("L'inspection des collections est désactivée.");
            }
            if (!currentUser.getHousehold().getId().equals(targetUserId)) {
                // Must be in same household
                boolean sameHousehold = currentUser.getHousehold().getUsers().stream()
                        .anyMatch(u -> u.getId().equals(targetUserId));
                if (!sameHousehold) throw new AccessDeniedException("Foyer différent.");
            }
        }

        BlindBoxCollection collection = collectionRepository.findById(collectionId)
                .orElseThrow(() -> new NoSuchElementException("Collection introuvable"));

        List<UserCollectionItem> owned = userCollectionRepository.findByUserIdAndItemCollectionId(targetUserId, collectionId);
        Map<Long, UserCollectionItem> ownedMap = owned.stream()
                .collect(Collectors.toMap(ui -> ui.getItem().getId(), ui -> ui));

        return collection.getItems().stream()
                .sorted(Comparator.comparingInt(BlindBoxItem::getItemNumber))
                .map(item -> {
                    UserCollectionItem userEntry = ownedMap.get(item.getId());
                    return new PokedexCardDto(item, userEntry);
                })
                .collect(Collectors.toList());
    }


    @Transactional
    public BlindBoxCollection saveCollection(BlindBoxCollection request) {
        // The editor may hold an older snapshot. Never merge its orphan-removing associations.
        var collection = request.getId() == null ? new BlindBoxCollection()
                : collectionRepository.findById(request.getId())
                    .orElseThrow(() -> new NoSuchElementException("Collection introuvable."));
        collection.setName(request.getName());
        collection.setDescription(request.getDescription());
        collection.setBannerUrl(request.getBannerUrl());
        collection.setActive(request.isActive());
        collection.setDisplayOrder(request.getDisplayOrder());
        return collectionRepository.save(collection);
    }

    @Transactional
    public BlindBoxKey saveKey(BlindBoxKey key) {
        BlindBox box = key.getBlindBox();
        if (box == null) {
            throw new IllegalArgumentException("Le coffre associé est requis.");
        }

        // Validate and retrieve the Collection ID
        Long collectionId = null;
        if (box.getCollection() != null && box.getCollection().getId() != null) {
            collectionId = box.getCollection().getId();
        }

        if (collectionId == null) {
            throw new IllegalArgumentException("Une collection valide doit être associée au coffre.");
        }

        // Fetch the managed collection entity from the database
        BlindBoxCollection col = collectionRepository.findById(collectionId)
                .orElseThrow(() -> new NoSuchElementException("Collection introuvable avec l'ID: "));
        box.setCollection(col);

        // Save the box if it is new, or update existing
        if (box.getId() == null) {
            box = boxRepository.save(box);
        } else {
            BlindBox existingBox = boxRepository.findById(box.getId()).orElse(box);
            existingBox.setName(box.getName());
            existingBox.setDescription(box.getDescription());
            existingBox.setCollection(col);
            box = boxRepository.save(existingBox);
        }

        key.setBlindBox(box);
        return keyRepository.save(key);
    }
    @Transactional
    public BlindBoxItem saveItem(BlindBoxItem item) {
        if (item.getCrop() != null && !item.getCrop().withinBounds()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Cadrage de la carte invalide.");
        }
        if (item.getCollection() != null && item.getCollection().getId() != null) {
            Long collectionId = item.getCollection().getId();
            BlindBoxCollection col = collectionRepository.findByIdForUpdate(collectionId)
                    .orElseThrow(() -> new NoSuchElementException("Collection introuvable"));
            // Imports and the manual editor share the same collection lock.
            var previous = item.getId() == null ? Optional.<BlindBoxItem>empty() : itemRepository.findById(item.getId());
            // Clients predating crop controls omit the crop when editing unrelated fields.
            if (item.getCrop() == null) {
                previous.filter(existing -> Objects.equals(existing.getImageUrl(), item.getImageUrl()))
                        .ifPresent(existing -> item.setCrop(existing.getCrop()));
            }
            boolean unchangedNumber = previous
                    .filter(existing -> Objects.equals(existing.getCollection().getId(), collectionId)
                            && Objects.equals(existing.getItemNumber(), item.getItemNumber()))
                    .isPresent();
            if (!unchangedNumber && itemRepository.existsByCollectionIdAndItemNumber(collectionId, item.getItemNumber())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT,
                        "Le numéro " + item.getItemNumber() + " est déjà utilisé dans la collection.");
            }
            item.setCollection(col);
        }
        if (item.getRarity() != null && item.getRarity().getId() != null) {
            BlindBoxRarity rarity = rarityRepository.findById(item.getRarity().getId())
                    .orElseThrow(() -> new NoSuchElementException("Rareté introuvable"));
            item.setRarity(rarity);
        }
        return itemRepository.save(item);
    }

    private record Draw(BlindBoxItem item, UnboxResultDto.RarityOdds odds) {}

    private record DrawPool(Map<Long, List<BlindBoxItem>> groups, Map<Long, Double> weights,
                            double total, double peak) {
        Draw roll() {
            double ticket = java.util.concurrent.ThreadLocalRandom.current().nextDouble(total);
            double edge = 0;
            for (var entry : weights.entrySet()) {
                edge += entry.getValue();
                if (ticket >= edge) continue;
                var cards = groups.get(entry.getKey());
                var item = cards.get(java.util.concurrent.ThreadLocalRandom.current().nextInt(cards.size()));
                return new Draw(item, new UnboxResultDto.RarityOdds(
                        100 * entry.getValue() / total, 100 * peak / total));
            }
            throw new IllegalStateException("Tirage impossible.");
        }
    }

    private DrawPool prepareDrawPool(BlindBoxCollection collection) {
        var groups = itemRepository.findByCollectionId(collection.getId()).stream()
                .collect(Collectors.groupingBy(item -> item.getRarity().getId()));
        if (groups.isEmpty()) throw new IllegalArgumentException("La collection ne contient aucune carte.");

        Map<Long, Double> rates = collection.getRateOverrides().stream().collect(Collectors.toMap(
                o -> o.getRarity().getId(), CollectionRarityRateOverride::getCustomDropRate));
        Map<Long, Double> weights = new LinkedHashMap<>();
        double total = 0;
        for (var group : groups.entrySet()) {
            var rarity = group.getValue().getFirst().getRarity();
            double weight = rates.getOrDefault(group.getKey(), rarity.getDefaultDropRate());
            if (weight > 0) {
                weights.put(group.getKey(), weight);
                total += weight;
            }
        }
        if (total <= 0 || !Double.isFinite(total)) {
            throw new IllegalArgumentException("Aucun rang disponible pour ce tirage.");
        }
        return new DrawPool(groups, weights, total, Collections.max(weights.values()));
    }

    @Transactional
    public void grantKeyToUser(Long userId, Long keyId, int quantity) {
        BlindBoxKey key = keyRepository.findById(keyId).orElseThrow();
        UserKeyInventory inv = inventoryRepository.findByUserIdAndKeyId(userId, keyId)
                .orElseGet(() -> {
                    UserKeyInventory i = new UserKeyInventory();
                    CTMUser u = new CTMUser();
                    u.setId(userId);
                    i.setUser(u);
                    i.setKey(key);
                    i.setQuantity(0);
                    return i;
                });
        inv.setQuantity(inv.getQuantity() + quantity);
        inventoryRepository.save(inv);
    }

    @Transactional
    public void updateItemRarity(Long itemId, Long rarityId) {
        BlindBoxItem item = itemRepository.findById(itemId)
                .orElseThrow(() -> new EntityNotFoundException("Item non trouvé"));
        BlindBoxRarity rarity = rarityRepository.findById(rarityId)
                .orElseThrow(() -> new EntityNotFoundException("Rareté non trouvée"));
        item.setRarity(rarity);
        itemRepository.save(item);
    }

    public void notifyUserOfAddedKey(Long userId, Long keyId, int quantity, CTMUser user) {
        CTMUser targetUser = userRepository.findById(userId).orElseThrow(() -> new NoSuchElementException("No Such User"));
        BlindBoxKey key = keyRepository.findById(keyId).orElseThrow(() -> new NoSuchElementException("No Such Key"));

        if (targetUser != null) {
            String title = "⚡ Nouvelle clé !";
            String body = " " + key.getName()  + " Vient de vous être accordé " ;
            firebaseMessagingService.sendNotificationWithNavigation(targetUser, title, body, "POKEDEX", keyId);
        }
    }

    public void changeActivationKeyStatus(Long id) {
        Optional<BlindBoxKey> byId = keyRepository.findById(id);
        if(byId.isEmpty()) return;
        BlindBoxKey blindBoxKey = byId.get();
        blindBoxKey.setActivated(!blindBoxKey.getActivated());
        keyRepository.save(blindBoxKey);
    }
}