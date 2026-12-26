import { connection } from "../../../src/connect/connection.ts";

/** What Connect asks every 3 seconds (F04 D11). It never carries the code. */
export async function GET() {
  const now = await connection();
  const headers = { "Cache-Control": "private, no-store" };
  if (!now) return Response.json({ id: null }, { headers });
  if ("failed" in now) return Response.json(null, { status: now.failed === "signed_out" ? 401 : 503, headers });
  return Response.json({ id: now.code.id, status: now.status, left: now.code.left }, { headers });
}
