package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.ItemType;
import com.couple.taskmanager.enums.ShoppingPeriod;
import com.couple.taskmanager.enums.Store;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.GrocerySuggestionDto;
import com.couple.taskmanager.model.dto.ShoppingItemDto;
import com.couple.taskmanager.repository.*;
import com.couple.taskmanager.utils.GroceryNameNormalizer;
import com.couple.taskmanager.utils.StreamUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

@Service
public class ShoppingItemService implements IGenericService<ShoppingItem, ShoppingItemDto> {
    @Autowired
    ShoppingItemRepository repository;
    @Autowired
    HouseholdRepository householdRepository;
    @Autowired
    GroceryCatalogService groceryCatalogService;

    @Autowired
    ShoppingReceiptRepository receipts;

    public enum Action { ADD, MOVE, QUANTITY, BUY, STORE }
    public record Change(UUID key, Long householdId, Long memberId, Action action, Long id,
                         String name, Store store, Double quantity, ShoppingPeriod period) {}

    @Transactional
    public Long applyChange(Change change, CTMUser user) {
        Long householdId = user.getHousehold().getId();
        if (!householdId.equals(change.householdId()) || !user.getId().equals(change.memberId())
                || change.key() == null || change.action() == null) {
            throw new IllegalArgumentException("Invalid shopping change");
        }
        Household household = householdRepository.lockForShopping(householdId).orElseThrow();
        String key = householdId + ":" + user.getId() + ":" + change.key();
        var previous = receipts.findById(key);
        if (previous.isPresent()) return previous.get().getResultId();

        Long result;
        if (change.action() == Action.ADD) {
            if (change.name() == null || change.name().isBlank()) throw new IllegalArgumentException("Missing name");
            ShoppingItem item = new ShoppingItem();
            item.setName(change.name());
            item.setStore(change.store());
            item.setQuantity(change.quantity());
            item.setPeriod(change.period());
            result = createOrMergeItem(item, household).getId();
        } else {
            ShoppingItem item = repository.findByIdAndHouseholdId(change.id(), householdId).orElse(null);
            // A partner may have already purchased or merged the row. Never resurrect it.
            if (item == null || Boolean.TRUE.equals(item.getBought())) {
                result = 0L;
            } else {
                result = item.getId();
                switch (change.action()) {
                    case STORE -> {
                        Store target = Objects.requireNonNull(change.store(), "Missing store");
                        if (target == item.getStore()) break;
                        var period = item.getPeriod() == null ? ShoppingPeriod.CURRENT : item.getPeriod();
                        var candidates = repository.findAllNotBoughtByHouseholdIdAndPeriod(householdId, period);
                        var existing = candidates.stream().filter(i -> i.getStore() == target
                                && GroceryNameNormalizer.toNormalizedKey(i.getName()).equals(
                                   GroceryNameNormalizer.toNormalizedKey(item.getName()))).findFirst();
                        if (existing.isEmpty()) item.setStore(target);
                        else {
                            var other = existing.get();
                            other.setQuantity(Objects.requireNonNullElse(other.getQuantity(), 1.0)
                                    + Objects.requireNonNullElse(item.getQuantity(), 1.0));
                            other.setNote(mergeNotes(other.getNote(), item.getNote()));
                            result = other.getId();
                            repository.delete(item);
                        }
                    }
                    case BUY -> item.setBought(true);
                    case MOVE -> result = movePeriod(item.getId(), change.period(), user).getId();
                    case QUANTITY -> {
                        if (change.quantity() == null || Math.abs(change.quantity()) != 1)
                            throw new IllegalArgumentException("Expected a unit change");
                        double quantity = item.getQuantity() == null ? 1 : item.getQuantity();
                        item.setQuantity(Math.max(1, quantity + change.quantity()));
                    }
                    default -> throw new IllegalArgumentException("Unknown action");
                }
            }
        }
        receipts.save(new ShoppingReceipt(key, result));
        return result;
    }

    @Override
    public ShoppingItemDto get(Long id, Long householdId, CTMUser user) {
        return repository.findByIdAndHouseholdId(id, householdId).map(ShoppingItemDto::new)
                .orElseThrow(NoSuchElementException::new);
    }

    @Override
    public List<ShoppingItemDto> list(Long householdId, CTMUser user) {
        return StreamUtils.ofNullable(repository.findAllByHouseholdId(householdId)).map(ShoppingItemDto::new).toList();
    }

    public List<ShoppingItemDto> listByNotBought(CTMUser user, ShoppingPeriod period) {
        Long householdId = user.getHousehold().getId();
        List<ShoppingItem> items = period == null
                ? repository.findAllByBoughtFalseAndHouseholdId(householdId)
                : repository.findAllNotBoughtByHouseholdIdAndPeriod(householdId, period);
        return StreamUtils.ofNullable(items).map(ShoppingItemDto::new).toList();
    }

    public List<String> listNameSuggestions(CTMUser user) {
        return groceryCatalogService.searchSuggestions(user, "")
                .stream()
                .map(GrocerySuggestionDto::getName)
                .toList();
    }

    public List<GrocerySuggestionDto> searchSuggestions(CTMUser user, String query) {
        return groceryCatalogService.searchSuggestions(user, query);
    }

    public void hideSuggestion(Long id, CTMUser user) {
        groceryCatalogService.hideSuggestion(id, user);
    }

    public Map<String, GrocerySuggestionDto> resolvePreferredStores(CTMUser user, List<String> ingredientNames) {
        return groceryCatalogService.resolvePreferredStores(user, ingredientNames);
    }

    @Override
    @Transactional
    public ShoppingItemDto update(Long id, ShoppingItem shoppingItem, CTMUser user) {
        Long householdId = user.getHousehold().getId();
        ShoppingItem existing = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(NoSuchElementException::new);

        if (shoppingItem.getName() != null && !shoppingItem.getName().isBlank()) {
            existing.setName(GroceryNameNormalizer.cleanDisplayName(shoppingItem.getName()));
        }
        if (shoppingItem.getBought() != null) {
            existing.setBought(shoppingItem.getBought());
        }
        if (shoppingItem.getStore() != null) {
            existing.setStore(shoppingItem.getStore());
        }
        if (shoppingItem.getType() != null) {
            existing.setType(shoppingItem.getType());
        }
        if (shoppingItem.getQuantity() != null) {
            existing.setQuantity(Math.max(1.0, shoppingItem.getQuantity()));
        }
        if (shoppingItem.getPeriod() != null) {
            existing.setPeriod(shoppingItem.getPeriod());
        }
        if (shoppingItem.getNote() != null) {
            existing.setNote(shoppingItem.getNote().isBlank() ? null : shoppingItem.getNote().trim());
        }

        return new ShoppingItemDto(repository.save(existing));
    }

    @Override
    public void delete(Long id, Long householdId, CTMUser user) {
        repository.markAsBought(id, user.getHousehold().getId());
    }

    @Override
    @Transactional
    public ShoppingItemDto create(ShoppingItem shoppingItem, CTMUser user) {
        Household household = householdRepository.findById(user.getHousehold().getId())
                .orElseThrow(() -> new IllegalArgumentException("User's household not found"));
        return createOrMergeItem(shoppingItem, household);
    }

    @Transactional
    public List<ShoppingItemDto> createBatch(List<ShoppingItem> items, CTMUser user) {
        if (items == null || items.isEmpty()) return List.of();
        Household household = householdRepository.findById(user.getHousehold().getId())
                .orElseThrow(() -> new IllegalArgumentException("User's household not found"));
        List<ShoppingItemDto> results = new ArrayList<>();
        for (ShoppingItem item : items) {
            if (item == null || item.getName() == null || item.getName().isBlank()) continue;
            results.add(createOrMergeItem(item, household));
        }
        return results;
    }

    private ShoppingItemDto createOrMergeItem(ShoppingItem shoppingItem, Household household) {
        String cleanName = GroceryNameNormalizer.cleanDisplayName(shoppingItem.getName());
        if (cleanName.isEmpty()) {
            throw new IllegalArgumentException("Shopping item name cannot be empty");
        }

        Store store = shoppingItem.getStore() != null ? shoppingItem.getStore() : Store.AUTRE;
        ShoppingPeriod period = shoppingItem.getPeriod() != null ? shoppingItem.getPeriod() : ShoppingPeriod.CURRENT;
        double qty = (shoppingItem.getQuantity() != null && shoppingItem.getQuantity() > 0)
                ? shoppingItem.getQuantity()
                : 1.0;
        String cleanNote = (shoppingItem.getNote() != null && !shoppingItem.getNote().isBlank())
                ? shoppingItem.getNote().trim()
                : null;

        GroceryCatalogItem catalogItem = groceryCatalogService.recordItem(household, cleanName, store, null);
        String canonicalName = catalogItem != null ? catalogItem.getName() : cleanName;
        String targetSkel = GroceryNameNormalizer.toSkeletonKey(canonicalName);

        List<ShoppingItem> existingInPeriod = repository.findAllNotBoughtByHouseholdIdAndPeriod(household.getId(), period);
        ShoppingItem match = findMatchingItem(existingInPeriod, store, targetSkel);

        if (match != null) {
            double currentQty = match.getQuantity() != null && match.getQuantity() > 0 ? match.getQuantity() : 1.0;
            match.setQuantity(currentQty + qty);
            match.setNote(mergeNotes(match.getNote(), cleanNote));
            return new ShoppingItemDto(repository.save(match));
        }

        ShoppingItem toCreate = new ShoppingItem();
        toCreate.setHousehold(household);
        toCreate.setName(canonicalName);
        toCreate.setStore(store);
        toCreate.setType(shoppingItem.getType() != null ? shoppingItem.getType() : ItemType.GROCERY);
        toCreate.setQuantity(qty);
        toCreate.setBought(false);
        toCreate.setPeriod(period);
        toCreate.setNote(cleanNote);

        return new ShoppingItemDto(repository.save(toCreate));
    }

    public void updateQuantity(Long id, Double newQuantity, CTMUser user) {
        Long householdId = user.getHousehold().getId();
        ShoppingItem shoppingItem = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(NoSuchElementException::new);

        shoppingItem.setQuantity(newQuantity != null ? Math.max(1.0, newQuantity) : 1.0);
        repository.save(shoppingItem);
    }

    @Transactional
    public ShoppingItemDto movePeriod(Long id, ShoppingPeriod targetPeriod, CTMUser user) {
        if (targetPeriod == null) {
            throw new IllegalArgumentException("targetPeriod is required");
        }
        Long householdId = user.getHousehold().getId();
        ShoppingItem item = repository.findByIdAndHouseholdId(id, householdId)
                .orElseThrow(NoSuchElementException::new);

        ShoppingPeriod currentPeriod = item.getPeriod() != null ? item.getPeriod() : ShoppingPeriod.CURRENT;
        if (currentPeriod == targetPeriod) {
            return new ShoppingItemDto(item);
        }

        String itemSkel = GroceryNameNormalizer.toSkeletonKey(item.getName());
        Store store = item.getStore() != null ? item.getStore() : Store.AUTRE;
        List<ShoppingItem> targetList = repository.findAllNotBoughtByHouseholdIdAndPeriod(householdId, targetPeriod);
        ShoppingItem existingTarget = findMatchingItem(targetList, store, itemSkel);

        if (existingTarget != null && !Objects.equals(existingTarget.getId(), item.getId())) {
            double qtyA = existingTarget.getQuantity() != null ? existingTarget.getQuantity() : 1.0;
            double qtyB = item.getQuantity() != null ? item.getQuantity() : 1.0;
            existingTarget.setQuantity(qtyA + qtyB);
            existingTarget.setNote(mergeNotes(existingTarget.getNote(), item.getNote()));
            repository.save(existingTarget);
            repository.delete(item);
            return new ShoppingItemDto(existingTarget);
        }

        item.setPeriod(targetPeriod);
        return new ShoppingItemDto(repository.save(item));
    }

    @Transactional
    public List<ShoppingItemDto> mergeUpcomingToCurrent(CTMUser user) {
        Long householdId = user.getHousehold().getId();
        List<ShoppingItem> upcomingItems = repository.findAllNotBoughtByHouseholdIdAndPeriod(householdId, ShoppingPeriod.UPCOMING);
        List<ShoppingItem> currentItems = new ArrayList<>(
                repository.findAllNotBoughtByHouseholdIdAndPeriod(householdId, ShoppingPeriod.CURRENT)
        );

        for (ShoppingItem upcoming : upcomingItems) {
            Store store = upcoming.getStore() != null ? upcoming.getStore() : Store.AUTRE;
            String skel = GroceryNameNormalizer.toSkeletonKey(upcoming.getName());
            ShoppingItem match = findMatchingItem(currentItems, store, skel);

            if (match != null) {
                double qtyA = match.getQuantity() != null ? match.getQuantity() : 1.0;
                double qtyB = upcoming.getQuantity() != null ? upcoming.getQuantity() : 1.0;
                match.setQuantity(qtyA + qtyB);
                match.setNote(mergeNotes(match.getNote(), upcoming.getNote()));
                repository.save(match);
                repository.delete(upcoming);
            } else {
                upcoming.setPeriod(ShoppingPeriod.CURRENT);
                ShoppingItem saved = repository.save(upcoming);
                currentItems.add(saved);
            }
        }

        return listByNotBought(user, null);
    }

    private ShoppingItem findMatchingItem(List<ShoppingItem> candidates, Store store, String targetSkel) {
        for (ShoppingItem candidate : candidates) {
            Store candidateStore = candidate.getStore() != null ? candidate.getStore() : Store.AUTRE;
            if (candidateStore != store) continue;
            String candidateSkel = GroceryNameNormalizer.toSkeletonKey(candidate.getName());
            if (GroceryNameNormalizer.areCloseMatch(targetSkel, candidateSkel)) {
                return candidate;
            }
        }
        return null;
    }

    private String mergeNotes(String existingNote, String incomingNote) {
        if (incomingNote == null || incomingNote.isBlank()) return existingNote;
        if (existingNote == null || existingNote.isBlank()) return incomingNote;
        if (existingNote.equalsIgnoreCase(incomingNote) || existingNote.contains(incomingNote)) {
            return existingNote;
        }
        return existingNote + " + " + incomingNote;
    }
}
