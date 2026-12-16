import type { PriceResult } from '../shopping-planning/shopping-list/price-comparison';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../environment';
import { GrocerySuggestion, ShoppingItem, ShoppingPeriod, Store } from '../model/shopping-item';

export interface ShoppingChange {
  key: string;
  id: number;
  action: 'ADD' | 'BUY' | 'QUANTITY' | 'MOVE' | 'STORE';
  name?: string;
  store?: Store;
  quantity?: number;
  period?: ShoppingPeriod;
}

@Injectable({
  providedIn: 'root'
})
export class ShoppingService {
  readonly baseUrl: string = `${environment.apiUrl}shopping-list`;
  constructor(private http: HttpClient) { }


  findBranches(name: string) {
    return this.http.post<{ items: { store: string; id: string; label: string }[]; status: string }>(
      this.baseUrl + '/branches', { name });
  }

  comparePrices(name: string) {
    return this.http.post<PriceResult>(this.baseUrl + '/prices', { name });
  }

  applyChange(change: ShoppingChange, householdId: number, memberId: number): Observable<number> {
    return this.http.post<number>(this.baseUrl + '/changes', { ...change, householdId, memberId });
  }

  retrieveShoppingItem(id: number): Observable<ShoppingItem> {
    return this.http.get<ShoppingItem>(`${this.baseUrl}/${id}`);
  }

  retrieveShoppingList(): Observable<ShoppingItem[]> {
    return this.http.get<ShoppingItem[]>(this.baseUrl);
  }
  retrieveShoppingListNotBought(period?: ShoppingPeriod): Observable<ShoppingItem[]> {
    let params = new HttpParams();
    if (period) {
      params = params.set('period', period);
    }
    return this.http.get<ShoppingItem[]>(`${this.baseUrl}/not-bought`, { params });
  }

  addShoppingItem(item: ShoppingItem): Observable<ShoppingItem>{
    return this.http.post<ShoppingItem>(this.baseUrl, item);
  }

  addShoppingItemsBatch(items: ShoppingItem[]): Observable<ShoppingItem[]> {
    return this.http.post<ShoppingItem[]>(`${this.baseUrl}/batch`, items);
  }

  matchStoresForIngredients(
    ingredientNames: string[]
  ): Observable<Record<string, GrocerySuggestion>> {
    return this.http.post<Record<string, GrocerySuggestion>>(
      `${this.baseUrl}/match-stores`,
      ingredientNames
    );
  }

  deleteShoppingItem(shoppingItemId: number): Observable<ShoppingItem>{
    return this.http.delete<ShoppingItem>(`${this.baseUrl}/${shoppingItemId}`);
  }

  updateShoppingItem(shoppingItem: ShoppingItem): Observable<ShoppingItem>{
    return this.http.put<ShoppingItem>(`${this.baseUrl}/${shoppingItem.id}`, shoppingItem);
  }

  listNameSuggestions(): Observable<string[]> {
    return this.http.get<string[]>(`${this.baseUrl}/name/suggestions`);
  }

  searchSuggestions(query: string = ''): Observable<GrocerySuggestion[]> {
    const params = new HttpParams().set('query', query || '');
    return this.http.get<GrocerySuggestion[]>(`${this.baseUrl}/suggestions`, { params });
  }

  hideSuggestion(id: number): Observable<void> {
    return this.http.delete<void>(`${this.baseUrl}/suggestions/${id}`);
  }

  updateQuantity(id: number, quantity: number): Observable<void> {
    return this.http.put<void>(`${this.baseUrl}/${id}/quantity`, quantity);
  }

  moveItemPeriod(id: number, period: ShoppingPeriod): Observable<ShoppingItem> {
    const params = new HttpParams().set('period', period);
    return this.http.put<ShoppingItem>(`${this.baseUrl}/${id}/period`, null, { params });
  }

  mergeUpcomingToCurrent(): Observable<ShoppingItem[]> {
    return this.http.post<ShoppingItem[]>(`${this.baseUrl}/merge-upcoming`, {});
  }

  static shoppingListSuggestionsEndPoint(){
    return `${environment.apiUrl}shopping-list/name/suggestions`;
  }

  static shoppingListUpdateQuantityEndpoint(){
    return `${environment.apiUrl}shopping-list`
  }

  getStoreEnumValues(): Store[] {
    return Object.values(Store); // Return array of enum values
  }
}
