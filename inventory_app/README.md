# Angela's Inventory App

An inventory app with a Python + SQLite backend and an installable Progressive Web App (PWA) frontend.

## Run locally

1. Install Python 3.
2. Run `./start.sh` (or `python3 server.py`).
3. Open `http://127.0.0.1:8000` in your browser.
4. Open the browser's install menu to install the app on a supported device.

The server must be running for the app to work. The frontend talks directly to the API on the same server:

- `GET /api/items` — list items (add `?low_stock=1` for low-stock only)
- `POST /api/items` — create an item (`sku`, `name`, `unit`, `reorder_level`, `quantity` — starting quantity, default 0; a starting quantity over 0 is recorded as an "Initial stock" movement)
- `GET /api/movements?limit=50` — recent movement history
- `POST /api/movements` — record a movement (`item_id`, `action` `in`/`out`/`adjust`, `quantity`, `reason`)

Inventory is stored in `data/inventory.db` (SQLite). Reloading the page re-reads it from the server, so stock levels and history persist.

## Offline behavior

- The service worker caches only the app shell (HTML, JavaScript, manifest, and icon), so the app still opens without a connection. It never caches `/api/*` responses — inventory data always comes fresh from the server.
- Inventory data requires the local server. If the server is not running, the app shows an error instead of stale or local-only data.

## Important data boundaries

- The server binds to `127.0.0.1` only, on purpose: it lives on the device it runs on. There is **no auth on the API yet** — anyone who can reach the server can read and change inventory. Do not change the bind to `0.0.0.0` or expose it beyond the device / a private Tailscale address without adding auth first.
- Inventory is stored in the server's SQLite database, not in the browser. Clearing browser/site data does not erase inventory — but it also does not back it up. Export/backup and cross-device synchronization are not implemented yet.
- Older versions of this app stored inventory in the browser's IndexedDB. That data is left untouched in the browser but is no longer read; the SQLite database is the only inventory store now. If you had items only in IndexedDB, re-enter them through the app (or ask for a one-time import) — they will not appear on their own.

## Project files

- `ui/index.html` — application interface
- `ui/app.js` — inventory logic, wired to the API with `fetch()`
- `ui/sw.js` — offline app-shell cache (never caches `/api/*`)
- `ui/manifest.webmanifest` — install metadata
- `ui/icon.svg` — app icon
- `server.py` — local static server and API routes (binds `127.0.0.1:8000`)
- `inventory_service.py` — SQLite inventory service
- `data/inventory.db` — created automatically by the Python service
