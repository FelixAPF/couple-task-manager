package com.couple.taskmanager.service;

import com.couple.taskmanager.enums.ItemType;
import com.couple.taskmanager.enums.ShoppingPeriod;
import com.couple.taskmanager.enums.Store;
import com.couple.taskmanager.model.CTMUser;
import com.couple.taskmanager.model.GroceryCatalogItem;
import com.couple.taskmanager.model.Household;
import com.couple.taskmanager.model.ShoppingItem;
import com.couple.taskmanager.model.dto.ShoppingItemDto;
import com.couple.taskmanager.repository.HouseholdRepository;
import com.couple.taskmanager.repository.ShoppingItemRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class ShoppingItemServiceTest {

    @Mock
    private ShoppingItemRepository repository;

    @Mock
    private HouseholdRepository householdRepository;

    @Mock
    private GroceryCatalogService groceryCatalogService;

    @Mock
    private com.couple.taskmanager.repository.ShoppingReceiptRepository receipts;

    @Test
    void replayDoesNotApplyQuantityTwice() {
        var item = new ShoppingItem(10L, "Milk", false, Store.MAXI, ItemType.GROCERY, 3.0,
                ShoppingPeriod.CURRENT, null, household);
        var change = new ShoppingItemService.Change(java.util.UUID.randomUUID(), 42L, 1L,
                ShoppingItemService.Action.QUANTITY, 10L, null, null, 1.0, null);
        when(householdRepository.lockForShopping(42L)).thenReturn(Optional.of(household));
        when(repository.findByIdAndHouseholdId(10L, 42L)).thenReturn(Optional.of(item));
        assertEquals(10L, service.applyChange(change, user));
        var receipt = org.mockito.ArgumentCaptor.forClass(com.couple.taskmanager.model.ShoppingReceipt.class);
        verify(receipts).save(receipt.capture());
        when(receipts.findById(receipt.getValue().getOperationKey())).thenReturn(Optional.of(receipt.getValue()));
        assertEquals(10L, service.applyChange(change, user));
        assertEquals(4.0, item.getQuantity());
    }

    @Test
    void skipAlreadyPurchasedItem() {
        when(householdRepository.lockForShopping(42L)).thenReturn(Optional.of(household));
        var change = new ShoppingItemService.Change(java.util.UUID.randomUUID(), 42L, 1L,
                ShoppingItemService.Action.MOVE, 10L, null, null, null, ShoppingPeriod.UPCOMING);
        assertEquals(0L, service.applyChange(change, user));
    }

    @Test
    void assigningStoreMergesMatchingRowAndReturnsItsId() {
        var item = new ShoppingItem(10L,"Lait",false,Store.MAXI,ItemType.GROCERY,1.0,
                ShoppingPeriod.CURRENT,"2%",household);
        var other = new ShoppingItem(11L,"Lait",false,Store.SUPER_C,ItemType.GROCERY,2.0,
                ShoppingPeriod.CURRENT,null,household);
        when(householdRepository.lockForShopping(42L)).thenReturn(Optional.of(household));
        when(repository.findByIdAndHouseholdId(10L,42L)).thenReturn(Optional.of(item));
        when(repository.findAllNotBoughtByHouseholdIdAndPeriod(42L,ShoppingPeriod.CURRENT))
                .thenReturn(java.util.List.of(item,other));
        var change = new ShoppingItemService.Change(java.util.UUID.randomUUID(),42L,1L,
                ShoppingItemService.Action.STORE,10L,null,Store.SUPER_C,null,null);
        assertEquals(11L, service.applyChange(change,user));
        assertEquals(3.0, other.getQuantity());
        assertEquals("2%", other.getNote());
        assertEquals(false, other.getBought());
        verify(repository).delete(item);
    }

    @InjectMocks
    private ShoppingItemService service;

    private Household household;
    private CTMUser user;

    @BeforeEach
    void setup() {
        household = new Household();
        household.setId(42L);
        user = new CTMUser();
        user.setId(1L);
        user.setHousehold(household);
    }

    @Test
    void createMergesWithExistingMatchingItemInSameStoreAndPeriod() {
        ShoppingItem existing = new ShoppingItem(
                10L, "Mozzarella", false, Store.MAXI, ItemType.GROCERY, 1.0,
                ShoppingPeriod.CURRENT, null, household
        );

        GroceryCatalogItem catalog = new GroceryCatalogItem();
        catalog.setName("Mozzarella");

        when(householdRepository.findById(42L)).thenReturn(Optional.of(household));
        when(groceryCatalogService.recordItem(household, "Mozarela", Store.MAXI, null)).thenReturn(catalog);
        when(repository.findAllNotBoughtByHouseholdIdAndPeriod(42L, ShoppingPeriod.CURRENT))
                .thenReturn(List.of(existing));
        when(repository.save(any(ShoppingItem.class))).thenAnswer(inv -> inv.getArgument(0));

        ShoppingItem incoming = new ShoppingItem();
        incoming.setName("mozarela");
        incoming.setStore(Store.MAXI);
        incoming.setQuantity(2.0);
        incoming.setPeriod(ShoppingPeriod.CURRENT);

        ShoppingItemDto result = service.create(incoming, user);

        assertEquals("Mozzarella", result.getName());
        assertEquals(3.0, result.getQuantity());
        verify(repository, times(1)).save(existing);
    }

    @Test
    void mergeUpcomingToCurrentCombinesDuplicatesAndMovesUniqueItems() {
        ShoppingItem currentTomato = new ShoppingItem(
                1L, "Tomates", false, Store.IGA, ItemType.GROCERY, 2.0,
                ShoppingPeriod.CURRENT, null, household
        );
        ShoppingItem upcomingTomato = new ShoppingItem(
                2L, "tomate", false, Store.IGA, ItemType.GROCERY, 3.0,
                ShoppingPeriod.UPCOMING, null, household
        );
        ShoppingItem upcomingOliveOil = new ShoppingItem(
                3L, "Huile d'olive", false, Store.COSTCO, ItemType.GROCERY, 1.0,
                ShoppingPeriod.UPCOMING, "1 c. à soupe", household
        );

        when(repository.findAllNotBoughtByHouseholdIdAndPeriod(42L, ShoppingPeriod.UPCOMING))
                .thenReturn(List.of(upcomingTomato, upcomingOliveOil));
        when(repository.findAllNotBoughtByHouseholdIdAndPeriod(42L, ShoppingPeriod.CURRENT))
                .thenReturn(List.of(currentTomato));
        when(repository.save(any(ShoppingItem.class))).thenAnswer(inv -> inv.getArgument(0));
        when(repository.findAllByBoughtFalseAndHouseholdId(42L))
                .thenReturn(List.of(currentTomato, upcomingOliveOil));

        List<ShoppingItemDto> merged = service.mergeUpcomingToCurrent(user);

        assertEquals(5.0, currentTomato.getQuantity());
        assertEquals(ShoppingPeriod.CURRENT, upcomingOliveOil.getPeriod());
        verify(repository).delete(upcomingTomato);
        assertEquals(2, merged.size());
    }
}
