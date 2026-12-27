import { REACHABILITY_CHECK } from '../service/offline-state.service';
import { Injectable, inject } from '@angular/core';
import {
  HttpRequest,
  HttpEvent,
  HttpInterceptor,
} from '@angular/common/http';
import { Observable } from 'rxjs';
import { finalize } from 'rxjs/operators';
import { LoadingService } from '../service/loading/loading.service'; 
import { ShoppingService } from '../service/shopping.service';
import { RecipeService } from '../service/recipe.service';

@Injectable()
export class LoadingInterceptor implements HttpInterceptor {

  private loadingService = inject(LoadingService);
  
  excludedLoadEndpoints: string[] =  [ 
    ShoppingService.shoppingListSuggestionsEndPoint(), 
    ShoppingService.shoppingListUpdateQuantityEndpoint(), 
    RecipeService.randomRecipeEndpoint(), 
    '/travel',
    '/finance'
  ];

  intercept(request: HttpRequest<any>, next: any): Observable<HttpEvent<any>> {
    if (request.context.get(REACHABILITY_CHECK)) return next.handle(request);
    if(this.excludedLoadEndpoints.includes(request.url) || 
       this.excludedLoadEndpoints.some((endpoint) => request.url.startsWith(endpoint)) || 
       request.url.includes('travel') || 
       request.url.includes('finance') || 
       request.url.includes('notifications/unread-count') ||
       (request.method === 'GET' && request.url.endsWith('api/receipts')) ||
       request.url.includes('api/receipts/analyze') ||
       request.url.includes('api/receipts/ai-health')) { 
      
      return next.handle(request);
    }

    this.loadingService.setLoading(true, request.url);

    return next.handle(request).pipe(
      finalize(() => {
        this.loadingService.setLoading(false, request.url);
      })
    );
  }
}