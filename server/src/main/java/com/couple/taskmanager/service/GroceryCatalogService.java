package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.Store;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.GrocerySuggestionDto;
import com.couple.taskmanager.repository.GroceryCatalogRepository;
import com.couple.taskmanager.repository.RecipeRepository;
import com.couple.taskmanager.repository.ShoppingItemRepository;
import com.couple.taskmanager.utils.GroceryNameNormalizer;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

@Service
public class GroceryCatalogService {

    @Autowired
    private GroceryCatalogRepository catalogRepository;

    @Autowired
    private ShoppingItemRepository shoppingItemRepository;

    @Autowired
    private RecipeRepository recipeRepository;

    /**
     * Ensures a household's catalog is initialized once from its own
     * historical shopping items and recipe ingredients (strictly household-scoped).
     */
    @Transactional
    public void ensureHouseholdCatalogInitialized(Household household) {
        if (household == null || household.getId() == null) return;
        Long householdId = household.getId();
        if (catalogRepository.countByHouseholdId(householdId) > 0) {
            return;
        }

        List<ShoppingItem> history = shoppingItemRepository.findAllByHouseholdId(householdId);
        for (ShoppingItem item : history) {
            recordItemInternal(household, item.getName(), item.getStore(), null, false);
        }

        List<Recipe> recipes = recipeRepository.findAllByHouseholdId(householdId);
        for (Recipe recipe : recipes) {
            if (recipe.getIngredients() == null) continue;
            for (Ingredient ing : recipe.getIngredients()) {
                recordItemInternal(household, ing.getName(), null, ing.getUnit(), false);
            }
        }
    }

    @Transactional
    public GroceryCatalogItem recordItem(Household household, String rawName, Store store, String unit) {
        return recordItemInternal(household, rawName, store, unit, true);
    }

    private GroceryCatalogItem recordItemInternal(Household household, String rawName, Store store, String unit, boolean unhide) {
        if (household == null || household.getId() == null) return null;
        String displayName = GroceryNameNormalizer.cleanDisplayName(rawName);
        if (displayName.isEmpty()) return null;

        String normKey = GroceryNameNormalizer.toNormalizedKey(displayName);
        String skelKey = GroceryNameNormalizer.toSkeletonKey(normKey);
        if (normKey.isEmpty()) return null;

        Long householdId = household.getId();

        Optional<GroceryCatalogItem> exactOpt = catalogRepository.findByHouseholdIdAndNormalizedKey(householdId, normKey);
        GroceryCatalogItem existing = exactOpt.orElse(null);

        if (existing == null && !skelKey.isEmpty()) {
            List<GroceryCatalogItem> skelMatches = catalogRepository.findAllByHouseholdIdAndSkeletonKey(householdId, skelKey);
            if (!skelMatches.isEmpty()) {
                existing = skelMatches.stream()
                        .max(Comparator.comparingInt(item -> item.getUsageCount() != null ? item.getUsageCount() : 0))
                        .orElse(skelMatches.get(0));
            }
        }

        if (existing == null && skelKey.length() >= 6) {
            List<GroceryCatalogItem> all = catalogRepository.findAllByHouseholdId(householdId);
            for (GroceryCatalogItem candidate : all) {
                if (GroceryNameNormalizer.areCloseMatch(skelKey, candidate.getSkeletonKey())) {
                    existing = candidate;
                    break;
                }
            }
        }

        Date now = new Date();
        if (existing != null) {
            existing.setUsageCount((existing.getUsageCount() != null ? existing.getUsageCount() : 0) + 1);
            existing.setLastUsedAt(now);
            if (unhide && Boolean.TRUE.equals(existing.getHidden())) {
                existing.setHidden(false);
            }
            if (store != null && (existing.getDefaultStore() == null || store != Store.AUTRE)) {
                existing.setDefaultStore(store);
            }
            if (unit != null && !unit.isBlank() && (existing.getDefaultUnit() == null || existing.getDefaultUnit().isBlank())) {
                existing.setDefaultUnit(unit.trim());
            }
            // Prefer accented spelling if existing had none and incoming has accents
            if (!GroceryNameNormalizer.hasAccents(existing.getName()) && GroceryNameNormalizer.hasAccents(displayName)) {
                existing.setName(displayName);
            }
            return catalogRepository.save(existing);
        }

        GroceryCatalogItem created = new GroceryCatalogItem();
        created.setHousehold(household);
        created.setName(displayName);
        created.setNormalizedKey(normKey);
        created.setSkeletonKey(skelKey);
        created.setDefaultStore(store);
        created.setDefaultUnit(unit != null && !unit.isBlank() ? unit.trim() : null);
        created.setUsageCount(1);
        created.setHidden(false);
        created.setLastUsedAt(now);
        return catalogRepository.save(created);
    }

    @Transactional
    public List<GrocerySuggestionDto> searchSuggestions(CTMUser user, String query) {
        if (user == null || user.getHousehold() == null) return List.of();
        ensureHouseholdCatalogInitialized(user.getHousehold());

        List<GroceryCatalogItem> items = catalogRepository
                .findAllByHouseholdIdAndHiddenFalseOrderByUsageCountDescLastUsedAtDesc(user.getHousehold().getId());

        String normQuery = GroceryNameNormalizer.toNormalizedKey(query);
        String skelQuery = GroceryNameNormalizer.toSkeletonKey(normQuery);

        // Deduplicate by skeletonKey on read as an extra safety net
        Map<String, GroceryCatalogItem> deduplicated = new LinkedHashMap<>();
        for (GroceryCatalogItem item : items) {
            String key = item.getSkeletonKey() != null && !item.getSkeletonKey().isEmpty()
                    ? item.getSkeletonKey()
                    : item.getNormalizedKey();
            deduplicated.putIfAbsent(key, item);
        }

        return deduplicated.values().stream()
                .filter(item -> {
                    if (normQuery.isEmpty()) return true;
                    return item.getNormalizedKey().contains(normQuery)
                            || item.getSkeletonKey().contains(skelQuery)
                            || GroceryNameNormalizer.areCloseMatch(skelQuery, item.getSkeletonKey());
                })
                .sorted((a, b) -> {
                    if (!normQuery.isEmpty()) {
                        boolean aStarts = a.getNormalizedKey().startsWith(normQuery) || a.getSkeletonKey().startsWith(skelQuery);
                        boolean bStarts = b.getNormalizedKey().startsWith(normQuery) || b.getSkeletonKey().startsWith(skelQuery);
                        if (aStarts != bStarts) return aStarts ? -1 : 1;
                    }
                    int usageCmp = Integer.compare(
                            b.getUsageCount() != null ? b.getUsageCount() : 0,
                            a.getUsageCount() != null ? a.getUsageCount() : 0
                    );
                    if (usageCmp != 0) return usageCmp;
                    return a.getName().compareToIgnoreCase(b.getName());
                })
                .limit(20)
                .map(GrocerySuggestionDto::new)
                .toList();
    }

    @Transactional
    public void hideSuggestion(Long id, CTMUser user) {
        if (user == null || user.getHousehold() == null) return;
        GroceryCatalogItem item = catalogRepository.findByIdAndHouseholdId(id, user.getHousehold().getId())
                .orElseThrow(() -> new NoSuchElementException("Catalog item not found"));
        item.setHidden(true);
        catalogRepository.save(item);
    }

    @Transactional
    public Map<String, GrocerySuggestionDto> resolvePreferredStores(CTMUser user, List<String> ingredientNames) {
        if (user == null || user.getHousehold() == null || ingredientNames == null || ingredientNames.isEmpty()) {
            return Map.of();
        }
        ensureHouseholdCatalogInitialized(user.getHousehold());
        List<GroceryCatalogItem> allItems = catalogRepository
                .findAllByHouseholdIdAndHiddenFalseOrderByUsageCountDescLastUsedAtDesc(user.getHousehold().getId());

        Map<String, GrocerySuggestionDto> resolved = new LinkedHashMap<>();
        for (String rawName : ingredientNames) {
            if (rawName == null || rawName.isBlank()) continue;
            String cleanName = GroceryNameNormalizer.cleanDisplayName(rawName);
            String normKey = GroceryNameNormalizer.toNormalizedKey(cleanName);
            String skelKey = GroceryNameNormalizer.toSkeletonKey(normKey);

            GroceryCatalogItem match = allItems.stream()
                    .filter(c -> normKey.equals(c.getNormalizedKey()))
                    .findFirst()
                    .orElse(null);

            if (match == null && !skelKey.isEmpty()) {
                match = allItems.stream()
                        .filter(c -> skelKey.equals(c.getSkeletonKey()))
                        .findFirst()
                        .orElse(null);
            }

            if (match == null && skelKey.length() >= 5) {
                match = allItems.stream()
                        .filter(c -> GroceryNameNormalizer.areCloseMatch(skelKey, c.getSkeletonKey()))
                        .findFirst()
                        .orElse(null);
            }

            if (match != null) {
                resolved.put(rawName, new GrocerySuggestionDto(match));
            }
        }
        return resolved;
    }
}
