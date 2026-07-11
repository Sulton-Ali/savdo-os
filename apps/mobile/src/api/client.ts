import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";

/**
 * API client. Base URL: manual override (login screen) > LAN host derived from the
 * Expo dev server (phone and dev machine share Wi-Fi) > localhost.
 */

const API_PORT = 3100;

export function defaultBaseUrl(): string {
  const hostUri: string | undefined = Constants.expoConfig?.hostUri;
  const host = hostUri?.split(":")[0];
  return host ? `http://${host}:${API_PORT}` : `http://localhost:${API_PORT}`;
}

let baseUrl = defaultBaseUrl();
let token: string | null = null;

export async function loadSession(): Promise<boolean> {
  const [storedUrl, storedToken] = await Promise.all([
    AsyncStorage.getItem("apiUrl"),
    AsyncStorage.getItem("token"),
  ]);
  if (storedUrl) baseUrl = storedUrl;
  token = storedToken;
  return token !== null;
}

export function getBaseUrl(): string {
  return baseUrl;
}

export function getToken(): string | null {
  return token;
}

export async function login(apiUrl: string, phone: string, password: string): Promise<void> {
  baseUrl = apiUrl.replace(/\/$/, "");
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, password }),
  });
  if (!res.ok)
    throw new Error(res.status === 401 ? "Telefon yoki parol noto'g'ri" : "Server xatosi");
  const data = (await res.json()) as { token: string };
  token = data.token;
  await AsyncStorage.multiSet([
    ["apiUrl", baseUrl],
    ["token", token],
  ]);
}

export async function register(
  apiUrl: string,
  args: { phone: string; password: string; shopName: string; displayName?: string },
): Promise<void> {
  baseUrl = apiUrl.replace(/\/$/, "");
  const res = await fetch(`${baseUrl}/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    if (res.status === 409) throw new Error("Bu telefon raqam allaqachon ro'yxatdan o'tgan");
    if (res.status === 429) throw new Error("Juda ko'p urinish — keyinroq urinib ko'ring");
    throw new Error("Ro'yxatdan o'tib bo'lmadi");
  }
  const data = (await res.json()) as { token: string };
  token = data.token;
  await AsyncStorage.multiSet([
    ["apiUrl", baseUrl],
    ["token", token],
  ]);
}

export async function logout(): Promise<void> {
  token = null;
  await AsyncStorage.removeItem("token");
}

export interface ChannelDto {
  id: string;
  type: string;
  externalId: string;
  status: string;
  createdAt: string;
}

export interface PairingDto {
  id: string;
  code: string;
  status: string;
  expiresAt: string;
  deepLink?: string;
  channelId?: string | null;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      // only claim JSON when a body is present — Fastify 400s empty JSON bodies
      ...(init?.body != null ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`API ${res.status}: ${path} ${body}`);
  }
  return (await res.json()) as T;
}

/** Raw image upload — the API expects an image/* body, not JSON. */
export async function uploadProductPhoto(
  productId: string,
  uri: string,
  mimeType?: string,
): Promise<boolean> {
  const blob = await (await fetch(uri)).blob();
  const res = await fetch(`${baseUrl}/products/${productId}/photos`, {
    method: "POST",
    headers: {
      "content-type": mimeType ?? "image/jpeg",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: blob,
  });
  return res.ok;
}

export interface ConversationDto {
  id: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  status: string;
  unreadCount: number;
  lastMessageAt: string | null;
  lastMessageBody: string | null;
}

export interface MessageDto {
  id: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  kind: string;
  body: string | null;
  mediaUrl: string | null;
  createdAt: string;
}

export interface VariantDto {
  id: string;
  sku: string;
  attrs: Record<string, string>;
  price: string;
  quantityOnHand: number;
  quantityReserved: number;
  lowStockThreshold: number;
  lowStock: boolean;
}

export interface ProductDto {
  id: string;
  title: string;
  description: string | null;
  photos: string[];
  variants: VariantDto[];
}

export interface OrderItemDto {
  id: string;
  variantId: string;
  title: string;
  attrs: Record<string, string>;
  unitPrice: string;
  quantity: number;
}

export interface OrderDto {
  id: string;
  status: string;
  customerId: string;
  customerName: string | null;
  conversationId: string | null;
  subtotal: string;
  deliveryFee: string;
  total: string;
  reservationExpiresAt: string | null;
  createdAt: string;
  items?: OrderItemDto[];
  events?: { from: string | null; to: string; actor: string; at: string; method?: string | null }[];
}

export interface InvoiceDto {
  id: string;
  orderId: string;
  provider: string;
  providerInvoiceId: string;
  amount: string;
  url: string;
  status: string;
  expiresAt: string | null;
  paidAt: string | null;
  createdAt: string;
  providerStatus?: string;
}

export interface DeliveryDto {
  id: string;
  orderId: string;
  provider: string;
  claimId: string | null;
  status: string | null;
  courierFee: string | null;
  courierName: string | null;
  courierPhone: string | null;
  trackingUrl: string | null;
  updatedAt?: string;
}

export interface DeliveryQuoteDto {
  orderId: string;
  provider: string;
  fee: string;
  etaMinutes: number;
}
