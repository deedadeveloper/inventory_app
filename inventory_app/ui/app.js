// Angela's Inventory App — frontend wired to the local Python API.
//
// Source of truth is the SQLite database behind the local server
// (inventory_service.py), reached at /api/items and /api/movements on
// http://127.0.0.1:8000. The server must be running for the app to work:
// the app shell is cached offline by the service worker, but inventory
// data is NOT stored in the browser anymore.
//
// History: earlier versions stored items and movements in IndexedDB and
// never talked to the API. That IndexedDB data (if any exists in this
// browser) is left untouched but is no longer read — the SQLite database
// is the only inventory store now. There is no auth on the API yet, so
// the server must stay bound to 127.0.0.1 (see README.md).

const state = { items: [], movements: [], lowStockOnly: false, searchQuery: "" };

const els = {
  banner: document.getElementById("statusBanner"),
  lowStockBadge: document.getElementById("lowStockBadge"),
  moveItem: document.getElementById("moveItem"),
  moveAction: document.getElementById("moveAction"),
  moveQty: document.getElementById("moveQty"),
  qtyLabel: document.getElementById("qtyLabel"),
  reasonWrap: document.getElementById("reasonWrap"),
  moveReason: document.getElementById("moveReason"),
  movementForm: document.getElementById("movementForm"),
  itemForm: document.getElementById("itemForm"),
  itemSku: document.getElementById("itemSku"),
  itemName: document.getElementById("itemName"),
  itemUnit: document.getElementById("itemUnit"),
  itemQty: document.getElementById("itemQty"),
  itemReorder: document.getElementById("itemReorder"),
  searchInput: document.getElementById("searchInput"),
  toggleLowStock: document.getElementById("toggleLowStock"),
  refreshBtn: document.getElementById("refreshBtn"),
  itemsBody: document.getElementById("itemsBody"),
  movementsBody: document.getElementById("movementsBody"),
};

// --- API layer -----------------------------------------------------------

async function apiRequest(path, options = {}) {
  const response = await fetch(path, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  let data = {};
  try { data = await response.json(); } catch (_) { /* non-JSON error body */ }
  if (!response.ok) throw new Error(data.error || `Request to ${path} failed (${response.status}).`);
  return data;
}

async function apiGetItems() {
  const data = await apiRequest("/api/items");
  return Array.isArray(data.items) ? data.items : [];
}

async function apiGetMovements(limit = 50) {
  const data = await apiRequest(`/api/movements?limit=${limit}`);
  return Array.isArray(data.movements) ? data.movements : [];
}

async function apiCreateItem({ sku, name, unit, reorder_level, quantity }) {
  const data = await apiRequest("/api/items", {
    method: "POST",
    body: JSON.stringify({ sku, name, unit, reorder_level, quantity }),
  });
  return data.item;
}

async function apiRecordMovement({ item_id, action, quantity, reason }) {
  const data = await apiRequest("/api/movements", {
    method: "POST",
    body: JSON.stringify({ item_id, action, quantity, reason }),
  });
  return data; // { movement, item }
}

// --- UI helpers ----------------------------------------------------------

function showMessage(message, isError = false) {
  els.banner.textContent = message;
  els.banner.className = isError ? "banner err" : "banner ok";
}

function updateActionFields() {
  const adjusting = els.moveAction.value === "adjust";
  els.reasonWrap.classList.toggle("hidden", !adjusting);
  els.moveReason.required = adjusting;
  els.qtyLabel.textContent = adjusting ? "New Exact Quantity" : "Quantity";
}

function enrichItem(item) {
  const quantity = Number(item.quantity) || 0;
  const reorder_level = Number(item.reorder_level) || 0;
  return { ...item, quantity, reorder_level, low_stock: quantity <= reorder_level };
}

function roundQty(value) { return Math.round(value * 1000) / 1000; }

function escapeHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}

function filteredItems() {
  const query = state.searchQuery.trim().toLowerCase();
  return state.items.filter(item => {
    if (state.lowStockOnly && !item.low_stock) return false;
    return !query || String(item.name).toLowerCase().includes(query) || String(item.sku).toLowerCase().includes(query);
  });
}

function render() {
  els.lowStockBadge.textContent = `${state.items.filter(item => item.low_stock).length} low`;
  const previousId = els.moveItem.value;
  els.moveItem.replaceChildren();
  state.items.forEach(item => {
    const option = document.createElement("option");
    option.value = String(item.id);
    option.textContent = `${item.name} (${item.sku}) — ${item.quantity} ${item.unit}`;
    els.moveItem.appendChild(option);
  });
  if (state.items.some(item => String(item.id) === previousId)) els.moveItem.value = previousId;

  const visible = filteredItems();
  els.itemsBody.replaceChildren();
  if (!visible.length) {
    els.itemsBody.innerHTML = '<tr><td colspan="5">Nothing matches that right now.</td></tr>';
  } else visible.forEach(item => {
    const row = document.createElement("tr");
    if (item.low_stock) row.className = "low";
    row.innerHTML = `<td>${escapeHtml(item.sku)}</td><td>${escapeHtml(item.name)}</td>
      <td>${item.quantity} ${escapeHtml(item.unit)}</td><td>${item.reorder_level} ${escapeHtml(item.unit)}</td>
      <td>${item.low_stock ? "LOW STOCK" : "OK"}</td>`;
    els.itemsBody.appendChild(row);
  });

  els.movementsBody.replaceChildren();
  if (!state.movements.length) {
    els.movementsBody.innerHTML = '<tr><td colspan="6">No stock movements logged yet.</td></tr>';
  } else state.movements.forEach(movement => {
    const row = document.createElement("tr");
    const sign = movement.delta > 0 ? "+" : "";
    row.innerHTML = `<td>${escapeHtml(movement.created_at)}</td>
      <td>${escapeHtml(movement.item_name)} (${escapeHtml(movement.sku)})</td>
      <td>${escapeHtml(String(movement.action).toUpperCase())}</td>
      <td>${sign}${movement.delta} ${escapeHtml(movement.unit)}</td>
      <td>${movement.resulting_qty} ${escapeHtml(movement.unit)}</td>
      <td>${escapeHtml(movement.reason)}</td>`;
    els.movementsBody.appendChild(row);
  });
}

// --- Data loading / writes (all through the API) -------------------------

async function loadAll() {
  const [items, movements] = await Promise.all([apiGetItems(), apiGetMovements(50)]);
  state.items = items.map(enrichItem).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  state.movements = movements.sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 50);
  render();
}

async function addItem({ sku, name, unit, reorder_level, quantity }) {
  return apiCreateItem({ sku, name, unit, reorder_level, quantity });
}

async function saveMovement(itemId, action, quantity, reason) {
  if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Error("Choose a valid inventory item.");
  if (!["in", "out", "adjust"].includes(action)) throw new Error("Choose Stock In, Stock Out, or Adjust Count.");
  if (!Number.isFinite(quantity) || quantity < 0 || (action !== "adjust" && quantity <= 0)) {
    throw new Error(action === "adjust" ? "Enter a valid exact count (zero is allowed)." : "Enter a quantity greater than zero.");
  }
  if (action === "adjust" && !reason.trim()) throw new Error("Enter a reason for this count adjustment.");

  // The server applies the movement and the quantity update in one
  // transaction and returns the updated item, so there is no local
  // quantity math here anymore.
  const result = await apiRecordMovement({ item_id: itemId, action, quantity, reason: reason.trim() });
  return enrichItem(result.item);
}

// --- Events ---------------------------------------------------------------

els.moveAction.addEventListener("change", updateActionFields);
els.movementForm.addEventListener("submit", async event => {
  event.preventDefault();
  const submitButton = els.movementForm.querySelector('button[type="submit"]');
  if (submitButton.disabled) return;

  submitButton.disabled = true;
  submitButton.textContent = "Saving movement…";
  try {
    const itemId = Number(els.moveItem.value);
    const quantityText = els.moveQty.value.trim();
    const quantity = quantityText === "" ? NaN : Number(quantityText);
    const action = els.moveAction.value;
    const reason = els.moveReason.value.trim();

    if (!state.items.some(item => item.id === itemId)) throw new Error("Choose an item from the list first.");
    if (!Number.isFinite(quantity) || quantity < 0 || (action !== "adjust" && quantity <= 0)) {
      throw new Error(action === "adjust" ? "Enter a valid exact count. Zero is allowed." : "Enter a quantity greater than zero.");
    }
    if (action === "adjust" && !reason) throw new Error("Enter a reason for this count adjustment.");

    const item = await saveMovement(itemId, action, quantity, reason);
    els.moveQty.value = "";
    els.moveReason.value = "";
    await loadAll();
    showMessage(`Saved ${action === "in" ? "stock received" : action === "out" ? "stock used" : "count adjustment"} for ${item.name}. New balance: ${item.quantity} ${item.unit}.`);
  } catch (error) {
    showMessage(error?.message || "The movement could not be saved. Please try again.", true);
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Save Movement";
  }
});

els.itemForm.addEventListener("submit", async event => {
  event.preventDefault();
  try {
    const sku = els.itemSku.value.trim().toUpperCase();
    const name = els.itemName.value.trim();
    const unit = els.itemUnit.value.trim() || "units";
    const quantity = Number(els.itemQty.value);
    const reorder = Number(els.itemReorder.value);
    if (!name) throw new Error("Item name is required.");
    if (!Number.isFinite(quantity) || quantity < 0) throw new Error("Starting quantity must be 0 or greater.");
    if (!Number.isFinite(reorder) || reorder < 0) throw new Error("Low-stock alert must be 0 or greater.");
    if (sku && state.items.some(item => String(item.sku).toLowerCase() === sku.toLowerCase())) throw new Error("That SKU already exists.");
    const created = await addItem({ sku, name, unit, reorder_level: roundQty(reorder), quantity: roundQty(quantity) });
    els.itemSku.value = "";
    els.itemName.value = "";
    els.itemQty.value = "0";
    els.itemReorder.value = "0";
    await loadAll();
    showMessage(`Added ${created.name} (${created.sku}) — ${created.quantity} ${created.unit} on hand.`);
  } catch (error) { showMessage(error.message, true); }
});

els.searchInput.addEventListener("input", () => { state.searchQuery = els.searchInput.value; render(); });
els.toggleLowStock.addEventListener("click", () => {
  state.lowStockOnly = !state.lowStockOnly;
  els.toggleLowStock.textContent = state.lowStockOnly ? "Show All Items" : "Show Low Stock Only";
  render();
});
els.refreshBtn.addEventListener("click", async () => {
  try { await loadAll(); showMessage("Stock list refreshed from the server."); }
  catch (error) { showMessage(error.message, true); }
});

async function startApp() {
  await loadAll();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.warn("Offline app caching could not be enabled:", error));
  }
  showMessage("Ready. Your inventory is stored on this device (SQLite, via the local server).");
}

updateActionFields();
startApp().catch(error => showMessage(error.message || "Could not reach the local inventory server. Make sure it is running.", true));
