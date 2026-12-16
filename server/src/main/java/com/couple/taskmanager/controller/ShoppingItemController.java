package com.couple.taskmanager.controller;

import com.couple.taskmanager.enums.ShoppingPeriod;
import com.couple.taskmanager.model.*;
import com.couple.taskmanager.model.dto.GrocerySuggestionDto;
import com.couple.taskmanager.model.dto.ShoppingItemDto;
import com.couple.taskmanager.service.ShoppingItemService;
import com.couple.taskmanager.service.GroceryPriceService;
import com.couple.taskmanager.service.ReefPriceSource;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/shopping-list")
public class ShoppingItemController extends GenericController<ShoppingItem, ShoppingItemDto, ShoppingItemService> {
    @org.springframework.beans.factory.annotation.Autowired
    private GroceryPriceService groceryPrices;

    @org.springframework.beans.factory.annotation.Autowired
    private ReefPriceSource reef;

    @PostMapping("/branches")
    public ReefPriceSource.Batch<ReefPriceSource.Branch> branches(@RequestBody PriceQuery query) {
        return reef.branches(query.name());
    }

    public record PriceQuery(String name) {}

    @PostMapping("/prices")
    public GroceryPriceService.Result prices(@RequestBody PriceQuery query, @AuthenticationPrincipal CTMUser user) {
        return groceryPrices.compare(query.name(), user.getHousehold().getGroceryPreferences());
    }

    @PostMapping("/changes")
    public Long applyChange(@RequestBody ShoppingItemService.Change change,
                            @AuthenticationPrincipal CTMUser user) {
        return service.applyChange(change, user);
    }

    @GetMapping("/name/suggestions")
    public List<String> getSuggestions(@AuthenticationPrincipal UserDetails userDetails) {
        return service.listNameSuggestions((CTMUser) userDetails);
    }

    @GetMapping("/suggestions")
    public List<GrocerySuggestionDto> searchSuggestions(
            @RequestParam(value = "query", required = false, defaultValue = "") String query,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.searchSuggestions((CTMUser) userDetails, query);
    }

    @DeleteMapping("/suggestions/{id}")
    public void hideSuggestion(@PathVariable("id") Long id, @AuthenticationPrincipal UserDetails userDetails) {
        service.hideSuggestion(id, (CTMUser) userDetails);
    }

    @GetMapping("/not-bought")
    public List<ShoppingItemDto> listNotBought(
            @RequestParam(value = "period", required = false) ShoppingPeriod period,
            @AuthenticationPrincipal UserDetails userDetails){
        return service.listByNotBought((CTMUser) userDetails, period);
    }

    @PostMapping("/batch")
    public List<ShoppingItemDto> createBatch(
            @RequestBody List<ShoppingItem> items,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.createBatch(items, (CTMUser) userDetails);
    }

    @PostMapping("/match-stores")
    public java.util.Map<String, GrocerySuggestionDto> matchStores(
            @RequestBody List<String> ingredientNames,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.resolvePreferredStores((CTMUser) userDetails, ingredientNames);
    }

    @PutMapping("/{id}/quantity")
    public void updateQuantity(@PathVariable("id") Long id, @RequestBody Double newQuantity, @AuthenticationPrincipal UserDetails userDetails){
        service.updateQuantity(id, newQuantity, (CTMUser) userDetails);
    }

    @PutMapping("/{id}/period")
    public ShoppingItemDto movePeriod(
            @PathVariable("id") Long id,
            @RequestParam("period") ShoppingPeriod period,
            @AuthenticationPrincipal UserDetails userDetails) {
        return service.movePeriod(id, period, (CTMUser) userDetails);
    }

    @PostMapping("/merge-upcoming")
    public List<ShoppingItemDto> mergeUpcomingToCurrent(@AuthenticationPrincipal UserDetails userDetails) {
        return service.mergeUpcomingToCurrent((CTMUser) userDetails);
    }
}
