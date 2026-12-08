const params = new URLSearchParams(location.search);
const useLocalRuntime = params.get("runtime") === "local";
const path = location.pathname;
document.querySelector("[data-home]").hidden = path !== "/";
document.querySelector("[data-story]").hidden = path !== "/activity";
const pageNames = { "/orders": "Bestsellers", "/inventory": "Shop all", "/activity": "Our story" };
document.title = `${pageNames[path] ?? "Goods for the everyday"} | North Star Supply`;
if (path === "/orders") document.querySelector("#collection-title").textContent = "The everyday bestsellers.";
if (path === "/inventory") document.querySelector("#collection-title").textContent = "Good things, all in one place.";
for (const link of document.querySelectorAll('a[href^="/"]')) {
  const url = new URL(link.href);
  url.search = location.search;
  link.href = url.pathname + url.search;
  if (link.closest("nav") && url.pathname === path) link.setAttribute("aria-current", "page");
}
const products = {
  tote: { name: "Everyday Tote", price: 38, colors: ["Natural", "Olive", "Ink"] },
  mug: { name: "Ceramic Mug", price: 24, colors: ["Oat", "Clay", "Forest"] },
  throw: { name: "Weekend Throw", price: 78, colors: ["Sand", "Moss", "Stone"] },
  bottle: { name: "Daybreak Bottle", price: 32, colors: ["Chalk", "Sage", "Midnight"] },
};
const money = (value) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
const storageKey = "north-star-demo-bag";
let bag = [];
try {
  const saved = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]");
  if (Array.isArray(saved)) bag = saved.filter((item) => item && Object.hasOwn(products, item.id) && products[item.id].colors.includes(item.color) && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 99);
} catch { /* A fresh bag also works when browser storage is unavailable. */ }
const dialog = document.querySelector("#bag");
const status = document.querySelector("#shop-status");
function renderBag() {
  const count = bag.reduce((sum, item) => sum + item.quantity, 0);
  const total = bag.reduce((sum, item) => sum + products[item.id].price * item.quantity, 0);
  document.querySelector("#bag-count").textContent = count;
  document.querySelector("#subtotal").textContent = money(total);
  document.querySelector("#shipping-note").textContent = total >= 100 ? "Your order qualifies for free shipping." : `${money(100 - total)} away from free shipping.`;
  document.querySelector("#checkout").disabled = count === 0;
  document.querySelector("#checkout-status").textContent = "Shipping and taxes calculated at checkout.";
  const items = document.querySelector("#bag-items");
  items.replaceChildren();
  if (!count) {
    const empty = document.createElement("p");
    empty.textContent = "Your bag is waiting for something good.";
    items.append(empty);
  }
  bag.forEach((item, index) => {
    const product = products[item.id];
    const row = document.createElement("div");
    row.className = "bag-item";
    // Product names and colors come only from the fixed catalog above.
    row.innerHTML = `<div><strong>${product.name}</strong><p>${item.color} · ${money(product.price)}</p></div><strong>${money(product.price * item.quantity)}</strong><div class="quantity"><button type="button" data-change="-1" data-index="${index}" aria-label="Decrease ${product.name} ${item.color} quantity">−</button><span>${item.quantity}</span><button type="button" data-change="1" data-index="${index}" aria-label="Increase ${product.name} ${item.color} quantity" ${item.quantity >= 99 ? "disabled" : ""}>+</button></div><button type="button" data-remove="${index}" aria-label="Remove ${product.name} ${item.color}">Remove</button>`;
    items.append(row);
  });
  try { sessionStorage.setItem(storageKey, JSON.stringify(bag)); } catch { /* Shopping still works in memory. */ }
}
document.querySelectorAll("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    document.querySelectorAll("[data-filter]").forEach((filter) => filter.setAttribute("aria-pressed", String(filter === button)));
    let visible = 0;
    document.querySelectorAll("[data-product]").forEach((card) => {
      card.hidden = button.dataset.filter !== "all" && card.dataset.category !== button.dataset.filter;
      if (!card.hidden) visible++;
    });
    document.querySelector("#product-count").textContent = `${visible} goods, thoughtfully chosen`;
  });
});
document.querySelectorAll("[data-add]").forEach((button) => {
  button.addEventListener("click", () => {
    const id = button.dataset.add;
    const color = button.closest("article").querySelector("select").value;
    const existing = bag.find((item) => item.id === id && item.color === color);
    if (existing?.quantity >= 99) { status.textContent = "You've reached the limit of 99 for this item."; return; }
    if (existing) existing.quantity++;
    else bag.push({ id, color, quantity: 1 });
    renderBag();
    status.textContent = `${products[id].name} in ${color} added to your bag.`;
  });
});
let bagTrigger;
document.querySelectorAll(".bag-toggle").forEach((button) => button.addEventListener("click", () => {
  bagTrigger = button;
  // Keep the feedback widget usable while reviewing the bag.
  dialog.show();
  document.querySelector("#close-bag").focus();
}));
function closeBag() {
  dialog.close();
  bagTrigger?.focus();
}
document.querySelector("#close-bag").addEventListener("click", closeBag);
dialog.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closeBag();
  }
});
document.querySelector("#bag-items").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  const index = Number(button.dataset.index ?? button.dataset.remove);
  const action = button.dataset.change;
  if (action) bag[index].quantity += Number(action);
  if (!action || bag[index].quantity === 0) bag.splice(index, 1);
  renderBag();
  const next = document.querySelectorAll("#bag-items button");
  (next[Math.min(index * 3, next.length - 1)] ?? document.querySelector("#close-bag")).focus();
});
document.querySelector("#checkout").addEventListener("click", () => {
  document.querySelector("#checkout-status").textContent = "Checkout is currently unavailable. Your items are saved in your bag.";
});
renderBag();
const { mountFeedbackWidget } = await import(useLocalRuntime ? "/dist/runtime/index.js" : "/dist/index.js");
window.feetbagWidget = mountFeedbackWidget({
  projectKey: "feetbag-live-demo",
  environment: "local-demo",
  ...(params.get("theme") ? { theme: params.get("theme") } : {}),
  ...(useLocalRuntime ? {} : { manifestUrl: "https://yes6jdo7psprcjve4b4vhpwmgi0hgquo.lambda-url.eu-central-1.on.aws/channels/staging.json" }),
});
