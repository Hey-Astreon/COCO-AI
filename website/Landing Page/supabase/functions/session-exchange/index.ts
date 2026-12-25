import {
  buildCorsHeaders,
  createAdminClient,
  errorResponse,
  getVerifiedUser,
  jsonResponse,
  randomBase64Url,
  sha256Hex,
} from "../_shared/broker.ts";

const CODE_TTL_SECONDS = 60;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req, "POST, OPTIONS") });
  }
  if (req.method !== "POST") {
    return errorResponse(req, 405, "Method not allowed.", "POST, OPTIONS");
  }

  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return errorResponse(req, 400, "Invalid JSON payload.", "POST, OPTIONS");
    }

    const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "exchange";

    if (action === "issue") {
      const auth = await getVerifiedUser(req, { requireEmailVerified: false });
      if (auth.response || !auth.caller) return auth.response!;

      const refreshToken = typeof body.refresh_token === "string" ? body.refresh_token.trim() : "";
      if (!refreshToken || refreshToken.length > 4096) {
        return errorResponse(req, 400, "Valid refresh_token is required.", "POST, OPTIONS");
      }

      const rawCode = randomBase64Url(32);
      const codeHash = await sha256Hex(rawCode);
      const expiresAt = new Date(Date.now() + CODE_TTL_SECONDS * 1000).toISOString();

      const { error: insertErr } = await auth.caller.admin
        .from("desktop_auth_codes")
        .insert({
          code_hash: codeHash,
          user_id: auth.caller.user.id,
          access_token: auth.caller.token,
          refresh_token: refreshToken,
          expires_at: expiresAt,
        });

      if (insertErr) {
        console.error("[session-exchange] Code insert failed:", insertErr.message);
        return errorResponse(req, 500, "Could not issue desktop sign-in code.", "POST, OPTIONS");
      }

      return jsonResponse(
        req,
        { code: rawCode, expires_in: CODE_TTL_SECONDS },
        200,
        "POST, OPTIONS",
      );
    }

    // Exchange single-use authorization code
    const rawCode = typeof body.code === "string" ? body.code.trim() : "";
    if (!rawCode || rawCode.length < 32 || rawCode.length > 128) {
      return errorResponse(req, 401, "Invalid or expired sign-in code.", "POST, OPTIONS");
    }

    const codeHash = await sha256Hex(rawCode);
    const admin = createAdminClient();
    const { data: consumedRows, error: consumeErr } = await admin.rpc(
      "exchange_desktop_auth_code",
      { p_code_hash: codeHash },
    );
    const row = Array.isArray(consumedRows) ? consumedRows[0] : consumedRows;

    if (consumeErr || !row?.user_id) {
      if (consumeErr) console.error("[session-exchange] Consume RPC failed:", consumeErr.message);
      return errorResponse(req, 401, "Invalid or expired sign-in code.", "POST, OPTIONS");
    }

    const { data: userRes, error: userErr } = await admin.auth.admin.getUserById(row.user_id);
    const { data: profile } = await admin
      .from("user_profiles")
      .select(
        "id, email, display_name, avatar_url, subscription_tier, tokens_remaining, tokens_limit, audio_minutes_remaining, audio_minutes_limit, quota_reset_at",
      )
      .eq("id", row.user_id)
      .single();

    if (userErr || !userRes?.user) {
      return errorResponse(req, 401, "Account not found.", "POST, OPTIONS");
    }

    return jsonResponse(
      req,
      {
        access_token: row.access_token,
        refresh_token: row.refresh_token,
        user: {
          id: userRes.user.id,
          email: userRes.user.email,
          email_verified: Boolean(userRes.user.email_confirmed_at),
        },
        profile: profile ?? null,
      },
      200,
      "POST, OPTIONS",
    );
  } catch (err) {
    console.error("[session-exchange] Unexpected error:", err);
    return errorResponse(req, 500, "Unable to complete sign-in exchange.", "POST, OPTIONS");
  }
});
