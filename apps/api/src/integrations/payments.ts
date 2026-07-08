import type { Tiyin } from "@savdo/shared";

/**
 * Payment adapter boundary (ADR-004): Payme / Click / aggregator / mockpay are swappable
 * implementations. Domain code (modules/payments) talks only to this interface.
 *
 * Webhook signing: providers sign a canonical string of the money-relevant fields
 * (Click-style). `signaturePayload` builds it; implementations HMAC it with their secret.
 */

export interface CreatedInvoice {
  providerInvoiceId: string;
  /** billing URL the customer opens */
  url: string;
}

export interface PaymentWebhook {
  providerInvoiceId: string;
  providerTxnId: string;
  /** tiyin */
  amount: Tiyin;
  outcome: "paid" | "failed";
}

export interface PaymentProvider {
  readonly name: string;
  createInvoice(input: {
    invoiceId: string;
    amount: Tiyin;
    description: string;
  }): Promise<CreatedInvoice>;
  /** verify a webhook's signature over its canonical payload string */
  verifySignature(webhook: PaymentWebhook, signature: string): boolean;
  /** provider-side status for reconciliation re-checks */
  queryStatus(providerInvoiceId: string): Promise<"pending" | "paid" | "failed" | "unknown">;
}

export function signaturePayload(w: PaymentWebhook): string {
  return `${w.providerInvoiceId}.${w.providerTxnId}.${w.amount.toString()}.${w.outcome}`;
}
