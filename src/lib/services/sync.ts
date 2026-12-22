// POS cloud sync: device-token auth + idempotent event ingest.
// Tokens/codes are SHA-256 hashed at rest; plaintext shown once at issue.

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export interface DeviceContext {
  deviceId: number;
  tenantId: number;
}

export async function authenticateDevice(
  db: D1Database,
  request: Request,
): Promise<DeviceContext | null> {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  if (!token) return null;
  const row = await db
    .prepare(
      `SELECT d.id AS device_id, d.tenant_id AS tenant_id
       FROM devices d JOIN tenants t ON t.id = d.tenant_id
       WHERE d.token_hash = ? AND d.revoked_at IS NULL AND t.status = 'active'`,
    )
    .bind(await sha256Hex(token))
    .first<{ device_id: number; tenant_id: number }>();
  if (!row) return null;
  await db
    .prepare("UPDATE devices SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?")
    .bind(row.device_id)
    .run();
  return { deviceId: row.device_id, tenantId: row.tenant_id };
}

export interface SyncEnvelope {
  eventId: string;
  tenantId: number;
  eventType: string;
  aggregateType: string;
  aggregateId: number;
  payload: unknown;
}

export function validateEnvelope(body: unknown): SyncEnvelope | null {
  if (!body || typeof body !== "object") return null;
  const e = body as Record<string, unknown>;
  if (typeof e.eventId !== "string" || e.eventId.length === 0 || e.eventId.length > 64) return null;
  if (typeof e.eventType !== "string" || e.eventType.length === 0 || e.eventType.length > 100) return null;
  if (typeof e.aggregateType !== "string" || e.aggregateType.length === 0 || e.aggregateType.length > 100) return null;
  if (typeof e.aggregateId !== "number" || !Number.isInteger(e.aggregateId)) return null;
  if (typeof e.tenantId !== "number" || !Number.isInteger(e.tenantId)) return null;
  return {
    eventId: e.eventId,
    tenantId: e.tenantId,
    eventType: e.eventType,
    aggregateType: e.aggregateType,
    aggregateId: e.aggregateId,
    payload: e.payload ?? {},
  };
}

/** Returns true when the event was newly stored, false for a duplicate. */
export async function ingestEvent(
  db: D1Database,
  device: DeviceContext,
  envelope: SyncEnvelope,
): Promise<boolean> {
  const result = await db
    .prepare(
      `INSERT OR IGNORE INTO sync_events
         (tenant_id, device_id, event_id, event_type, aggregate_type, aggregate_id, payload_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      device.tenantId,
      device.deviceId,
      envelope.eventId,
      envelope.eventType,
      envelope.aggregateType,
      envelope.aggregateId,
      JSON.stringify(envelope.payload),
    )
    .run();
  return (result.meta.changes ?? 0) > 0;
}
