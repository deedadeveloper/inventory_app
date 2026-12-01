import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from inventory_service import InventoryService

BASE_DIR = Path(__file__).resolve().parent
UI_DIR = BASE_DIR / "ui"
DB_PATH = BASE_DIR / "data" / "inventory.db"

HOST = "127.0.0.1"
PORT = 8000


class InventoryRequestHandler(BaseHTTPRequestHandler):
    service: InventoryService

    def log_message(self, format: str, *args) -> None:
        print(f"[inventory] {self.address_string()} - {format % args}")

    def _send_json(self, status_code: int, payload: dict) -> None:
        raw = json.dumps(payload).encode("utf-8")
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(raw)

    def _send_file(self, file_path: Path, content_type: str) -> None:
        resolved = file_path.resolve()
        if UI_DIR.resolve() not in resolved.parents or not resolved.is_file():
            self._send_json(404, {"error": "File not found."})
            return

        data = resolved.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _read_json_body(self) -> dict:
        length_header = self.headers.get("Content-Length", "0")
        try:
            length = int(length_header)
        except ValueError as exc:
            raise ValueError("Invalid Content-Length header.") from exc

        if length <= 0:
            raise ValueError("Request body is required.")
        if length > 1_048_576:
            raise ValueError("Request body too large.")

        raw_body = self.rfile.read(length)
        try:
            data = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("Invalid JSON body.") from exc

        if not isinstance(data, dict):
            raise ValueError("JSON body must be an object.")
        return data

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        if path in ("/", "/index.html"):
            self._send_file(UI_DIR / "index.html", "text/html; charset=utf-8")
            return
        static_files = {
            "/app.js": ("app.js", "application/javascript; charset=utf-8"),
            "/sw.js": ("sw.js", "application/javascript; charset=utf-8"),
            "/manifest.webmanifest": ("manifest.webmanifest", "application/manifest+json; charset=utf-8"),
            "/icon.svg": ("icon.svg", "image/svg+xml"),
        }
        if path in static_files:
            filename, content_type = static_files[path]
            self._send_file(UI_DIR / filename, content_type)
            return

        if path == "/api/items":
            low_stock_raw = (query.get("low_stock", ["0"])[0] or "").strip().lower()
            low_stock_only = low_stock_raw in {"1", "true", "yes"}
            try:
                items = self.service.list_items(low_stock_only=low_stock_only)
                self._send_json(200, {"items": items})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if path == "/api/movements":
            limit_raw = query.get("limit", ["100"])[0]
            try:
                limit = int(limit_raw)
            except ValueError:
                self._send_json(400, {"error": "Limit must be an integer."})
                return
            try:
                movements = self.service.list_movements(limit=limit)
                self._send_json(200, {"movements": movements})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        self._send_json(404, {"error": "Endpoint not found."})

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path

        try:
            payload = self._read_json_body()
        except ValueError as exc:
            self._send_json(400, {"error": str(exc)})
            return

        if path == "/api/items":
            try:
                item = self.service.create_item(
                    sku=payload.get("sku", ""),
                    name=payload.get("name", ""),
                    unit=payload.get("unit", "units"),
                    reorder_level=payload.get("reorder_level", 0),
                    quantity=payload.get("quantity", 0),
                )
                self._send_json(201, {"item": item})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        if path == "/api/movements":
            if "item_id" not in payload or "action" not in payload or "quantity" not in payload:
                self._send_json(400, {"error": "item_id, action, and quantity are required."})
                return
            try:
                result = self.service.record_movement(
                    item_id=payload["item_id"],
                    action=payload["action"],
                    quantity=payload["quantity"],
                    reason=payload.get("reason", ""),
                )
                self._send_json(201, result)
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})
            return

        self._send_json(404, {"error": "Endpoint not found."})


def main() -> None:
    service = InventoryService(DB_PATH)
    InventoryRequestHandler.service = service
    server = ThreadingHTTPServer((HOST, PORT), InventoryRequestHandler)
    print(f"Inventory server running at http://{HOST}:{PORT}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down inventory server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
