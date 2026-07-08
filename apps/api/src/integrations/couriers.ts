import type { Tiyin } from "@savdo/shared";

/**
 * Courier adapter boundary (ARCHITECTURE.md §4.2): Yandex Delivery claims API is the
 * production target (check-price / create / accept / info / cancel — INTEGRATIONS.md §3);
 * MockYandex implements the same lifecycle locally. Uzum Tezkor can slot in later.
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface CourierQuote {
  fee: Tiyin;
  etaMinutes: number;
}

export type ClaimStatus =
  | "created"
  | "performer_found"
  | "pickuped"
  | "delivered"
  | "cancelled"
  | "failed";

export interface ClaimInfo {
  claimId: string;
  status: ClaimStatus;
  courierName?: string;
  courierPhone?: string;
  trackingUrl?: string;
  finalFee?: Tiyin;
}

export interface CourierProvider {
  readonly name: string;
  checkPrice(from: GeoPoint, to: GeoPoint): Promise<CourierQuote>;
  createClaim(input: {
    orderId: string;
    from: GeoPoint;
    to: GeoPoint;
    comment?: string;
  }): Promise<{ claimId: string }>;
  acceptClaim(claimId: string): Promise<void>;
  /** poll current claim state (Yandex: claims journal / claims/info) */
  getClaim(claimId: string): Promise<ClaimInfo>;
  cancelClaim(claimId: string): Promise<void>;
}
