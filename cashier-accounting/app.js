"use strict";

const STORAGE_KEY = "rifd-cashier-v1";
const CURRENCY = "EGP";
const PAGE_TITLES = {
  dashboard: "الرئيسية",
  pos: "نقطة البيع",
  products: "المنتجات والمخزون",
  sales: "المبيعات",
  expenses: "المصروفات",
  accounts: "الحسابات",
  reports: "التقارير",
  settings: "الإعدادات",
};

const demoProducts = [
  { id: "p-coffee", name: "قهوة عربية", category: "مشروبات", price: 85, cost: 52, stock: 18 },
  { id: "p-tea", name: "شاي أخضر", category: "مشروبات", price: 45, cost: 24, stock: 32 },
  { id: "p-water", name: "مياه معدنية", category: "مشروبات", price: 15, cost: 7, stock: 4 },
  { id: "p-cake", name: "قطعة كيك", category: "حلويات", price: 65, cost: 35, stock: 12 },
  { id: "p-juice", name: "عصير برتقال", category: "مشروبات", price: 55, cost: 29, stock: 2 },
  { id: "p-cookies", name: "بسكويت", category: "مخبوزات", price: 25, cost: 12, stock: 25 },
];

function freshState() {
  return {
    businessName: "نشاطي التجاري",
    businessType: "متجر بيع بالتجزئة",
    settingsUpdatedAt: new Date().toISOString(),
    products: demoProducts.map((item) => ({ ...item, updatedAt: new Date().toISOString() })),
    sales: [],
    expenses: [],
  };
}

function loadState() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return freshState();
    const parsed = JSON.parse(saved);
    const savedState = {
      ...freshState(),
      ...parsed,
      products: Array.isArray(parsed.products) ? parsed.products : [],
      sales: Array.isArray(parsed.sales) ? parsed.sales : [],
      expenses: Array.isArray(parsed.expenses) ? parsed.expenses : [],
    };
    savedState.products = savedState.products.map((item) => ({ ...item, updatedAt: item.updatedAt || item.createdAt || "1970-01-01T00:00:00.000Z" }));
    savedState.sales = savedState.sales.map((item) => ({ ...item, updatedAt: item.updatedAt || item.createdAt || "1970-01-01T00:00:00.000Z" }));
    savedState.expenses = savedState.expenses.map((item) => ({ ...item, updatedAt: item.updatedAt || item.createdAt || "1970-01-01T00:00:00.000Z" }));
    savedState.settingsUpdatedAt ||= "1970-01-01T00:00:00.000Z";
    return savedState;
  } catch (error) {
    console.error("Could not load local business data:", error);
    return freshState();
  }
}

let state = loadState();
let cart = [];
let installPrompt = null;

const $ = (selector) => document.querySelector(selector);
const money = (amount) =>
  new Intl.NumberFormat("ar-EG", {
    style: "currency",
    currency: CURRENCY,
    maximumFractionDigits: 2,
  }).format(Number(amount) || 0);
const number = (value) => new Intl.NumberFormat("ar-EG").format(Number(value) || 0);
const localDate = (date = new Date()) => new Date(date).toLocaleDateString("ar-EG", { year: "numeric", month: "short", day: "numeric" });
const isoDay = (value = new Date()) => {
  const date = new Date(value);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};
const safe = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[char]));

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    window.dispatchEvent(new CustomEvent("rifd:data-changed"));
    return true;
  } catch (error) {
    console.error("Could not save local business data:", error);
    toast("تعذر حفظ البيانات على هذا الجهاز. تحققي من مساحة التخزين.", true);
    return false;
  }
}

function toast(message, error = false) {
  const element = document.createElement("div");
  element.className = `toast${error ? " error" : ""}`;
  element.textContent = message;
  $("#toast-region").append(element);
  window.setTimeout(() => element.remove(), 3400);
}

function goTo(page) {
  if (!PAGE_TITLES[page]) return;
  document.querySelectorAll(".page").forEach((section) => section.classList.toggle("active", section.id === `page-${page}`));
  document.querySelectorAll(".nav-item[data-page]").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  $("#page-title").textContent = PAGE_TITLES[page];
  $(".sidebar").classList.remove("open");
  if (page === "pos") renderPos();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function getTodaySales() {
  return state.sales.filter((sale) => isoDay(sale.createdAt) === isoDay());
}

function getTodayExpenses() {
  return state.expenses.filter((expense) => isoDay(expense.createdAt) === isoDay());
}

function renderDashboard() {
  const todaySales = getTodaySales();
  const todayExpenses = getTodayExpenses();
  const salesSum = todaySales.reduce((sum, sale) => sum + sale.total, 0);
  const expensesSum = todayExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const lowStock = state.products.filter((product) => product.stock <= 5);
  $("#today-sales").textContent = money(salesSum);
  $("#today-sales-count").textContent = `${number(todaySales.length)} عملية بيع`;
  $("#today-expenses").textContent = money(expensesSum);
  $("#today-net").textContent = money(salesSum - expensesSum);
  $("#product-count").textContent = number(state.products.length);
  $("#low-stock-count").textContent = lowStock.length ? `${number(lowStock.length)} منتجات تحتاج متابعة` : "لا توجد تنبيهات";
  renderChart();
  renderActivity();
  renderStockAlerts();
}

function renderChart() {
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date();
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - (6 - index));
    const key = isoDay(date);
    const total = state.sales
      .filter((sale) => isoDay(sale.createdAt) === key)
      .reduce((sum, sale) => sum + sale.total, 0);
    return { date, total };
  });
  const maximum = Math.max(...days.map((day) => day.total), 1);
  $("#week-sales").textContent = money(days.reduce((sum, day) => sum + day.total, 0));
  $("#sales-chart").innerHTML = days.map((day, index) => {
    const height = Math.max((day.total / maximum) * 100, 4);
    const label = day.date.toLocaleDateString("ar-EG", { weekday: "short" });
    return `<div class="chart-column"><div class="chart-bar${index === 6 ? " today" : ""}" style="height:${height}%"></div><span class="chart-day">${safe(label)}</span></div>`;
  }).join("");
}

function renderActivity() {
  const items = [
    ...state.sales.map((sale) => ({ kind: "sale", createdAt: sale.createdAt, text: `فاتورة ${sale.number}`, amount: sale.total, detail: `${sale.items.length} أصناف · ${sale.payment}` })),
    ...state.expenses.map((expense) => ({ kind: "expense", createdAt: expense.createdAt, text: expense.description, amount: expense.amount, detail: `${expense.category} · ${expense.payment}` })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 4);
  $("#recent-activity").innerHTML = items.length ? items.map((item) => `
    <div class="activity-row">
      <span class="activity-icon${item.kind === "expense" ? " expense" : ""}">${item.kind === "sale" ? "↗" : "↙"}</span>
      <div class="activity-description"><strong>${safe(item.text)}</strong><small>${safe(item.detail)} · ${safe(new Date(item.createdAt).toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }))}</small></div>
      <span class="activity-amount ${item.kind === "sale" ? "positive" : "negative"}">${item.kind === "sale" ? "+" : "−"}${money(item.amount)}</span>
    </div>`).join("") : '<div class="empty-state"><span>◷</span>لا توجد عمليات بعد. ابدئي بتسجيل أول عملية بيع.</div>';
}

function renderStockAlerts() {
  const lowStock = state.products.filter((product) => product.stock <= 5).slice(0, 4);
  $("#stock-alerts").innerHTML = lowStock.length ? lowStock.map((product) => `
    <div class="stock-row"><div><strong>${safe(product.name)}</strong><small>${safe(product.category || "عام")}</small></div><span class="stock-badge">متبقي ${number(product.stock)}</span></div>`).join("") : '<div class="empty-state">المخزون بحالة جيدة.</div>';
}

function renderProducts() {
  const query = $("#product-search").value.trim().toLocaleLowerCase("ar");
  const products = state.products.filter((product) => `${product.name} ${product.category}`.toLocaleLowerCase("ar").includes(query));
  $("#product-table-count").textContent = `${number(products.length)} منتج`;
  $("#products-table").innerHTML = products.length ? products.map((product) => `
    <tr>
      <td><span class="table-primary">${safe(product.name)}</span><span class="table-secondary">تكلفة ${money(product.cost)}</span></td>
      <td>${safe(product.category || "عام")}</td><td>${money(product.price)}</td><td>${number(product.stock)}</td>
      <td><span class="badge ${product.stock <= 5 ? "badge-low" : "badge-ok"}">${product.stock <= 5 ? "مخزون منخفض" : "متوفر"}</span></td>
    </tr>`).join("") : '<tr><td colspan="5"><div class="empty-state">لا توجد منتجات مطابقة.</div></td></tr>';
}

function renderPos() {
  const query = $("#pos-search").value.trim().toLocaleLowerCase("ar");
  const products = state.products.filter((product) => `${product.name} ${product.category}`.toLocaleLowerCase("ar").includes(query));
  $("#pos-products").innerHTML = products.length ? products.map((product) => `
    <button class="product-tile" data-add-to-cart="${safe(product.id)}" ${product.stock <= 0 ? "disabled" : ""}>
      <strong>${safe(product.name)}</strong><small>${safe(product.category || "عام")} · متوفر ${number(product.stock)}</small><b>${money(product.price)}</b>
    </button>`).join("") : '<div class="empty-state">لا توجد منتجات. أضيفي المنتجات من صفحة المخزون.</div>';
  renderCart();
}

function renderCart() {
  const count = cart.reduce((sum, item) => sum + item.quantity, 0);
  const total = cart.reduce((sum, item) => sum + item.quantity * item.price, 0);
  $("#cart-count").textContent = count ? `${number(count)} قطعة` : "لا توجد منتجات";
  $("#cart-total").textContent = money(total);
  $("#cart-items").innerHTML = cart.length ? cart.map((item) => `
    <div class="cart-row">
      <div><strong>${safe(item.name)}</strong><small>${money(item.price)} × ${number(item.quantity)}</small></div>
      <div class="quantity-control"><button data-cart-action="decrease" data-product-id="${safe(item.id)}" aria-label="تقليل">−</button><span>${number(item.quantity)}</span><button data-cart-action="increase" data-product-id="${safe(item.id)}" aria-label="زيادة">＋</button></div>
    </div>`).join("") : '<div class="empty-state">أضيفي منتجاً إلى الفاتورة.</div>';
}

function renderSales() {
  const total = state.sales.reduce((sum, sale) => sum + sale.total, 0);
  $("#sales-total").textContent = `الإجمالي: ${money(total)}`;
  $("#sales-table-count").textContent = `${number(state.sales.length)} فاتورة`;
  const sorted = [...state.sales].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  $("#sales-table").innerHTML = sorted.length ? sorted.map((sale) => `
    <tr><td><span class="table-primary">${safe(sale.number)}</span></td><td>${safe(localDate(sale.createdAt))}</td><td>${number(sale.items.reduce((sum, item) => sum + item.quantity, 0))}</td><td>${safe(sale.payment)}</td><td class="table-primary">${money(sale.total)}</td></tr>`).join("") : '<tr><td colspan="5"><div class="empty-state">لا توجد مبيعات مسجلة حتى الآن.</div></td></tr>';
}

function renderExpenses() {
  const total = state.expenses.reduce((sum, expense) => sum + expense.amount, 0);
  $("#expense-total").textContent = `الإجمالي: ${money(total)}`;
  $("#expense-table-count").textContent = `${number(state.expenses.length)} مصروف`;
  const sorted = [...state.expenses].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  $("#expenses-table").innerHTML = sorted.length ? sorted.map((expense) => `
    <tr><td><span class="table-primary">${safe(expense.description)}</span></td><td>${safe(expense.category)}</td><td>${safe(localDate(expense.createdAt))}</td><td>${safe(expense.payment)}</td><td class="table-primary">${money(expense.amount)}</td></tr>`).join("") : '<tr><td colspan="5"><div class="empty-state">لا توجد مصروفات مسجلة حتى الآن.</div></td></tr>';
}

function renderAccounts() {
  const income = state.sales.reduce((sum, sale) => sum + sale.total, 0);
  const outgoing = state.expenses.reduce((sum, expense) => sum + expense.amount, 0);
  $("#account-income").textContent = money(income);
  $("#account-outgoing").textContent = money(outgoing);
  $("#account-balance").textContent = money(income - outgoing);
  const items = [
    ...state.sales.map((sale) => ({ text: `فاتورة ${sale.number}`, kind: "مقبوضات", date: sale.createdAt, payment: sale.payment, amount: sale.total })),
    ...state.expenses.map((expense) => ({ text: expense.description, kind: "مدفوعات", date: expense.createdAt, payment: expense.payment, amount: -expense.amount })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));
  $("#accounts-table").innerHTML = items.length ? items.map((item) => `
    <tr><td class="table-primary">${safe(item.text)}</td><td><span class="badge ${item.amount > 0 ? "badge-ok" : "badge-low"}">${item.kind}</span></td><td>${safe(localDate(item.date))}</td><td>${safe(item.payment)}</td><td class="table-primary">${item.amount < 0 ? "−" : "+"}${money(Math.abs(item.amount))}</td></tr>`).join("") : '<tr><td colspan="5"><div class="empty-state">ستظهر حركات الحسابات هنا بعد تسجيل المبيعات والمصروفات.</div></td></tr>';
}

function renderReports() {
  const sales = state.sales.reduce((sum, sale) => sum + sale.total, 0);
  const expenses = state.expenses.reduce((sum, expense) => sum + expense.amount, 0);
  const stock = state.products.reduce((sum, product) => sum + product.cost * product.stock, 0);
  $("#report-sales").textContent = money(sales);
  $("#report-expenses").textContent = money(expenses);
  $("#report-net").textContent = money(sales - expenses);
  $("#report-stock").textContent = money(stock);
}

function renderSettings() {
  $("#business-name").textContent = state.businessName;
  $("#settings-business").value = state.businessName;
  $("#settings-type").value = state.businessType;
}

function renderAll() {
  renderDashboard();
  renderProducts();
  renderPos();
  renderSales();
  renderExpenses();
  renderAccounts();
  renderReports();
  renderSettings();
}

function addToCart(productId) {
  const product = state.products.find((item) => item.id === productId);
  if (!product || product.stock <= 0) return;
  const inCart = cart.find((item) => item.id === productId);
  if (inCart) {
    if (inCart.quantity >= product.stock) return toast("لا توجد كمية كافية من هذا المنتج.", true);
    inCart.quantity += 1;
  } else {
    cart.push({ id: product.id, name: product.name, price: product.price, quantity: 1 });
  }
  renderCart();
}

function changeCartQuantity(productId, action) {
  const item = cart.find((entry) => entry.id === productId);
  const product = state.products.find((entry) => entry.id === productId);
  if (!item || !product) return;
  if (action === "decrease") item.quantity -= 1;
  if (action === "increase") {
    if (item.quantity >= product.stock) return toast("الكمية المطلوبة أكبر من المخزون المتاح.", true);
    item.quantity += 1;
  }
  cart = cart.filter((entry) => entry.quantity > 0);
  renderCart();
}

function completeSale() {
  if (!cart.length) return toast("أضيفي منتجاً واحداً على الأقل.", true);
  const unavailable = cart.find((item) => {
    const product = state.products.find((entry) => entry.id === item.id);
    return !product || item.quantity > product.stock;
  });
  if (unavailable) return toast(`الكمية غير متوفرة للمنتج: ${unavailable.name}`, true);
  const total = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const sale = {
    id: crypto.randomUUID(),
    number: `INV-${Date.now().toString().slice(-7)}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    payment: $("#payment-method").value,
    total,
    items: cart.map((item) => ({ ...item })),
  };
  cart.forEach((item) => {
    const product = state.products.find((entry) => entry.id === item.id);
    product.stock -= item.quantity;
    product.updatedAt = sale.updatedAt;
  });
  state.sales.push(sale);
  if (!saveState()) return;
  cart = [];
  renderAll();
  toast(`تم حفظ الفاتورة ${sale.number} بنجاح.`);
}

function addProduct(form) {
  const data = new FormData(form);
  const product = {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    name: String(data.get("name")).trim(),
    category: String(data.get("category")).trim() || "عام",
    price: Number(data.get("price")),
    cost: Number(data.get("cost")) || 0,
    stock: Number(data.get("stock")),
  };
  if (!product.name || !Number.isFinite(product.price) || product.price <= 0 || !Number.isInteger(product.stock) || product.stock < 0) {
    return toast("راجعي بيانات المنتج المدخلة.", true);
  }
  state.products.push(product);
  if (!saveState()) return;
  form.reset();
  $("#product-dialog").close();
  renderAll();
  toast("تمت إضافة المنتج للمخزون.");
}

function addExpense(form) {
  const data = new FormData(form);
  const expense = {
    id: crypto.randomUUID(),
    description: String(data.get("description")).trim(),
    category: String(data.get("category")),
    amount: Number(data.get("amount")),
    payment: String(data.get("payment")),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (!expense.description || !Number.isFinite(expense.amount) || expense.amount <= 0) {
    return toast("راجعي بيانات المصروف المدخلة.", true);
  }
  state.expenses.push(expense);
  if (!saveState()) return;
  form.reset();
  $("#expense-dialog").close();
  renderAll();
  toast("تم تسجيل المصروف.");
}

function exportJson() {
  const blob = new Blob([JSON.stringify({ ...state, exportedAt: new Date().toISOString() }, null, 2)], { type: "application/json;charset=utf-8" });
  downloadBlob(blob, `rifd-backup-${isoDay()}.json`);
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

function exportCsv() {
  const rows = [
    ["النوع", "البيان", "التاريخ", "طريقة الدفع", "المبلغ (ج.م)"],
    ...state.sales.map((sale) => ["مبيعات", `فاتورة ${sale.number}`, localDate(sale.createdAt), sale.payment, sale.total]),
    ...state.expenses.map((expense) => ["مصروف", expense.description, localDate(expense.createdAt), expense.payment, -expense.amount]),
  ];
  const csv = `\uFEFF${rows.map((row) => row.map((field) => `"${String(field).replace(/"/g, '""')}"`).join(",")).join("\n")}`;
  downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `rifd-report-${isoDay()}.csv`);
}

function setConnectionStatus() {
  const online = navigator.onLine;
  $("#connection-label").textContent = online ? (window.RifdCloud?.isSignedIn() ? "متصل · مزامنة سحابية" : "متصل · محلي فقط") : "غير متصل · الحفظ على هذا الجهاز";
  $("#connection-dot").classList.toggle("offline", !online);
}

function bindEvents() {
  document.querySelectorAll(".nav-item[data-page]").forEach((button) => button.addEventListener("click", () => goTo(button.dataset.page)));
  document.querySelectorAll("[data-go]").forEach((button) => button.addEventListener("click", () => goTo(button.dataset.go)));
  $("#mobile-menu").addEventListener("click", () => $(".sidebar").classList.toggle("open"));
  $("#pos-search").addEventListener("input", renderPos);
  $("#product-search").addEventListener("input", renderProducts);
  $("#pos-products").addEventListener("click", (event) => {
    const button = event.target.closest("[data-add-to-cart]");
    if (button) addToCart(button.dataset.addToCart);
  });
  $("#cart-items").addEventListener("click", (event) => {
    const button = event.target.closest("[data-cart-action]");
    if (button) changeCartQuantity(button.dataset.productId, button.dataset.cartAction);
  });
  $("#complete-sale").addEventListener("click", completeSale);
  $("#clear-cart").addEventListener("click", () => { cart = []; renderCart(); });
  $("#add-product-button").addEventListener("click", () => $("#product-dialog").showModal());
  $("#add-expense-button").addEventListener("click", () => $("#expense-dialog").showModal());
  $("#product-form").addEventListener("submit", (event) => { event.preventDefault(); addProduct(event.currentTarget); });
  $("#expense-form").addEventListener("submit", (event) => { event.preventDefault(); addExpense(event.currentTarget); });
  $("#settings-form").addEventListener("submit", (event) => {
    event.preventDefault();
    state.businessName = $("#settings-business").value.trim() || "نشاطي التجاري";
    state.businessType = $("#settings-type").value;
    state.settingsUpdatedAt = new Date().toISOString();
    if (!saveState()) return;
    renderSettings();
    toast("تم حفظ إعدادات النشاط.");
  });
  $("#export-data").addEventListener("click", exportJson);
  $("#export-report").addEventListener("click", exportCsv);
  $("#clear-data").addEventListener("click", () => {
    if (window.RifdCloud?.isSignedIn()) {
      return toast("سجلي الخروج أولاً؛ النسخة السحابية لن تُحذف عند مسح بيانات الجهاز.", true);
    }
    if (!window.confirm("سيتم حذف المنتجات والمبيعات والمصروفات من هذا الجهاز. هل تريدين المتابعة؟")) return;
    state = freshState();
    cart = [];
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("rifd-firebase-owner-v1");
    renderAll();
    toast("تمت إعادة البيانات إلى الإعدادات الأولية.");
  });
  window.addEventListener("online", setConnectionStatus);
  window.addEventListener("offline", setConnectionStatus);
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    installPrompt = event;
    $("#install-button").hidden = false;
  });
  $("#install-button").addEventListener("click", async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    installPrompt = null;
    $("#install-button").hidden = true;
  });
}

function initialize() {
  const now = new Date();
  $("#today-label").textContent = now.toLocaleDateString("ar-EG", { weekday: "long", day: "numeric", month: "long" });
  const hour = now.getHours();
  $("#greeting").textContent = hour < 12 ? "صباح الخير" : hour < 18 ? "مساء الخير" : "مساء النور";
  bindEvents();
  renderAll();
  setConnectionStatus();
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    navigator.serviceWorker.register("./service-worker.js").catch((error) => console.error("Offline app cache could not be registered:", error));
  }
}

initialize();

window.RifdApp = {
  getState: () => state,
  replaceState: (nextState) => {
    state = nextState;
    if (!saveState()) return false;
    renderAll();
    return true;
  },
  hasSavedState: () => Boolean(localStorage.getItem(STORAGE_KEY)),
  getBusinessState: () => state,
};
