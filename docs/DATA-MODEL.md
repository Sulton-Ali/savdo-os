# SavdoOS — Core Data Model (v0 draft)

PostgreSQL 16 + Drizzle. Every tenant-owned table carries `merchant_id` (FK, indexed).
All money columns are `bigint` in **tiyin**. All timestamps `timestamptz` (UTC).
IDs: `uuid v7` (time-ordered) unless noted. This is the Phase 0 draft — the Architect agent
evolves it via migrations + ADRs, never by editing history.

## Entity overview

```
merchants ─┬─ merchant_users
           ├─ channels ──────────── conversations ── messages
           ├─ channel_pairings (M5 Mode B)
           ├─ customers ─┬─ customer_addresses
           │             └─ (conversations link to customers)
           ├─ products ── product_variants ── stock_movements
           ├─ orders ─┬─ order_items
           │          ├─ invoices ── payments
           │          ├─ deliveries
           │          └─ order_events (audit)
           └─ webhook_events (raw audit of all inbound webhooks)
```

## Tables

### merchants
| column | type | notes |
|---|---|---|
| id | uuid pk | |
| name | text | shop display name |
| phone | text | owner contact |
| warehouse_address | text | pickup point (v1: single) |
| warehouse_lat / warehouse_lng | double precision | for courier claims |
| default_locale | text | `uz` \| `ru` |
| status | text | `active` \| `suspended` |
| created_at | timestamptz | |

### merchant_users
Seller logins (v1: one per merchant; schema ready for team seats).
`id, merchant_id, phone, display_name, role ('owner'|'operator'), auth fields, created_at`

### channels
A connected messaging integration for a merchant.
| column | notes |
|---|---|
| id, merchant_id | |
| type | `telegram_bot` \| `telegram_business` \| `instagram` |
| external_id | bot ID / business-connection ID / IG account ID |
| credentials_encrypted | provider token, encrypted at rest (AES-GCM, key outside DB) |
| webhook_secret | per-channel Telegram `secret_token` (NULL → legacy global env fallback) |
| status | `active` \| `disconnected` \| `error` |

### channel_pairings (M5 Mode B)
Short-lived Telegram Business pairing dance (ADR-007).
`id, merchant_id, code, status (pending|started|connected|expired), telegram_user_id,
channel_id, expires_at, created_at, updated_at` — 30-min TTL; polled by the app.

### customers
| column | notes |
|---|---|
| id, merchant_id | customer is **per-merchant** (no cross-merchant identity) |
| phone | nullable until captured; unique per merchant when set |
| display_name | from chat profile |
| lifetime_value | bigint tiyin, denormalized rollup |
| orders_count | int, denormalized |
| notes | seller free text |
| created_at | |

### customer_addresses
`id, customer_id, label, address_text, lat, lng, entrance/floor/apartment (text), comment, is_default, last_used_at`

### conversations
| column | notes |
|---|---|
| id, merchant_id, channel_id | |
| customer_id | nullable until identified/merged |
| external_thread_id | telegram chat id / IG conversation id (unique per channel) |
| status | `open` \| `archived` |
| last_message_at, unread_count | for inbox sorting/badges |

### messages
| column | notes |
|---|---|
| id, conversation_id | |
| direction | `inbound` \| `outbound` |
| kind | `text` \| `photo` \| `location` \| `system` (order/invoice/tracking cards) |
| body | text |
| media_url | object-storage key |
| external_message_id | provider id, unique per conversation (idempotent ingest) |
| sent_by | merchant_user_id nullable (outbound) |
| created_at | provider timestamp |

Index: `(conversation_id, created_at)`.

### products / product_variants
```
products:  id, merchant_id, title, description, photos (jsonb array of storage keys),
           status ('active'|'archived'), created_at
product_variants: id, product_id, sku (unique per merchant), attrs (jsonb: {size, color,...}),
           price bigint, quantity_on_hand int, quantity_reserved int
```
`quantity_*` columns are **materialized from stock_movements** inside the same transaction —
the ledger is the truth, the columns are the fast read.

### stock_movements  (append-only ledger)
| column | notes |
|---|---|
| id, merchant_id, variant_id | |
| type | `received` \| `reserved` \| `released` \| `sold` \| `adjusted` |
| quantity | int, signed convention documented in code |
| order_id | nullable FK — reservation/sale linkage |
| reason / actor | audit |
| created_at | |

### orders
| column | notes |
|---|---|
| id, merchant_id, customer_id, conversation_id | conversation = where it was born |
| status | `draft` \| `awaiting_payment` \| `paid` \| `dispatched` \| `delivered` \| `cancelled` |
| subtotal, delivery_fee, total | bigint tiyin |
| delivery_address_id | FK customer_addresses, nullable until dispatch |
| reservation_expires_at | TTL for auto-release |
| created_at, updated_at | |

### order_items
`id, order_id, variant_id, title_snapshot, attrs_snapshot, unit_price_snapshot, quantity`
(Snapshots — later catalog edits never mutate historical orders.)

### order_events (audit)
`id, order_id, from_status, to_status, actor ('seller'|'system'|'webhook:payme'|...), payload jsonb, created_at`

### invoices
| column | notes |
|---|---|
| id, merchant_id, order_id | |
| provider | `payme` \| `click` \| `aggregator:<name>` |
| provider_invoice_id | unique |
| amount | bigint tiyin, must equal order total at creation |
| url | billing link sent to customer |
| status | `pending` \| `paid` \| `expired` \| `cancelled` |
| expires_at, paid_at | |

### payments
`id, invoice_id, provider_txn_id (unique — idempotency key), amount, status, raw_payload jsonb, created_at`

### deliveries
| column | notes |
|---|---|
| id, merchant_id, order_id | |
| provider | `yandex` (later `uzum`) |
| claim_id | Yandex claim id, unique |
| status | provider status mapped to internal enum |
| courier_fee | bigint tiyin (quoted, then final) |
| tracking_url | sent to customer |
| courier_name, courier_phone | when assigned |
| raw_last_payload | jsonb, latest provider state |

### webhook_events (global inbound audit)
`id, source ('telegram'|'payme'|'click'|'yandex'|'instagram'), external_id, headers jsonb,
payload jsonb, signature_valid bool, processed_at nullable, error text nullable, created_at`
— every inbound webhook is stored **before** processing; replay tooling reads from here.

## Invariants the QA agents must test

1. `sum(stock_movements.quantity)` per variant == `quantity_on_hand + quantity_reserved` semantics.
2. An order can reach `paid` only via a `payments` row with a verified, previously-unseen `provider_txn_id`.
3. `invoices.amount == orders.total` at invoice creation; mismatch on webhook → flagged, not auto-paid.
4. Reservation expiry releases exactly the reserved quantities (no double-release).
5. No tenant table readable without `merchant_id` predicate (automated scoping test).
