const STORAGE_KEY = "angelas_inventory_v1";

const state = {
  items: [],
  movements: [],
  lowStockOnly: false,
  searchQuery: "",
};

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

function showMessage(text, isError = false) {
  els.banner.textContent = text;
  els.banner.className = isError ? "banner err" : "banner ok";
}

function updateActionFields() {
  const isAdjust = els.moveAction.value === "adjust";
  els.reasonWrap.classList.toggle("hidden", !isAdjust);
  els.moveReason.required = isAdjust;
  els.qtyLabel.textContent = isAdjust ? "New Exact Quantity" : "Quantity";
}

function enrichItem(item) {
  const quantity = Number(item.quantity) || 0;
  const reorder_level = Number(item.reorder_level) || 0;
  return {
    ...item,
    quantity,
    reorder_level,
    low_stock: quantity <= reorder_level,
  };
}

function readStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { items: [], movements: [] };
    const parsed = JSON.parse(raw);
    return {
      items: Array.isArray(parsed.items) ? parsed.items : [],
      movements: Array.isArray(parsed.movements) ? parsed.movements : [],
    };
  } catch {
    return { items: [], movements: [] };
  }
}

function writeStorage(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function roundQty(num) {
  return Math.round(num * 1000) / 1000;
}

function getFilteredItems(items) {
  const q = state.searchQuery.trim().toLowerCase();
  return items.filter((item) => {
    if (state.lowStockOnly && !item.low_stock) return false;
    if (!q) return true;
    return (
      String(item.name || "").toLowerCase().includes(q) ||
      String(item.sku || "").toLowerCase().includes(q)
    );
  });
}

function updateLowStockBadge() {
  const lowCount = state.items.filter((item) => Boolean(item.low_stock)).length;
  els.lowStockBadge.textContent = `${lowCount} low`;
}

function renderItemSelect() {
  const previousId = els.moveItem.value;
  els.moveItem.innerHTML = "";
  for (const item of state.items) {
    const opt = document.createElement("option");
    opt.value = String(item.id);
    opt.textContent = `${item.name} (${item.sku}) — ${item.quantity} ${item.unit}`;
    els.moveItem.appendChild(opt);
  }
  if (previousId && state.items.some((i) => String(i.id) === previousId)) {
    els.moveItem.value = previousId;
  }
}

function renderItemsTable() {
  const visibleItems = getFilteredItems(state.items);
  els.itemsBody.innerHTML = "";
  if (visibleItems.length === 0) {
    els.itemsBody.innerHTML = '<tr><td colspan="5">Nothing matches that right now.</td></tr>';
    return;
  }
  for (const item of visibleItems) {
    const tr = document.createElement("tr");
    if (item.low_stock) tr.className = "low";
    const statusText = item.low_stock ? "LOW STOCK" : "OK";
    tr.innerHTML = `
      <td>${escapeHtml(item.sku)}</td>
      <td>${escapeHtml(item.name)}</td>
      <td>${item.quantity} ${escapeHtml(item.unit)}</td>
      <td>${item.reorder_level} ${escapeHtml(item.unit)}</td>
      <td>${statusText}</td>
    `;
    els.itemsBody.appendChild(tr);
  }
}

function renderMovementsTable() {
  els.movementsBody.innerHTML = "";
  if (state.movements.length === 0) {
    els.movementsBody.innerHTML = '<tr><td colspan="6">No stock movements logged yet.</td></tr>';
    return;
  }
  for (const m of state.movements) {
    const sign = m.delta > 0 ? "+" : "";
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escapeHtml(m.created_at)}</td>
      <td>${escapeHtml(m.item_name)} (${escapeHtml(m.sku)})</td>
      <td>${escapeHtml(m.action.toUpperCase())}</td>
      <td>${sign}${m.delta} ${escapeHtml(m.unit)}</td>
      <td>${m.resulting_qty} ${escapeHtml(m.unit)}</td>
      <td>${escapeHtml(m.reason || "")}</td>
    `;
    els.movementsBody.appendChild(tr);
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function loadAll() {
  const store = readStorage();
  state.items = store.items.map(enrichItem);
  state.movements = store.movements.slice(0, 50);
  updateLowStockBadge();
  renderItemSelect();
  renderItemsTable();
  renderMovementsTable();
}

els.moveAction.addEventListener("change", updateActionFields);

els.movementForm.addEventListener("submit", (e) => {
  e.preventDefault();
  try {
    const itemId = Number(els.moveItem.value);
    const qty = Number(els.moveQty.value);
    const action = els.moveAction.value;
    const reason = els.moveReason.value.trim();

    if (!itemId) throw new Error("Pick an item first.");
    if (!Number.isFinite(qty) || qty < 0 || (action !== "adjust" && qty <= 0)) {
      throw new Error("Enter a valid quantity.");
    }

    const store = readStorage();
    const idx = store.items.findIndex((i) => Number(i.id) === itemId);
    if (idx === -1) throw new Error("Item not found.");

    const current = enrichItem(store.items[idx]);
    let nextQty = current.quantity;
    let delta = 0;

    if (action === "in") {
      delta = roundQty(qty);
      nextQty = roundQty(current.quantity + delta);
    } else if (action === "out") {
      if (qty > current.quantity) throw new Error("Not enough stock on hand.");
      delta = roundQty(-qty);
      nextQty = roundQty(current.quantity + delta);
    } else if (action === "adjust") {
      nextQty = roundQty(qty);
      delta = roundQty(nextQty - current.quantity);
    }

    const updatedItem = enrichItem({ ...current, quantity: nextQty });
    store.items[idx] = updatedItem;

    const movement = {
      id: Date.now(),
      created_at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      item_name: updatedItem.name,
      sku: updatedItem.sku,
      unit: updatedItem.unit,
      action,
      delta,
      resulting_qty: updatedItem.quantity,
      reason: reason || (action === "in" ? "Stock in" : action === "out" ? "Stock out" : "Count adjustment"),
    };

    store.movements.unshift(movement);
    writeStorage(store);

    els.moveQty.value = "";
    els.moveReason.value = "";
    loadAll();
    showMessage(`Saved ${action} for ${updatedItem.name} — ${updatedItem.quantity} ${updatedItem.unit} left.`);
  } catch (err) {
    showMessage(err.message, true);
  }
});

els.itemForm.addEventListener("submit", (e) => {
  e.preventDefault();
  try {
    const sku = els.itemSku.value.trim();
    const name = els.itemName.value.trim();
    const unit = els.itemUnit.value.trim() || "units";
    const reorder = Number(els.itemReorder.value);

    if (!sku || !name) throw new Error("SKU and item name are required.");
    if (!Number.isFinite(reorder) || reorder < 0) {
      throw new Error("Low-stock alert must be 0 or greater.");
    }

    const store = readStorage();
    if (store.items.some((i) => String(i.sku).toLowerCase() === sku.toLowerCase())) {
      throw new Error("That SKU already exists.");
    }

    const newItem = enrichItem({
      id: Date.now(),
      sku,
      name,
      unit,
      quantity: 0,
      reorder_level: roundQty(reorder),
    });

    store.items.push(newItem);
    writeStorage(store);

    els.itemSku.value = "";
    els.itemName.value = "";
    els.itemReorder.value = "0";
    loadAll();
    showMessage(`Added ${newItem.name} (${newItem.sku}).`);
  } catch (err) {
    showMessage(err.message, true);
  }
});

els.searchInput.addEventListener("input", () => {
  state.searchQuery = els.searchInput.value;
  renderItemsTable();
});

els.toggleLowStock.addEventListener("click", () => {
  state.lowStockOnly = !state.lowStockOnly;
  els.toggleLowStock.textContent = state.lowStockOnly ? "Show All Items" : "Show Low Stock Only";
  renderItemsTable();
});

els.refreshBtn.addEventListener("click", () => {
  loadAll();
  showMessage("Stock list refreshed.");
});

updateActionFields();
loadAll();
