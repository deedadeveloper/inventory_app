# Angela's Inventory App

An offline-first inventory app with an installable Progressive Web App (PWA) frontend.

## Run locally

1. Install Python 3.
2. Run `./start.sh` (or `python server.py`).
3. Open `http://127.0.0.1:8000` in your browser.
4. Open the browser's install menu to install the app on a supported device.

The local server only delivers the app files. Inventory records are stored in the browser's IndexedDB database on that device; stock entry, stock removal, adjustments, search, and movement history work without an internet connection after the first successful load.

## Offline behavior

- The service worker caches the app shell (HTML, JavaScript, manifest, and icon).
- IndexedDB stores inventory items and movement history locally.
- Existing data in the old `angelas_inventory_v1` localStorage key is imported once when the new database is empty. The legacy key is deliberately retained as a backup.
- The app can be installed and launched after it has been loaded once while online (or served from localhost).

## Important data boundaries

- Local browser data belongs to that browser profile on that device. It is not automatically shared with another phone or computer.
- Clearing browser/site data can erase the local inventory. Export/backup and cross-device synchronization are not implemented yet.
- The Python SQLite API remains available as a separate backend foundation, but this frontend currently uses IndexedDB and does not synchronize with that API.

## Project files

- `ui/index.html` — application interface
- `ui/app.js` — inventory logic and IndexedDB persistence
- `ui/sw.js` — offline app-shell cache
- `ui/manifest.webmanifest` — install metadata
- `ui/icon.svg` — app icon
- `server.py` — local static server and existing API routes
- `inventory_service.py` — SQLite inventory service
- `data/inventory.db` — created automatically by the Python service
