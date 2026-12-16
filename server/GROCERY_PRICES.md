# Grocery price lookup

Open **Prix → Mes magasins** on a shopping-list row. Enter a Québec postal code for regional flyers. Search by city (recommended for IGA) or postal prefix, then select one branch per preferred retailer. You can also enter retailer branch numbers manually. IGA numbers have four digits, including leading zeros. Saving applies to the whole household and runs the comparison again. Clear all selections to return to general flyer searches.

**Prix** sends the item name or edited search to POST /shopping-list/prices. Branch discovery uses POST /shopping-list/branches. The server sends search terms and selected branch IDs to ReefAPI, a city or postal prefix for directory lookups, and the configured postal code to Backflipp for regional searches. Viewing results never changes a list row. **Choisir** queues a store change using the existing offline queue. It preserves the shopping period and combines quantities and notes when a matching row already exists at the target store. It does not replace the item name or mark it purchased.

## Enable branch prices

Set REEF_API_KEY in the Spring server environment and restart the server. Keep it out of Angular and source control. No Ollama service is required. Normal Hibernate schema update adds household preference columns and a grocery credit usage table.

* The server requests selected branches in parallel. It caches successful responses in memory until Toronto midnight, with up to 128 entries. Concurrent identical requests share a single call. A server restart clears this cache.
* SHOPPING_REEF_CREDIT_LIMIT defaults to 1000 estimated credits across all households. It is cumulative and stored in the database. It does not reset automatically. Set it to zero to stop new calls. Increase it only after checking the provider balance.
* The local estimate reserves 2 credits each for Maxi and IGA searches, 3 each for Metro and Super C, and 7 for a full directory lookup. Failed calls still count locally. The counter does not track external usage or provider pricing changes. See [ReefAPI pricing](https://reefapi.com/pricing).
* Results show retailer links, images and regular prices when provided. “Même produit” requires matching barcodes and equivalent measured pack sizes across stores. Cheaper alternatives use the lowest comparable unit price among these matched products. Other search results can differ in brand or ingredients.

## Flyer fallback

Missing credentials, empty results, failed lookups and exhausted budgets leave the flyer sources and retailer search links available. The server filters results to selected chains when configured. Flyer prices are regional and may differ from the in-store price.

Backflipp is configured with no API token using Québec postal code `J5M1A1` (`Québec`). Override it on the backend if serving a different market:

| Variable / Property | Default | Purpose |
| --- | --- | --- |
| `SHOPPING_BACKFLIPP_POSTAL` / `shopping.backflipp.postal` | `J5M1A1` | Canadian postal code used for regional flyers |
| `SHOPPING_BACKFLIPP_REGION` / `shopping.backflipp.region` | `Québec` | Public region label displayed on flyer cards |

## Interpreting the results

* Flyer results show active circular prices only. Items without an active circular deal still provide direct search shortcuts for Maxi, Super C, Metro, IGA, Provigo and Walmart.
* Direct retailer links (`maxi.ca/p/...`, `superc.ca/.../p/...`, `metro.ca/.../p/...`, `commerce.iga.net/fr/produit/...`, `walmart.ca/.../ip/...`) are shown when provided by the flyer item; circular cutouts without a seller URL link cleanly to the corresponding Flipp flyer item (`https://flipp.com/fr-ca/flyer/...`).
* The comparison sorts simple weights and volumes by cost per 100 g or 100 ml. Conditional offers, multipacks and variable-weight ranges stay out of automatic unit ranking.
* The fallback cache holds up to 200 queries for 15 minutes, separated by postal code.

## Verification

From `server/`: `mvn test`
From `client/`: `npx vitest run --config vitest.shopping.config.mjs` and `npx ng build --configuration=production`
