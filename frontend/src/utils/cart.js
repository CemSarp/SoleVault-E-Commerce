import { httpRequest } from "../lib/http";

const GUEST_CART_KEY = "solevault_guest_cart";

export function toCartPayload(sneaker, sizeOption, quantity = 1) {
  if (!sizeOption?.id) {
    throw new Error("Select a size before adding to cart.");
  }
  const productId = Number(sneaker.product_id ?? sneaker.id);
  const productSlug = sneaker.slug || (productId ? `sneaker-${productId}` : "");
  return {
    product_id: productId,
    size_id: sizeOption.id,
    product_slug: productSlug,
    product_name: sneaker.name,
    brand: sneaker.brand ?? "",
    description: sneaker.description ?? "",
    accent: sneaker.accent ?? "",
    image_url: sneaker.image ?? "",
    unit_price: sneaker.price,
    quantity: Math.max(1, Number(quantity) || 1),
  };
}

export function getGuestCart() {
  try {
    const parsed = JSON.parse(localStorage.getItem(GUEST_CART_KEY) || "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    const cleaned = parsed.filter((item) => Number(item.size_id) > 0);
    if (cleaned.length !== parsed.length) {
      localStorage.setItem(GUEST_CART_KEY, JSON.stringify(cleaned));
    }
    return cleaned;
  } catch {
    return [];
  }
}

function saveGuestCart(items) {
  localStorage.setItem(GUEST_CART_KEY, JSON.stringify(items));
}

export function clearGuestCart() {
  localStorage.removeItem(GUEST_CART_KEY);
}

function entryKey(productId, sizeId) {
  return `${productId}:${sizeId}`;
}

export function addToGuestCart(sneaker, sizeOption, quantity = 1) {
  if (!sizeOption?.id) {
    throw new Error("Select a size before adding to cart.");
  }
  const qtyToAdd = Math.max(1, Number(quantity) || 1);
  const sizeStock = Number(sizeOption.stock ?? 0);
  if (sizeStock <= 0) {
    throw new Error(`Size ${sizeOption.size_system} ${sizeOption.size} is out of stock.`);
  }

  const cart = getGuestCart();
  const productId = Number(sneaker.product_id ?? sneaker.id);
  const slug = sneaker.slug || `sneaker-${productId}`;
  const key = entryKey(productId, sizeOption.id);
  const existing = cart.find(
    (item) => entryKey(item.product_id ?? Number(String(item.slug || "").replace("sneaker-", "")), item.size_id) === key
  );

  if (existing) {
    if (existing.quantity + qtyToAdd > sizeStock) {
      throw new Error(`Only ${sizeStock} left for size ${sizeOption.size_system} ${sizeOption.size}.`);
    }
    existing.quantity += qtyToAdd;
    existing.price = Number(sneaker.price);
  } else {
    if (qtyToAdd > sizeStock) {
      throw new Error(`Only ${sizeStock} left for size ${sizeOption.size_system} ${sizeOption.size}.`);
    }
    cart.push({
      id: `local-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      slug,
      product_id: productId,
      size_id: sizeOption.id,
      size: sizeOption.size,
      size_system: sizeOption.size_system,
      name: sneaker.name,
      brand: sneaker.brand ?? "",
      description: sneaker.description ?? "",
      accent: sneaker.accent ?? "",
      image: sneaker.image ?? "",
      price: Number(sneaker.price),
      quantity: qtyToAdd,
    });
  }

  saveGuestCart(cart);
  return [...cart];
}

export function updateGuestCartItem(id, quantity) {
  const cart = getGuestCart().map((item) => (item.id === id ? { ...item, quantity } : item));
  saveGuestCart(cart);
  return [...cart];
}

export function removeGuestCartItem(id) {
  const cart = getGuestCart().filter((item) => item.id !== id);
  saveGuestCart(cart);
  return [...cart];
}

/**
 * Merge guest cart items into the authenticated customer's server cart.
 * Only drops items that succeeded or were permanently rejected with 400/404;
 * retains items if a transient network/auth error occurs so nothing is silently lost.
 */
export async function mergeGuestCartToServer() {
  const guestItems = getGuestCart();
  if (!guestItems.length) return;

  const retained = [];
  for (const item of guestItems) {
    const productId =
      Number(item.product_id) ||
      Number(String(item.slug || "").replace("sneaker-", ""));
    if (!Number.isFinite(productId) || productId < 1) {
      continue;
    }
    try {
      await httpRequest("/api/cart/items/", {
        method: "POST",
        body: {
          product_id: productId,
          size_id: item.size_id,
          product_slug: item.slug || `sneaker-${productId}`,
          product_name: item.name,
          brand: item.brand,
          description: item.description,
          accent: item.accent,
          image_url: item.image,
          unit_price: item.price,
          quantity: item.quantity,
        },
      });
    } catch (error) {
      if (error?.status === 400 || error?.status === 404) {
        // Item no longer available or out of stock — drop from guest queue
        continue;
      }
      retained.push(item);
    }
  }

  if (retained.length) {
    saveGuestCart(retained);
  } else {
    clearGuestCart();
  }
}
