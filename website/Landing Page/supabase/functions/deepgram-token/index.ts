import {
  buildCorsHeaders,
  errorResponse,
  getVerifiedUser,
  jsonResponse,
} from "../_shared/broker.ts";

const MAX_GRANT_MINUTES = 10.0;
const MIN_GRANT_MINUTES = 0.5;
const GRANT_TTL_SECONDS = 600;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req, "POST, OPTIONS") });
  }
  if (req.method !== "POST") {
    return errorResponse(req, 405, "Method not allowed.", "POST, OPTIONS");
  }

  try {
    const auth = await getVerifiedUser(req, { requireEmailVerified: true });
    if (auth.response || !auth.caller) return auth.response!;

    const { user, admin } = auth.caller;
    const deepgramApiKey = Deno.env.get("DEEPGRAM_API_KEY")?.trim();
    if (!deepgramApiKey) {
      console.error("[deepgram-token] DEEPGRAM_API_KEY missing in function secrets.");
      return errorResponse(req, 503, "Audio service is temporarily unavailable.", "POST, OPTIONS");
    }

    const { data: profile, error: profileErr } = await admin
      .from("user_profiles")
      .select("audio_minutes_remaining, subscription_tier")
      .eq("id", user.id)
      .single();

    if (profileErr || !profile) {
      console.error("[deepgram-token] Profile lookup failed:", profileErr?.message);
      return errorResponse(req, 404, "Profile not found.", "POST, OPTIONS");
    }

    const available = Number(profile.audio_minutes_remaining ?? 0);
    if (!Number.isFinite(available) || available < MIN_GRANT_MINUTES) {
      return errorResponse(
        req,
        402,
        "Monthly audio minute limit reached. Please upgrade your plan.",
        "POST, OPTIONS",
      );
    }

    const grantMinutes = Math.min(MAX_GRANT_MINUTES, Math.floor(available * 100) / 100);
    const grantTtlSeconds = Math.max(30, Math.min(GRANT_TTL_SECONDS, Math.round(grantMinutes * 60)));
    const { data: reserveRows, error: reserveErr } = await admin.rpc(
      "consume_audio_minutes_atomic",
      {
        p_user_id: user.id,
        p_minutes: grantMinutes,
      },
    );

    const reserve = Array.isArray(reserveRows) ? reserveRows[0] : reserveRows;
    if (reserveErr || !reserve?.allowed) {
      if (reserveErr) console.error("[deepgram-token] Reserve RPC failed:", reserveErr.message);
      return errorResponse(
        req,
        402,
        "Monthly audio minute limit reached. Please upgrade your plan.",
        "POST, OPTIONS",
      );
    }

    let grantedToken: string | null = null;
    try {
      const dgRes = await fetch("https://api.deepgram.com/v1/auth/grant", {
        method: "POST",
        headers: {
          Authorization: `Token ${deepgramApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ ttl_seconds: grantTtlSeconds }),
        signal: AbortSignal.timeout(10000),
      });

      if (!dgRes.ok) {
        console.error(`[deepgram-token] Deepgram grant HTTP ${dgRes.status}`);
      } else {
        const dgData = await dgRes.json().catch(() => null);
        if (dgData && typeof dgData.access_token === "string" && dgData.access_token.trim()) {
          grantedToken = dgData.access_token.trim();
        }
      }
    } catch (dgErr) {
      console.error("[deepgram-token] Deepgram grant request failed:", dgErr);
    }

    if (!grantedToken) {
      await admin.rpc("refund_audio_minutes_atomic", {
        p_user_id: user.id,
        p_minutes: grantMinutes,
      });
      return errorResponse(
        req,
        502,
        "Could not start audio transcription session. Please retry.",
        "POST, OPTIONS",
      );
    }

    return jsonResponse(
      req,
      {
        access_token: grantedToken,
        ttl_seconds: grantTtlSeconds,
        granted_minutes: grantMinutes,
        remaining_minutes: reserve.remaining,
        subscription_tier: reserve.subscription_tier,
      },
      200,
      "POST, OPTIONS",
    );
  } catch (err) {
    console.error("[deepgram-token] Unexpected error:", err);
    return errorResponse(req, 500, "Unable to issue audio session token.", "POST, OPTIONS");
  }
});
