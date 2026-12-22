# MMNext POS Cloud Sync — Design (Phase B scaffold, 2026-12-22)

Stack: existing Astro + Cloudflare Workers + D1 (free tier). No deploy
without Leo's explicit approval; this branch is local-only scaffold.

## Protocol (matches POS `HttpSyncTransport`)

POS POSTs one JSON envelope per event to `Sync:Endpoint` with
`Authorization: Bearer <device-token>`:

```json
{
  "eventId": "guid (client idempotency key)",
  "tenantId": 1,
  "eventType": "SaleCompleted | SaleReturned | StockMovementRecorded",
  "aggregateType": "Sale | SalesReturn | StockMovement",
  "aggregateId": 42,
  "payload": { }
}
```

Server rules:
- Authenticate the device token (SHA-256 hash at rest in `devices`),
  resolve the tenant from the device — never trust the body's tenantId;
  reject on mismatch.
- Idempotent ingest: `UNIQUE(tenant_id, event_id)` + `INSERT OR IGNORE`;
  a retry after a lost response returns 200 with `duplicate: true`.
- Append-only facts only. Stock is a movement sum, so conflicts are rare;
  master data (products/prices) flows cloud -> POS with a version cursor
  (next step, `GET /api/sync/master-data?since=`).
- Payload cap 256 KB per event; batch endpoint later if D1 write limits bite.

## Tables (migration 0004)

- `tenants` — one row per shop/company, links to existing `customers`
  (billing) via `customer_id`.
- `devices` — per-POS-install token hash, tenant FK, last_seen_at, revoked.
- `sync_events` — ingested envelopes, unique (tenant_id, event_id).
- `activation_codes` — hash-only, single-use, expiry (mirrors POS-side
  provisioning codes); `POST /api/devices/activate` exchanges a code for a
  device token shown exactly once.

## Next steps

1. Master-data pull with version cursor + POS-side apply.
2. Admin UI: tenants/devices list, revoke device, issue activation code.
3. Billing: map tenant -> customer_subscriptions; manual payment confirm,
   then KBZPay/WavePay.
4. Rate limiting (Cloudflare) on activate/ingest; audit log table.
