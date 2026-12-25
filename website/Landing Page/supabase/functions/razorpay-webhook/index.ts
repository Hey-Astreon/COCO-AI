import {
  createAdminClient,
  errorResponse,
  hmacSha256Hex,
  jsonResponse,
  timingSafeEqualHex,
} from "../_shared/broker.ts";

// Canonical server-side INR paise -> plan map (never trust client plan strings)
const AMOUNT_TO_PLAN: Record<number, "standard" | "pro"> = {
  29900: "standard",
  238800: "standard",
  49900: "pro",
  398800: "pro",
};

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return errorResponse(req, 405, "Method not allowed.", "POST");
  }

  try {
    const webhookSecret = Deno.env.get("RAZORPAY_WEBHOOK_SECRET")?.trim();
    if (!webhookSecret) {
      console.error("[razorpay-webhook] RAZORPAY_WEBHOOK_SECRET missing.");
      return errorResponse(req, 503, "Webhook endpoint is not configured.", "POST");
    }

    const signature = req.headers.get("x-razorpay-signature")?.trim() || "";
    const rawBody = await req.text();
    if (!signature || !rawBody) {
      return errorResponse(req, 401, "Invalid webhook signature.", "POST");
    }

    const expectedSig = await hmacSha256Hex(webhookSecret, rawBody);
    if (!timingSafeEqualHex(signature, expectedSig)) {
      return errorResponse(req, 401, "Invalid webhook signature.", "POST");
    }

    let eventPayload: {
      event?: string;
      payload?: {
        payment?: {
          entity?: {
            id?: string;
            order_id?: string | null;
            amount?: number;
            currency?: string;
            status?: string;
            notes?: Record<string, unknown>;
          };
        };
        subscription?: {
          entity?: {
            id?: string;
            notes?: Record<string, unknown>;
          };
        };
      };
    };
    try {
      eventPayload = JSON.parse(rawBody);
    } catch {
      return errorResponse(req, 400, "Invalid JSON payload.", "POST");
    }

    const eventType = eventPayload.event || "";
    if (eventType !== "payment.captured" && eventType !== "subscription.charged") {
      return jsonResponse(req, { ok: true, ignored: true }, 200, "POST");
    }

    const payment = eventPayload.payload?.payment?.entity;
    const subscription = eventPayload.payload?.subscription?.entity;
    if (!payment?.id || typeof payment.amount !== "number" || payment.currency !== "INR") {
      return errorResponse(req, 400, "Unsupported payment payload.", "POST");
    }

    const plan = AMOUNT_TO_PLAN[payment.amount];
    if (!plan) {
      console.error(`[razorpay-webhook] Unmapped INR amount: ${payment.amount}`);
      return errorResponse(req, 400, "Unrecognized payment amount.", "POST");
    }

    const userId = String(payment.notes?.user_id ?? subscription?.notes?.user_id ?? "").trim();
    if (!UUID_REGEX.test(userId)) {
      return errorResponse(req, 400, "Missing valid user identifier.", "POST");
    }

    const admin = createAdminClient();
    let alreadyInserted = false;
    const { error: insertErr } = await admin.from("payment_history").insert({
      user_id: userId,
      razorpay_payment_id: payment.id,
      razorpay_order_id: payment.order_id ?? null,
      razorpay_signature: signature,
      amount_paise: payment.amount,
      currency: "INR",
      plan,
      status: "created",
    });

    if (insertErr) {
      if (insertErr.code !== "23505") {
        console.error("[razorpay-webhook] Payment insert failed:", insertErr.message);
        return errorResponse(req, 500, "Could not record payment.", "POST");
      }
      alreadyInserted = true;
      const { data: existing } = await admin
        .from("payment_history")
        .select("status")
        .eq("razorpay_payment_id", payment.id)
        .single();
      if (existing?.status === "captured") {
        return jsonResponse(req, { ok: true, duplicate: true }, 200, "POST");
      }
    }

    const { error: upgradeErr } = await admin.rpc("upgrade_subscription", {
      p_user_id: userId,
      p_plan: plan,
      p_razorpay_subscription_id: subscription?.id ?? null,
    });

    if (upgradeErr) {
      console.error("[razorpay-webhook] Upgrade RPC failed:", upgradeErr.message);
      return errorResponse(req, 500, "Could not apply subscription upgrade.", "POST");
    }

    await admin
      .from("payment_history")
      .update({ status: "captured" })
      .eq("razorpay_payment_id", payment.id);

    return jsonResponse(req, { ok: true, plan, retried: alreadyInserted }, 200, "POST");
  } catch (err) {
    console.error("[razorpay-webhook] Unexpected error:", err);
    return errorResponse(req, 500, "Webhook processing failed.", "POST");
  }
});
