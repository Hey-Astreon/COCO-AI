import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import type { User, Session } from "@supabase/supabase-js";

const SUPABASE_FUNCTIONS_BASE = (
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_SUPABASE_URL) ||
  "https://csntdpytzqcwceikdfyz.supabase.co"
).replace(/\/+$/, "");

export async function issueDesktopAuthCode(
  session: Session | null,
): Promise<{ code?: string; expiresIn?: number; error?: string }> {
  if (!session?.access_token || !session?.refresh_token) {
    return { error: "Please sign in again to connect CocoAI Desktop." };
  }

  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    };
    const pubKey =
      typeof import.meta !== "undefined"
        ? import.meta.env?.VITE_SUPABASE_PUBLISHABLE_KEY ||
          import.meta.env?.VITE_SUPABASE_ANON_KEY
        : undefined;
    if (pubKey) headers.apikey = pubKey;

    const res = await fetch(`${SUPABASE_FUNCTIONS_BASE}/functions/v1/session-exchange`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        action: "issue",
        refresh_token: session.refresh_token,
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      code?: unknown;
      expires_in?: unknown;
      error?: unknown;
    } | null;

    if (!res.ok || typeof data?.code !== "string" || data.code.length < 32) {
      const msg =
        typeof data?.error === "string" && data.error.trim()
          ? data.error.trim()
          : "Could not issue a desktop sign-in code. Please try again.";
      console.warn("[Auth] session-exchange issue failed:", res.status);
      return { error: msg };
    }

    return {
      code: data.code,
      expiresIn: typeof data.expires_in === "number" ? data.expires_in : 60,
    };
  } catch (err) {
    console.warn("[Auth] session-exchange request failed:", err);
    return { error: "Network error while connecting CocoAI Desktop. Please try again." };
  }
}

export async function launchDesktopAuthSync(
  session: Session | null,
): Promise<{ ok: boolean; error?: string }> {
  const issued = await issueDesktopAuthCode(session);
  if (!issued.code) {
    return { ok: false, error: issued.error };
  }
  if (typeof navigator !== "undefined" && navigator.clipboard) {
    await navigator.clipboard.writeText(issued.code).catch(() => {});
  }
  if (typeof window !== "undefined") {
    window.location.href = `cocoai://auth?code=${encodeURIComponent(issued.code)}`;
  }
  return { ok: true };
}

interface UserProfile {
  id: string;
  email: string;
  display_name: string | null;
  avatar_url: string | null;
  subscription_tier: "free" | "standard" | "pro" | "developer";
  tokens_remaining: number;
  tokens_limit: number;
  audio_minutes_remaining: number;
  audio_minutes_limit: number;
  quota_reset_at: string | null;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: UserProfile | null;
  loading: boolean;
  signUp: (email: string, password: string, fullName?: string) => Promise<{ error: Error | null }>;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signInWithGoogle: () => Promise<{ error: Error | null }>;
  signInWithGithub: () => Promise<{ error: Error | null }>;
  resetPassword: (email: string) => Promise<{ error: Error | null }>;
  updatePassword: (password: string) => Promise<{ error: Error | null }>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);

  // Fetch user profile from our custom table
  async function fetchProfile(userId: string) {
    try {
      const { data, error } = await supabase
        .from("user_profiles")
        .select("*")
        .eq("id", userId)
        .single();

      if (error) {
        console.warn("[Auth] Profile fetch error:", error.message);
        return null;
      }

      return data as UserProfile;
    } catch (err) {
      console.warn("[Auth] Profile fetch failed:", err);
      return null;
    }
  }

  async function refreshProfile() {
    if (user) {
      const p = await fetchProfile(user.id);
      setProfile(p);
    }
  }

  useEffect(() => {
    let mounted = true;
    // Track whether a session already existed when the page first loaded.
    // If it did, any subsequent SIGNED_IN event is just a token refresh — NOT a new login.
    let hadSessionOnInit = false;

    async function initAuth() {
      try {
        const { data } = await supabase.auth.getSession();
        if (!mounted) return;
        // Remember if we already have a session at startup
        hadSessionOnInit = !!data.session;
        setSession(data.session);
        setUser(data.session?.user ?? null);
        if (data.session?.user) {
          const p = await fetchProfile(data.session.user.id);
          if (mounted) setProfile(p);
        }
      } catch (err) {
        console.warn("[Auth] Initial session fetch error:", err);
      } finally {
        if (mounted) setLoading(false);
      }
    }

    initAuth();

    // Listen for auth changes
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(async (_event, s) => {
      if (!mounted) return;
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) {
        const p = await fetchProfile(s.user.id);
        if (mounted) setProfile(p);

        // Auto-sync with CocoAI Desktop App — ONLY on a genuine new sign-in.
        // Uses short-lived single-use ?code= issued by session-exchange (never raw JSON).
        const isGenuineNewSignIn = _event === "SIGNED_IN" && !hadSessionOnInit;
        if (isGenuineNewSignIn && typeof window !== "undefined") {
          hadSessionOnInit = true;
          try {
            const syncRes = await launchDesktopAuthSync(s);
            if (!syncRes.ok && syncRes.error) {
              toast.error(syncRes.error);
            }
          } catch (e) {
            console.warn("[Auth] Auto-sync desktop error:", e);
            toast.error("Could not sync sign-in to CocoAI Desktop. Use the menu to retry.");
          }
        }
      } else {
        setProfile(null);
        // Reset so the next sign-in will be treated as genuine
        hadSessionOnInit = false;
      }
    });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  async function signUp(email: string, password: string, fullName?: string) {
    const { error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName || email.split("@")[0] },
      },
    });
    return { error: error as Error | null };
  }

  async function signIn(email: string, password: string) {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error as Error | null };
  }

  async function signInWithGoogle() {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/`,
      },
    });
    return { error: error as Error | null };
  }

  async function signInWithGithub() {
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: {
        redirectTo: `${window.location.origin}/`,
      },
    });
    return { error: error as Error | null };
  }

  async function resetPassword(email: string) {
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
    });
    return { error: error as Error | null };
  }

  async function updatePassword(password: string) {
    const { error } = await supabase.auth.updateUser({ password });
    return { error: error as Error | null };
  }

  async function signOut() {
    await supabase.auth.signOut();
    setUser(null);
    setSession(null);
    setProfile(null);
  }

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        profile,
        loading,
        signUp,
        signIn,
        signInWithGoogle,
        signInWithGithub,
        resetPassword,
        updatePassword,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
}
