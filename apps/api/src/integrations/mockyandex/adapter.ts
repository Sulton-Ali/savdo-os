import { newId } from "@savdo/shared";
import type { ClaimInfo, ClaimStatus, CourierProvider, CourierQuote, GeoPoint } from "../couriers";

const COURIERS = [
  { name: "Rustam T.", phone: "+998901112233" },
  { name: "Dilshod K.", phone: "+998902223344" },
  { name: "Alisher M.", phone: "+998903334455" },
];

interface MockClaim {
  claimId: string;
  status: ClaimStatus;
  accepted: boolean;
  courier: (typeof COURIERS)[number];
  /** claims whose order comment asks for failure simulate a no-courier outcome */
  failMode: "none" | "no_courier" | "cancel_midway";
  createdAt: number;
}

/**
 * Local stand-in for the Yandex Delivery claims API. Deterministic pricing from
 * haversine distance; claim statuses advance on each poll tick (the delivery worker
 * polls, mirroring the production plan of polling the claims journal).
 * Failure simulation: pass comment "SIMULATE:no_courier" or "SIMULATE:cancel_midway".
 */
export class MockYandexProvider implements CourierProvider {
  readonly name = "mockyandex";
  private readonly claims = new Map<string, MockClaim>();

  constructor(private readonly publicApiUrl: string) {}

  async checkPrice(from: GeoPoint, to: GeoPoint): Promise<CourierQuote> {
    const km = haversineKm(from, to);
    // base 15 000 UZS + 4 000 UZS/km, in tiyin
    const fee = 1_500_000n + BigInt(Math.ceil(km)) * 400_000n;
    return { fee, etaMinutes: 15 + Math.ceil(km * 3) };
  }

  async createClaim(input: {
    orderId: string;
    from: GeoPoint;
    to: GeoPoint;
    comment?: string;
  }): Promise<{ claimId: string }> {
    const claimId = `claim_${newId()}`;
    const failMode = input.comment?.includes("SIMULATE:no_courier")
      ? "no_courier"
      : input.comment?.includes("SIMULATE:cancel_midway")
        ? "cancel_midway"
        : "none";
    this.claims.set(claimId, {
      claimId,
      status: "created",
      accepted: false,
      courier: COURIERS[Math.floor(Math.random() * COURIERS.length)] ?? COURIERS[0],
      failMode,
      createdAt: Date.now(),
    } as MockClaim);
    return { claimId };
  }

  async acceptClaim(claimId: string): Promise<void> {
    const claim = this.claims.get(claimId);
    if (!claim) throw new Error(`unknown claim ${claimId}`);
    claim.accepted = true;
  }

  /** each poll advances the lifecycle one step — fast enough to demo, slow enough to watch */
  async getClaim(claimId: string): Promise<ClaimInfo> {
    const claim = this.claims.get(claimId);
    if (!claim) throw new Error(`unknown claim ${claimId}`);

    if (claim.accepted && claim.status !== "cancelled" && claim.status !== "failed") {
      claim.status = this.nextStatus(claim);
    }
    return {
      claimId,
      status: claim.status,
      ...(claim.status === "performer_found" ||
      claim.status === "pickuped" ||
      claim.status === "delivered"
        ? {
            courierName: claim.courier.name,
            courierPhone: claim.courier.phone,
            trackingUrl: `${this.publicApiUrl}/mock-track/${claimId}`,
          }
        : {}),
    };
  }

  private nextStatus(claim: MockClaim): ClaimStatus {
    switch (claim.status) {
      case "created":
        return claim.failMode === "no_courier" ? "failed" : "performer_found";
      case "performer_found":
        return claim.failMode === "cancel_midway" ? "cancelled" : "pickuped";
      case "pickuped":
        return "delivered";
      default:
        return claim.status;
    }
  }

  async cancelClaim(claimId: string): Promise<void> {
    const claim = this.claims.get(claimId);
    if (claim) claim.status = "cancelled";
  }

  /** for the mock tracking page */
  peek(claimId: string): MockClaim | undefined {
    return this.claims.get(claimId);
  }
}

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const sa =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(sa));
}
