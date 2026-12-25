'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SUPABASE_DIR = path.join(ROOT, 'website', 'Landing Page', 'supabase');
const FUNCTIONS_DIR = path.join(SUPABASE_DIR, 'functions');
const MIGRATION_FILE = path.join(SUPABASE_DIR, 'migrations', '20261225000000_token_broker_phase_a.sql');
const KEEPALIVE_FILE = path.join(ROOT, '.github', 'workflows', 'supabase-keepalive.yml');

const read = (absPath) => fs.readFileSync(absPath, 'utf8');

test('supabase/config.toml targets csntdpytzqcwceikdfyz with no stale project ref', () => {
  const cfg = read(path.join(SUPABASE_DIR, 'config.toml'));
  assert.match(cfg, /project_id\s*=\s*"csntdpytzqcwceikdfyz"/);
  assert.doesNotMatch(cfg, /vraqmcvkksqipswdwjiy/);
  for (const fn of ['health', 'razorpay-webhook', 'session-exchange']) {
    assert.match(cfg, new RegExp(`\\[functions\\.${fn}\\][\\s\\S]*?verify_jwt\\s*=\\s*false`), `${fn} should set verify_jwt = false`);
  }
  for (const fn of ['deepgram-token', 'ai-stream', 'me']) {
    assert.match(cfg, new RegExp(`\\[functions\\.${fn}\\][\\s\\S]*?verify_jwt\\s*=\\s*true`), `${fn} should set verify_jwt = true`);
  }
});

test('Phase A SQL migration enforces 2A limits, subscription_tier, search_path, REVOKE, UNIQUE, and zero emails', () => {
  const sql = read(MIGRATION_FILE);

  // Column name & canonical 2A limits
  assert.match(sql, /\bsubscription_tier\b/);
  assert.doesNotMatch(sql, /\bup\.tier\b/);
  for (const num of ['50000', '150000', '500000', '1500000', '30.0', '120.0', '300.0', '2000.0']) {
    assert.ok(sql.includes(num), `Missing canonical 2A limit literal: ${num}`);
  }

  // Zero hardcoded personal Gmail addresses
  assert.doesNotMatch(sql, /@gmail\.com/i);

  // Every SECURITY DEFINER function must lock search_path = ''
  const secDefMatches = sql.match(/SECURITY\s+DEFINER/gi) || [];
  const searchPathMatches = sql.match(/SET\s+search_path\s*=\s*''/gi) || [];
  assert.ok(secDefMatches.length >= 5, `Expected >= 5 SECURITY DEFINER functions, got ${secDefMatches.length}`);
  assert.ok(
    searchPathMatches.length >= secDefMatches.length,
    `Every SECURITY DEFINER (${secDefMatches.length}) needs SET search_path = '' (${searchPathMatches.length})`
  );

  // Privilege restrictions on RPCs and user_profiles columns
  assert.match(sql, /REVOKE\s+EXECUTE[\s\S]+?FROM\s+PUBLIC,\s*anon,\s*authenticated/i);
  assert.match(sql, /GRANT\s+UPDATE\s*\(\s*display_name\s*,\s*avatar_url\s*\)\s+ON\s+(?:TABLE\s+)?public\.user_profiles\s+TO\s+authenticated/i);
  assert.match(sql, /DELETE\s+FROM\s+public\.desktop_auth_codes[\s\S]+?RETURNING/i);

  // Replay-proof unique payment_history index
  assert.match(sql, /CREATE\s+UNIQUE\s+INDEX[\s\S]+?payment_history[\s\S]+?razorpay_payment_id/i);
});

test('All 6 Edge Functions and _shared/broker.ts exist and obey security invariants', () => {
  const sharedPath = path.join(FUNCTIONS_DIR, '_shared', 'broker.ts');
  const fnNames = ['health', 'me', 'deepgram-token', 'ai-stream', 'session-exchange', 'razorpay-webhook'];
  assert.ok(fs.existsSync(sharedPath), 'Missing _shared/broker.ts');

  const shared = read(sharedPath);
  assert.match(shared, /email_confirmed_at/, '_shared/broker.ts must enforce 3A email_confirmed_at');
  assert.doesNotMatch(shared, /['"]Access-Control-Allow-Origin['"]\s*[:,\s]+['"]\*['"]/, 'No wildcard CORS in _shared/broker.ts');

  const fnContents = {};
  for (const name of fnNames) {
    const p = path.join(FUNCTIONS_DIR, name, 'index.ts');
    assert.ok(fs.existsSync(p), `Missing Edge Function: ${name}/index.ts`);
    const src = read(p);
    fnContents[name] = src;
    assert.doesNotMatch(src, /[?&]key=/, `${name} must never pass API key in URL query string`);
    assert.doesNotMatch(src, /['"]Access-Control-Allow-Origin['"]\s*[:,\s]+['"]\*['"]/, `${name} must not emit wildcard CORS`);
    assert.doesNotMatch(src, /jsonResponse\([^)]*\b(err|error)\.message\b/i, `${name} must not return raw error.message`);
    assert.doesNotMatch(src, /Response\([^)]*\b(err|error)\.message\b/i, `${name} must not return raw error.message`);
    assert.doesNotMatch(src, /@gmail\.com/i, `${name} must not contain personal emails`);
  }

  // Gemini header auth + atomic reserve/refund
  assert.match(fnContents['ai-stream'], /x-goog-api-key/);
  assert.match(fnContents['ai-stream'], /consume_tokens_atomic/);
  assert.match(fnContents['ai-stream'], /refund_tokens_atomic/);
  assert.match(fnContents['ai-stream'], /requireEmailVerified\s*:\s*true/);

  // Deepgram atomic grant + refund on failure + email verification
  assert.match(fnContents['deepgram-token'], /consume_audio_minutes_atomic/);
  assert.match(fnContents['deepgram-token'], /refund_tokens_atomic|refund_audio_minutes_atomic/);
  assert.match(fnContents['deepgram-token'], /requireEmailVerified\s*:\s*true/);

  // Single-use atomic delete RPC in session-exchange
  assert.match(fnContents['session-exchange'], /exchange_desktop_auth_code/);
  assert.match(fnContents['session-exchange'], /desktop_auth_codes/);

  // Constant-time signature verification in razorpay-webhook
  assert.match(fnContents['razorpay-webhook'], /x-razorpay-signature/i);
  assert.match(fnContents['razorpay-webhook'], /timingSafeEqual|verifyHmac|hmac/i);
  assert.match(fnContents['razorpay-webhook'], /payment_history/);
  assert.match(fnContents['razorpay-webhook'], /upgrade_subscription/);
});

test('supabase-keepalive.yml has read-only permissions, concurrency guard, and valid health URL', () => {
  const yml = read(KEEPALIVE_FILE);
  assert.match(yml, /cron:\s*'0 6 \*\/3 \* \*'/);
  assert.match(yml, /workflow_dispatch:/);
  assert.match(yml, /permissions:\s*\r?\n\s*contents:\s*read/);
  assert.match(yml, /concurrency:\s*\r?\n\s*group:\s*supabase-keepalive/);
  assert.match(yml, /https:\/\/csntdpytzqcwceikdfyz\.supabase\.co\/functions\/v1\/health/);
});
