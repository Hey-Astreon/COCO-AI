import { buildCorsHeaders, errorResponse, jsonResponse } from "../_shared/broker.ts";

Deno.serve((req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req, "GET, OPTIONS") });
  }
  if (req.method !== "GET") {
    return errorResponse(req, 405, "Method not allowed.", "GET, OPTIONS");
  }
  return jsonResponse(req, { ok: true, ts: new Date().toISOString() }, 200, "GET, OPTIONS");
});
