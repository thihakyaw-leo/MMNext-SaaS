import {
  authenticateDevice,
  ingestEvent,
  validateEnvelope,
} from "@/lib/services/sync";

const MAX_PAYLOAD_BYTES = 256 * 1024;

// POST /api/sync/events — one POS outbox envelope per request.
// Idempotent on (tenant_id, event_id): retries return duplicate:true.
export async function POST({ locals, request }) {
  const { DB } = locals.runtime.env;

  const device = await authenticateDevice(DB, request);
  if (!device) {
    return Response.json({ message: "Invalid device token" }, { status: 401 });
  }

  const raw = await request.text();
  if (raw.length > MAX_PAYLOAD_BYTES) {
    return Response.json({ message: "Payload too large" }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return Response.json({ message: "Invalid JSON" }, { status: 400 });
  }

  const envelope = validateEnvelope(body);
  if (!envelope) {
    return Response.json({ message: "Invalid envelope" }, { status: 400 });
  }
  // Tenant comes from the device token, never from the body alone.
  if (envelope.tenantId !== device.tenantId) {
    return Response.json({ message: "Tenant mismatch" }, { status: 403 });
  }

  const stored = await ingestEvent(DB, device, envelope);
  return Response.json({ success: true, duplicate: !stored });
}
