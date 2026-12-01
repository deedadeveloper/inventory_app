import re
import sqlite3
from pathlib import Path

SCALE = 1000
VALID_ACTIONS = {"in", "out", "adjust"}


def to_scaled(value) -> int:
    try:
        num = float(value)
    except (TypeError, ValueError) as exc:
        raise ValueError("Quantity must be a valid number.") from exc
    if num != num or num in (float("inf"), float("-inf")):
        raise ValueError("Quantity must be finite.")
    return int(round(num * SCALE))


def from_scaled(scaled_value: int) -> float:
    return round(int(scaled_value) / SCALE, 3)


def make_auto_sku(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "-", (name or "").strip().upper()).strip("-")
    return slug[:24] or "ITEM"


class InventoryService:
    def __init__(self, db_path: str | Path):
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, isolation_level=None, timeout=5.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA busy_timeout = 5000;")
        return conn

    def _init_db(self) -> None:
        conn = self._connect()
        try:
            conn.execute("PRAGMA journal_mode = WAL;")
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS items (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sku TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    name TEXT NOT NULL,
                    unit TEXT NOT NULL DEFAULT 'units',
                    quantity_scaled INTEGER NOT NULL DEFAULT 0 CHECK (quantity_scaled >= 0),
                    reorder_level_scaled INTEGER NOT NULL DEFAULT 0 CHECK (reorder_level_scaled >= 0),
                    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
                );

                CREATE TABLE IF NOT EXISTS movements (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE RESTRICT,
                    action TEXT NOT NULL CHECK (action IN ('in', 'out', 'adjust')),
                    delta_scaled INTEGER NOT NULL,
                    resulting_qty_scaled INTEGER NOT NULL CHECK (resulting_qty_scaled >= 0),
                    reason TEXT,
                    created_at TEXT NOT NULL DEFAULT (datetime('now'))
                );
                """
            )
        finally:
            conn.close()

    def create_item(self, sku: str, name: str, unit: str = "units", reorder_level: float = 0, quantity: float = 0) -> dict:
        clean_name = (name or "").strip()
        auto_sku = not (sku or "").strip()
        clean_sku = (sku or "").strip().upper() or make_auto_sku(clean_name)
        clean_unit = (unit or "units").strip() or "units"
        reorder_scaled = to_scaled(reorder_level)
        quantity_scaled = to_scaled(quantity)

        if not clean_name:
            raise ValueError("Item name is required.")
        if reorder_scaled < 0:
            raise ValueError("Reorder level cannot be negative.")
        if quantity_scaled < 0:
            raise ValueError("Starting quantity cannot be negative.")

        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE;")
            if auto_sku:
                # Auto-generated SKUs must never collide: same name twice
                # becomes NAME, NAME-2, NAME-3, ...
                base = clean_sku
                candidate = base
                suffix = 2
                while conn.execute(
                    "SELECT 1 FROM items WHERE sku = ? COLLATE NOCASE", (candidate,)
                ).fetchone():
                    tail = f"-{suffix}"
                    candidate = base[: 24 - len(tail)] + tail
                    suffix += 1
                clean_sku = candidate
            cur = conn.execute(
                """
                INSERT INTO items (sku, name, unit, quantity_scaled, reorder_level_scaled)
                VALUES (?, ?, ?, ?, ?)
                """,
                (clean_sku, clean_name, clean_unit, quantity_scaled, reorder_scaled),
            )
            item_id = cur.lastrowid
            if quantity_scaled > 0:
                conn.execute(
                    """
                    INSERT INTO movements (item_id, action, delta_scaled, resulting_qty_scaled, reason)
                    VALUES (?, 'in', ?, ?, 'Initial stock')
                    """,
                    (item_id, quantity_scaled, quantity_scaled),
                )
            conn.execute("COMMIT;")
            return self.get_item(item_id, conn=conn)
        except sqlite3.IntegrityError as exc:
            conn.execute("ROLLBACK;")
            raise ValueError(f"An item with SKU '{clean_sku}' already exists.") from exc
        except Exception:
            conn.execute("ROLLBACK;")
            raise
        finally:
            conn.close()

    def get_item(self, item_id: int, conn: sqlite3.Connection | None = None) -> dict:
        try:
            parsed_id = int(item_id)
        except (TypeError, ValueError) as exc:
            raise ValueError("Invalid item ID.") from exc

        own_conn = conn is None
        db = conn or self._connect()
        try:
            row = db.execute("SELECT * FROM items WHERE id = ?", (parsed_id,)).fetchone()
            if not row:
                raise ValueError("Item not found.")
            return self._format_item(row)
        finally:
            if own_conn:
                db.close()

    def list_items(self, low_stock_only: bool = False) -> list[dict]:
        conn = self._connect()
        try:
            query = "SELECT * FROM items"
            if low_stock_only:
                query += " WHERE quantity_scaled <= reorder_level_scaled"
            query += " ORDER BY name COLLATE NOCASE ASC;"
            rows = conn.execute(query).fetchall()
            return [self._format_item(r) for r in rows]
        finally:
            conn.close()

    def record_movement(self, item_id: int, action: str, quantity, reason: str = "") -> dict:
        try:
            parsed_id = int(item_id)
        except (TypeError, ValueError) as exc:
            raise ValueError("Invalid item ID.") from exc

        clean_action = (action or "").strip().lower()
        clean_reason = (reason or "").strip()
        qty_scaled = to_scaled(quantity)

        if clean_action not in VALID_ACTIONS:
            raise ValueError("Action must be 'in', 'out', or 'adjust'.")

        if clean_action in {"in", "out"} and qty_scaled <= 0:
            raise ValueError(f"Quantity for '{clean_action}' must be greater than zero.")

        if clean_action == "adjust":
            if qty_scaled < 0:
                raise ValueError("Adjusted target quantity cannot be negative.")
            if not clean_reason:
                raise ValueError("A reason is required for stock adjustments.")

        conn = self._connect()
        try:
            conn.execute("BEGIN IMMEDIATE;")
            item = conn.execute("SELECT * FROM items WHERE id = ?", (parsed_id,)).fetchone()
            if not item:
                raise ValueError("Item not found.")

            current_scaled = int(item["quantity_scaled"])
            reorder_scaled = int(item["reorder_level_scaled"])

            if clean_action == "in":
                delta_scaled = qty_scaled
                next_scaled = current_scaled + delta_scaled
            elif clean_action == "out":
                if qty_scaled > current_scaled:
                    raise ValueError(
                        f"Insufficient stock: only {from_scaled(current_scaled)} {item['unit']} available."
                    )
                delta_scaled = -qty_scaled
                next_scaled = current_scaled - qty_scaled
            else:
                next_scaled = qty_scaled
                delta_scaled = next_scaled - current_scaled

            updated_at = conn.execute(
                """
                UPDATE items
                SET quantity_scaled = ?, updated_at = datetime('now')
                WHERE id = ?
                RETURNING updated_at
                """,
                (next_scaled, parsed_id),
            ).fetchone()["updated_at"]

            cur = conn.execute(
                """
                INSERT INTO movements (item_id, action, delta_scaled, resulting_qty_scaled, reason)
                VALUES (?, ?, ?, ?, ?)
                """,
                (parsed_id, clean_action, delta_scaled, next_scaled, clean_reason or None),
            )
            movement_id = cur.lastrowid
            conn.execute("COMMIT;")

            mov = conn.execute("SELECT * FROM movements WHERE id = ?", (movement_id,)).fetchone()
            return {
                "movement": {
                    "id": mov["id"],
                    "item_id": mov["item_id"],
                    "sku": item["sku"],
                    "item_name": item["name"],
                    "unit": item["unit"],
                    "action": mov["action"],
                    "delta": from_scaled(mov["delta_scaled"]),
                    "resulting_qty": from_scaled(mov["resulting_qty_scaled"]),
                    "reason": mov["reason"] or "",
                    "created_at": mov["created_at"],
                },
                "item": {
                    "id": item["id"],
                    "sku": item["sku"],
                    "name": item["name"],
                    "unit": item["unit"],
                    "quantity": from_scaled(next_scaled),
                    "reorder_level": from_scaled(reorder_scaled),
                    "low_stock": next_scaled <= reorder_scaled,
                    "updated_at": updated_at,
                },
            }
        except Exception:
            conn.execute("ROLLBACK;")
            raise
        finally:
            conn.close()

    def list_movements(self, limit: int = 100) -> list[dict]:
        try:
            raw_limit = int(limit)
        except (TypeError, ValueError) as exc:
            raise ValueError("Limit must be an integer.") from exc
        safe_limit = max(1, min(raw_limit, 1000))
        conn = self._connect()
        try:
            rows = conn.execute(
                """
                SELECT m.*, i.sku, i.name AS item_name, i.unit
                FROM movements m
                JOIN items i ON i.id = m.item_id
                ORDER BY m.id DESC
                LIMIT ?
                """,
                (safe_limit,),
            ).fetchall()
            return [
                {
                    "id": r["id"],
                    "item_id": r["item_id"],
                    "sku": r["sku"],
                    "item_name": r["item_name"],
                    "unit": r["unit"],
                    "action": r["action"],
                    "delta": from_scaled(r["delta_scaled"]),
                    "resulting_qty": from_scaled(r["resulting_qty_scaled"]),
                    "reason": r["reason"] or "",
                    "created_at": r["created_at"],
                }
                for r in rows
            ]
        finally:
            conn.close()

    @staticmethod
    def _format_item(row: sqlite3.Row) -> dict:
        qty_scaled = int(row["quantity_scaled"])
        reorder_scaled = int(row["reorder_level_scaled"])
        return {
            "id": row["id"],
            "sku": row["sku"],
            "name": row["name"],
            "unit": row["unit"],
            "quantity": from_scaled(qty_scaled),
            "reorder_level": from_scaled(reorder_scaled),
            "low_stock": qty_scaled <= reorder_scaled,
            "updated_at": row["updated_at"],
        }
