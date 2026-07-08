import { createHmac, timingSafeEqual } from "node:crypto";
import { newId } from "@savdo/shared";
import {
  type CreatedInvoice,
  type PaymentProvider,
  type PaymentWebhook,
  signaturePayload,
} from "../payments";

/**
 * Local stand-in for a payment aggregator. The "hosted checkout page" is served by our
 * own API at /mock-checkout/:invoiceId; pressing Pay fires a signed webhook back into
 * /webhooks/mockpay over real HTTP — so the production pipeline (signature check,
 * idempotency, amount check) is exercised exactly as it will be with Payme/Click.
 */
export class MockPayProvider implements PaymentProvider {
  readonly name = "mockpay";
  /** provider-side truth for reconciliation queries */
  private readonly statuses = new Map<string, "pending" | "paid" | "failed">();

  constructor(
    private readonly signingSecret: string,
    private readonly publicApiUrl: string,
  ) {}

  async createInvoice(input: { invoiceId: string; description: string }): Promise<CreatedInvoice> {
    const providerInvoiceId = `mp_${newId()}`;
    this.statuses.set(providerInvoiceId, "pending");
    return {
      providerInvoiceId,
      url: `${this.publicApiUrl}/mock-checkout/${input.invoiceId}`,
    };
  }

  sign(webhook: PaymentWebhook): string {
    return createHmac("sha256", this.signingSecret).update(signaturePayload(webhook)).digest("hex");
  }

  verifySignature(webhook: PaymentWebhook, signature: string): boolean {
    const expected = this.sign(webhook);
    const a = Buffer.from(expected, "hex");
    const b = Buffer.from(signature.length === expected.length ? signature : "", "hex");
    return a.length === b.length && timingSafeEqual(a, b);
  }

  /** called by the mock checkout page when the buyer presses Pay/Fail */
  recordOutcome(providerInvoiceId: string, outcome: "paid" | "failed"): void {
    this.statuses.set(providerInvoiceId, outcome);
  }

  async queryStatus(providerInvoiceId: string): Promise<"pending" | "paid" | "failed" | "unknown"> {
    return this.statuses.get(providerInvoiceId) ?? "unknown";
  }
}
