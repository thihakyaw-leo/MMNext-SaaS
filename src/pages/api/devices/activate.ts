import { sha256Hex } from "@/lib/services/sync";

// POST /api/devices/activate { code, deviceName }
// Exchanges a single-use activation code for a device token (shown once).
export async function POST({ locals, request }) {
  const { DB } = locals.runtime.env;
  const body = await request.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.trim().toUpperCase() : "";
  const deviceName = typeof body?.deviceName === "string" ? body.deviceName.slice(0, 100) : null;
  if (!code) {
    return Response.json({ message: "Activation code required" }, { status: 400 });
  }

  const row = await DB.prepare(
    `SELECT id, tenant_id FROM activation_codes
     WHERE code_hash = ? AND used_at IS NULL AND expires_at > CURRENT_TIMESTAMP`,
  )
    .bind(await sha256Hex(code))
    .first();
  if (!row) {
    return Response.json({ message: "Invalid or expired code" }, { status: 401 });
  }

  const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
  const token = [...tokenBytes].map((b) => b.toString(16).padStart(2, "0")).join("");

  await DB.batch([
    DB.prepare("UPDATE activation_codes SET used_at = CURRENT_TIMESTAMP WHERE id = ? AND used_at IS NULL").bind(row.id),
    DB.prepare("INSERT INTO devices (tenant_id, name, token_hash) VALUES (?, ?, ?)").bind(
      row.tenant_id,
      deviceName,
      await sha256Hex(token),
    ),
  ]);

  return Response.json({ success: true, tenantId: row.tenant_id, deviceToken: token });
}
