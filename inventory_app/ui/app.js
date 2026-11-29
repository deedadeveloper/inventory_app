const DB_NAME = "angelas_inventory";
const DB_VERSION = 1;
const LEGACY_KEY = "angelas_inventory_v1";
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
  itemReorder: document.getElementById("itemReorder"),
  searchInput: document.getElementById("searchInput"),
  toggleLowStock: document.getElementById("toggleLowStock"),
  refreshBtn: document.getElementById("refreshBtn"),
  itemsBody: document.getElementById("itemsBody"),
  movementsBody: document.getElementById("movementsBody"),
};

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("items")) {
        db.createObjectStore("items", { keyPath: "id", autoIncrement: true });
      }
      if (!db.objectStoreNames.contains("movements")) {
        db.createObjectStore("movements", { keyPath: "id", autoIncrement: true });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local inventory database."));
  });
}

async function withStore(storeName, mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, mode);
    const store = tx.objectStore(storeName);
    let result;
    try { result = operation(store); } catch (error) { db.close(); reject(error); return; }
    tx.oncomplete = () => { db.close(); resolve(result && result.result !== undefined ? result.result : result); };
    tx.onerror = () => { const error = tx.error; db.close(); reject(error || new Error("Database transaction failed.")); };
    tx.onabort = () => { const error = tx.error; db.close(); reject(error || new Error("Database transaction was cancelled.")); };
  });
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getAll(storeName) {
  return withStore(storeName, "readonly", store => store.getAll());
}

async function migrateLegacyData() {
  const raw = localStorage.getItem(LEGACY_KEY);
  if (!raw) return false;
  const parsed = JSON.parse(raw);
  const [existingItems, existingMovements] = await Promise.all([getAll("items"), getAll("movements")]);
  if (existingItems.length || existingMovements.length) return false;

  const db = await openDatabase();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(["items", "movements"], "readwrite");
    const items = tx.objectStore("items");
    const movements = tx.objectStore("movements");
    (Array.isArray(parsed.items) ? parsed.items : []).forEach(item => items.put(enrichItem(item)));
    (Array.isArray(parsed.movements) ? parsed.movements : []).forEach(movement => movements.put(movement));
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }).finally(() => db.close());
  return true;
}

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

async function loadAll() {
  const [items, movements] = await Promise.all([getAll("items"), getAll("movements")]);
  state.items = items.map(enrichItem).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  state.movements = movements.sort((a, b) => Number(b.id) - Number(a.id)).slice(0, 50);
  render();
}

async function addItem(item) {
  return withStore("items", "readwrite", store => store.add(item));
}

async function saveMovement(itemId, action, quantity, reason) {
  if (!Number.isSafeInteger(itemId) || itemId < 1) throw new Error("Choose a valid inventory item.");
  if (!["in", "out", "adjust"].includes(action)) throw new Error("Choose Stock In, Stock Out, or Adjust Count.");
  if (!Number.isFinite(quantity) || quantity < 0 || (action !== "adjust" && quantity <= 0)) {
    throw new Error(action === "adjust" ? "Enter a valid exact count (zero is allowed)." : "Enter a quantity greater than zero.");
  }
  if (action === "adjust" && !reason.trim()) throw new Error("Enter a reason for this count adjustment.");

  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    let settled = false;
    let pendingError = null;
    let savedItem = null;
    const tx = db.transaction(["items", "movements"], "readwrite");
    const items = tx.objectStore("items");
    const movements = tx.objectStore("movements");

    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      db.close();
      if (error) reject(error);
      else resolve(value);
    };

    tx.oncomplete = () => finish(null, savedItem);
    tx.onerror = () => { pendingError = pendingError || tx.error || new Error("Could not save the stock movement."); };
    tx.onabort = () => finish(pendingError || tx.error || new Error("The stock movement was cancelled. Nothing was changed."));

    const getRequest = items.get(itemId);
    getRequest.onerror = () => {
      pendingError = getRequest.error || new Error("Could not read the selected item.");
    };
    getRequest.onsuccess = () => {
      try {
        const current = getRequest.result;
        if (!current) throw new Error("That item could not be found. Refresh the inventory and try again.");

        const item = enrichItem(current);
        let nextQuantity;
        let delta;

        if (action === "in") {
          delta = roundQty(quantity);
          nextQuantity = roundQty(item.quantity + delta);
        } else if (action === "out") {
          if (quantity > item.quantity) throw new Error(`Only ${item.quantity} ${item.unit} are available.`);
          delta = roundQty(-quantity);
          nextQuantity = roundQty(item.quantity + delta);
        } else {
          nextQuantity = roundQty(quantity);
          delta = roundQty(nextQuantity - item.quantity);
        }

        const timestamp = new Date();
        savedItem = enrichItem({ ...item, quantity: nextQuantity, updated_at: timestamp.toISOString() });

        // Both writes share one transaction: either the quantity and its history
        // entry are saved together, or neither change is committed.
        items.put(savedItem);
        movements.add({
          created_at: timestamp.toLocaleString(),
          created_at_iso: timestamp.toISOString(),
          item_id: item.id,
          item_name: item.name,
          sku: item.sku,
          unit: item.unit,
          action,
          delta,
          resulting_qty: nextQuantity,
          reason: reason.trim() || (action === "in" ? "Stock received" : action === "out" ? "Stock used" : "Count adjustment")
        });
      } catch (error) {
        pendingError = error;
        try { tx.abort(); } catch (_) { finish(error); }
      }
    };
  });
}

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
    const reorder = Number(els.itemReorder.value);
    if (!sku || !name) throw new Error("SKU and item name are required.");
    if (!Number.isFinite(reorder) || reorder < 0) throw new Error("Low-stock alert must be 0 or greater.");
    if (state.items.some(item => String(item.sku).toLowerCase() === sku.toLowerCase())) throw new Error("That SKU already exists.");
    await addItem({ sku, name, unit, quantity: 0, reorder_level: roundQty(reorder) });
    els.itemSku.value = "";
    els.itemName.value = "";
    els.itemReorder.value = "0";
    await loadAll();
    showMessage(`Added ${name} (${sku}).`);
  } catch (error) { showMessage(error.message, true); }
});

els.searchInput.addEventListener("input", () => { state.searchQuery = els.searchInput.value; render(); });
els.toggleLowStock.addEventListener("click", () => {
  state.lowStockOnly = !state.lowStockOnly;
  els.toggleLowStock.textContent = state.lowStockOnly ? "Show All Items" : "Show Low Stock Only";
  render();
});
els.refreshBtn.addEventListener("click", async () => {
  try { await loadAll(); showMessage("Stock list refreshed from this device."); }
  catch (error) { showMessage(error.message, true); }
});

async function startApp() {
  if (!("indexedDB" in window)) throw new Error("This browser does not support local inventory storage.");
  const migrated = await migrateLegacyData();
  await loadAll();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("./sw.js").catch(error => console.warn("Offline app caching could not be enabled:", error));
  }
  if (migrated) showMessage("Your existing inventory was safely moved into the offline database.");
  else showMessage(navigator.onLine ? "Ready. Your inventory is saved on this device." : "Offline mode: your inventory is available on this device.");
  window.addEventListener("online", () => showMessage("Back online. Your local inventory remains available."));
  window.addEventListener("offline", () => showMessage("Offline mode: changes continue saving on this device."));
}

updateActionFields();
startApp().catch(error => showMessage(error.message, true));
