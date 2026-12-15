# Grocery price lookup

The French **Prix** button sends only the selected name (or the edited search term) to `POST /shopping-list/prices`. The Spring service queries Flipp's regional flyer backend ([BackflippPriceSource](src/main/java/com/couple/taskmanager/service/BackflippPriceSource.java)) on demand for current and upcoming Québec circular specials across Maxi, Super C, Metro, IGA, Provigo and Walmart. A lookup never saves changes to shopping items or the offline queue. No Ollama service is needed.

## Configuration

Backflipp works out of the box with no API token using Québec postal code `J5M1A1` (`Québec`). Override it on the backend if serving a different market:

| Variable / Property | Default | Purpose |
| --- | --- | --- |
| `SHOPPING_BACKFLIPP_POSTAL` / `shopping.backflipp.postal` | `J5M1A1` | Canadian postal code used for regional flyers |
| `SHOPPING_BACKFLIPP_REGION` / `shopping.backflipp.region` | `Québec` | Public region label displayed on flyer cards |

## Interpreting the results

* Flyer results show current circular prices (and upcoming-week flyers labeled with their start date). Items without an active circular deal still provide direct search shortcuts for Maxi, Super C, Metro, IGA, Provigo and Walmart.
* Direct retailer links (`maxi.ca/p/...`, `superc.ca/.../p/...`, `metro.ca/.../p/...`, `commerce.iga.net/fr/produit/...`, `walmart.ca/.../ip/...`) are shown when provided by the flyer item; circular cutouts without a seller URL link cleanly to the corresponding Flipp flyer item (`https://flipp.com/fr-ca/flyer/...`).
* The comparison sorts simple weights and volumes by cost per 100 g or 100 ml. Conditional offers, multipacks and variable-weight ranges stay out of automatic unit ranking.
* Responses are cached in server memory for up to 200 queries over 15 minutes so Backflipp is never overloaded.

## Verification

From `server/`: `mvn test`
From `client/`: `npx vitest run --config vitest.shopping.config.mjs` and `npx ng build --configuration=production`
