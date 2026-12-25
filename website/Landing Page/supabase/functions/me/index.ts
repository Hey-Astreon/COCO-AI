import {
  buildCorsHeaders,
  errorResponse,
  getVerifiedUser,
  jsonResponse,
} from "../_shared/broker.ts";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: buildCorsHeaders(req, "GET, OPTIONS") });
  }
  if (req.method !== "GET") {
    return errorResponse(req, 405, "Method not allowed.", "GET, OPTIONS");
  }

  try {
    const auth = await getVerifiedUser(req, { requireEmailVerified: false });
    if (auth.response || !auth.caller) return auth.response!;

    const { user, admin } = auth.caller;
    const { data, error } = await admin
      .from("user_profiles")
      .select(
        "id, email, display_name, avatar_url, subscription_tier, tokens_remaining, tokens_limit, audio_minutes_remaining, audio_minutes_limit, quota_reset_at, subscription_expires_at",
      )
      .eq("id", user.id)
      .single();

    if (error || !data) {
      console.error("[me] Profile lookup failed:", error?.message);
      return errorResponse(req, 404, "Profile not found.", "GET, OPTIONS");
    }

    return jsonResponse(
      req,
      {
        user: {
          id: user.id,
          email: user.email,
          email_verified: Boolean(user.email_confirmed_at),
        },
        profile: data,
      },
      200,
      "GET, OPTIONS",
    );
  } catch (err) {
    console.error("[me] Unexpected error:", err);
    return errorResponse(req, 500, "Unable to load account profile.", "GET, OPTIONS");
  }
});
