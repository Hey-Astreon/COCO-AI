import { createClient, type SupabaseClient, type User } from "npm:@supabase/supabase-js@2";

export const TIER_LIMITS = {
  free: { tokens: 50000, audioMinutes: 30.0 },
  standard: { tokens: 150000, audioMinutes: 120.0 },
  pro: { tokens: 500000, audioMinutes: 300.0 },
  developer: { tokens: 1500000, audioMinutes: 2000.0 },
} as const;

export const VERIFY_EMAIL_ERROR = "Please verify your email before using Coco AI.";

const EXACT_ALLOWED_ORIGINS = new Set([
  "https://coco-ai-cyan.vercel.app",
]);

function isAllowedOrigin(origin: string | null): origin is string {
  if (!origin) return false;
  return (
    EXACT_ALLOWED_ORIGINS.has(origin) ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)
  );
}

export function buildCorsHeaders(
  req: Request,
  methods = "GET, POST, OPTIONS",
): Record<string, string> {
  const origin = req.headers.get("origin");
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": methods,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, x-client-info, apikey",
    "Cache-Control": "no-store",
    Vary: "Origin",
  };
  if (isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function jsonResponse(
  req: Request,
  body: Record<string, unknown>,
  status = 200,
  methods = "GET, POST, OPTIONS",
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...buildCorsHeaders(req, methods),
      "Content-Type": "application/json",
    },
  });
}

export function errorResponse(
  req: Request,
  status: number,
  message: string,
  methods = "GET, POST, OPTIONS",
): Response {
  return jsonResponse(req, { error: message }, status, methods);
}

export function createAdminClient(): SupabaseClient {
  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
  }
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export interface VerifiedCaller {
  user: User;
  token: string;
  admin: SupabaseClient;
}

export async function getVerifiedUser(
  req: Request,
  opts: { requireEmailVerified: boolean },
): Promise<{ caller?: VerifiedCaller; response?: Response }> {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return { response: errorResponse(req, 401, "Missing or invalid authorization token.") };
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.split(".").length !== 3) {
    return { response: errorResponse(req, 401, "Missing or invalid authorization token.") };
  }

  const admin = createAdminClient();
  const { data, error } = await admin.auth.getUser(token);
  if (error || !data?.user) {
    return { response: errorResponse(req, 401, "Session expired or invalid.") };
  }

  if (opts.requireEmailVerified && !data.user.email_confirmed_at) {
    return { response: errorResponse(req, 403, VERIFY_EMAIL_ERROR) };
  }

  return { caller: { user: data.user, token, admin } };
}

export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const keyBytes = new TextEncoder().encode(secret);
  const msgBytes = new TextEncoder().encode(message);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, msgBytes);
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const cleanA = a.trim().toLowerCase();
  const cleanB = b.trim().toLowerCase();
  if (cleanA.length !== cleanB.length || cleanA.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < cleanA.length; i++) {
    diff |= cleanA.charCodeAt(i) ^ cleanB.charCodeAt(i);
  }
  return diff === 0;
}

export function randomBase64Url(byteCount = 32): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
