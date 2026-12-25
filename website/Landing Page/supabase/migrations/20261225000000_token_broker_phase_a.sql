-- =============================================================================
-- Coco AI — Token Broker Phase A Migration (Idempotent)
-- Canonical Project Ref: csntdpytzqcwceikdfyz
-- Canonical Tier Limits (2A):
--   free      :   50000 tokens /   30.0 audio minutes
--   standard  :  150000 tokens /  120.0 audio minutes
--   pro       :  500000 tokens /  300.0 audio minutes
--   developer : 1500000 tokens / 2000.0 audio minutes
-- =============================================================================

-- 1. Server-only developer whitelist (zero hardcoded personal emails in SQL)
create table if not exists public.developer_whitelist (
  email text primary key,
  created_at timestamptz not null default now()
);

alter table public.developer_whitelist enable row level security;
revoke all on table public.developer_whitelist from public, anon, authenticated;
grant all on table public.developer_whitelist to service_role;

-- 2. Single-use PKCE/code exchange vault for desktop app sign-in (60s TTL)
create table if not exists public.desktop_auth_codes (
  code_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  access_token text not null,
  refresh_token text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_desktop_auth_codes_expires_at
  on public.desktop_auth_codes (expires_at);

alter table public.desktop_auth_codes enable row level security;
revoke all on table public.desktop_auth_codes from public, anon, authenticated;
grant all on table public.desktop_auth_codes to service_role;

-- 3. updated_at trigger on public.user_profiles
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.set_updated_at() from public, anon, authenticated;
grant execute on function public.set_updated_at() to service_role;

drop trigger if exists user_profiles_set_updated_at on public.user_profiles;
create trigger user_profiles_set_updated_at
  before update on public.user_profiles
  for each row execute procedure public.set_updated_at();

-- 4. Lock down public.user_profiles column grants & RLS
alter table public.user_profiles enable row level security;

revoke all on table public.user_profiles from anon;
revoke insert, update, delete on table public.user_profiles from authenticated;
grant select on table public.user_profiles to authenticated;
grant update (display_name, avatar_url) on table public.user_profiles to authenticated;

drop policy if exists "Users can view own profile" on public.user_profiles;
create policy "Users can view own profile"
  on public.user_profiles for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists "Users can update own profile" on public.user_profiles;
create policy "Users can update own profile"
  on public.user_profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- 5. Rewrite handle_new_user() reading public.developer_whitelist with 2A limits
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  is_dev boolean := false;
  user_tier text := 'free';
  user_tokens bigint := 50000;
  user_audio double precision := 30.0;
begin
  select exists (
    select 1
    from public.developer_whitelist w
    where lower(w.email) = lower(coalesce(new.email, ''))
  ) into is_dev;

  if is_dev then
    user_tier := 'developer';
    user_tokens := 1500000;
    user_audio := 2000.0;
  end if;

  insert into public.user_profiles (
    id,
    email,
    display_name,
    avatar_url,
    subscription_tier,
    tokens_remaining,
    tokens_limit,
    audio_minutes_remaining,
    audio_minutes_limit
  ) values (
    new.id,
    coalesce(new.email, ''),
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name',
      split_part(coalesce(new.email, ''), '@', 1)
    ),
    coalesce(new.raw_user_meta_data ->> 'avatar_url', ''),
    user_tier,
    user_tokens,
    user_tokens,
    user_audio,
    user_audio
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
grant execute on function public.handle_new_user() to service_role;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- 6. Rewrite upgrade_subscription() with search_path lock, 2A limits & service_role only
create or replace function public.upgrade_subscription(
  p_user_id uuid,
  p_plan text,
  p_razorpay_subscription_id text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_tokens bigint;
  new_audio double precision;
begin
  if p_plan = 'standard' then
    new_tokens := 150000;
    new_audio := 120.0;
  elsif p_plan = 'pro' then
    new_tokens := 500000;
    new_audio := 300.0;
  else
    raise exception 'Invalid plan: %', p_plan;
  end if;

  update public.user_profiles as up set
    subscription_tier = p_plan,
    subscription_started_at = now(),
    subscription_expires_at = now() + interval '30 days',
    tokens_remaining = new_tokens,
    tokens_limit = new_tokens,
    audio_minutes_remaining = new_audio,
    audio_minutes_limit = new_audio,
    quota_reset_at = now() + interval '30 days',
    razorpay_subscription_id = coalesce(p_razorpay_subscription_id, up.razorpay_subscription_id),
    updated_at = now()
  where up.id = p_user_id;
end;
$$;

revoke execute on function public.upgrade_subscription(uuid, text, text) from public, anon, authenticated;
grant execute on function public.upgrade_subscription(uuid, text, text) to service_role;

-- 7. Atomic token reserve / refund RPCs (service_role only)
create or replace function public.consume_tokens_atomic(
  p_user_id uuid,
  p_requested bigint
)
returns table (
  allowed boolean,
  remaining bigint,
  subscription_tier text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining bigint;
  v_tier text;
begin
  if p_requested is null or p_requested <= 0 then
    select up.tokens_remaining, up.subscription_tier
      into v_remaining, v_tier
      from public.user_profiles up
      where up.id = p_user_id;
    return query select false, coalesce(v_remaining, 0::bigint), coalesce(v_tier, 'free');
    return;
  end if;

  -- Lazy monthly quota rollover when reset window has passed
  update public.user_profiles as up
  set
    tokens_remaining = up.tokens_limit,
    audio_minutes_remaining = up.audio_minutes_limit,
    quota_reset_at = now() + interval '30 days',
    updated_at = now()
  where up.id = p_user_id
    and up.quota_reset_at is not null
    and up.quota_reset_at <= now();

  update public.user_profiles as up
  set
    tokens_remaining = up.tokens_remaining - p_requested,
    updated_at = now()
  where up.id = p_user_id
    and up.tokens_remaining >= p_requested
  returning up.tokens_remaining, up.subscription_tier
  into v_remaining, v_tier;

  if found then
    return query select true, v_remaining, v_tier;
    return;
  end if;

  select up.tokens_remaining, up.subscription_tier
    into v_remaining, v_tier
    from public.user_profiles up
    where up.id = p_user_id;

  return query select false, coalesce(v_remaining, 0::bigint), coalesce(v_tier, 'free');
end;
$$;

revoke execute on function public.consume_tokens_atomic(uuid, bigint) from public, anon, authenticated;
grant execute on function public.consume_tokens_atomic(uuid, bigint) to service_role;

create or replace function public.refund_tokens_atomic(
  p_user_id uuid,
  p_refund bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining bigint;
begin
  if p_refund is null or p_refund <= 0 then
    select up.tokens_remaining into v_remaining
    from public.user_profiles up
    where up.id = p_user_id;
    return coalesce(v_remaining, 0::bigint);
  end if;

  update public.user_profiles as up
  set
    tokens_remaining = least(up.tokens_limit, up.tokens_remaining + p_refund),
    updated_at = now()
  where up.id = p_user_id
  returning up.tokens_remaining into v_remaining;

  return coalesce(v_remaining, 0::bigint);
end;
$$;

revoke execute on function public.refund_tokens_atomic(uuid, bigint) from public, anon, authenticated;
grant execute on function public.refund_tokens_atomic(uuid, bigint) to service_role;

-- 8. Atomic audio-minute reserve / refund RPCs (service_role only)
create or replace function public.consume_audio_minutes_atomic(
  p_user_id uuid,
  p_minutes double precision
)
returns table (
  allowed boolean,
  remaining double precision,
  subscription_tier text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining double precision;
  v_tier text;
begin
  if p_minutes is null or p_minutes <= 0 then
    select up.audio_minutes_remaining, up.subscription_tier
      into v_remaining, v_tier
      from public.user_profiles up
      where up.id = p_user_id;
    return query select false, coalesce(v_remaining, 0.0::double precision), coalesce(v_tier, 'free');
    return;
  end if;

  -- Lazy monthly quota rollover when reset window has passed
  update public.user_profiles as up
  set
    tokens_remaining = up.tokens_limit,
    audio_minutes_remaining = up.audio_minutes_limit,
    quota_reset_at = now() + interval '30 days',
    updated_at = now()
  where up.id = p_user_id
    and up.quota_reset_at is not null
    and up.quota_reset_at <= now();

  update public.user_profiles as up
  set
    audio_minutes_remaining = greatest(0.0::double precision, up.audio_minutes_remaining - p_minutes),
    updated_at = now()
  where up.id = p_user_id
    and up.audio_minutes_remaining >= p_minutes
  returning up.audio_minutes_remaining, up.subscription_tier
  into v_remaining, v_tier;

  if found then
    return query select true, v_remaining, v_tier;
    return;
  end if;

  select up.audio_minutes_remaining, up.subscription_tier
    into v_remaining, v_tier
    from public.user_profiles up
    where up.id = p_user_id;

  return query select false, coalesce(v_remaining, 0.0::double precision), coalesce(v_tier, 'free');
end;
$$;

revoke execute on function public.consume_audio_minutes_atomic(uuid, double precision) from public, anon, authenticated;
grant execute on function public.consume_audio_minutes_atomic(uuid, double precision) to service_role;

create or replace function public.refund_audio_minutes_atomic(
  p_user_id uuid,
  p_minutes double precision
)
returns double precision
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_remaining double precision;
begin
  if p_minutes is null or p_minutes <= 0 then
    select up.audio_minutes_remaining into v_remaining
    from public.user_profiles up
    where up.id = p_user_id;
    return coalesce(v_remaining, 0.0::double precision);
  end if;

  update public.user_profiles as up
  set
    audio_minutes_remaining = least(up.audio_minutes_limit, up.audio_minutes_remaining + p_minutes),
    updated_at = now()
  where up.id = p_user_id
  returning up.audio_minutes_remaining into v_remaining;

  return coalesce(v_remaining, 0.0::double precision);
end;
$$;

revoke execute on function public.refund_audio_minutes_atomic(uuid, double precision) from public, anon, authenticated;
grant execute on function public.refund_audio_minutes_atomic(uuid, double precision) to service_role;

-- 9. Single-use atomic desktop auth code consumption (service_role only)
create or replace function public.exchange_desktop_auth_code(
  p_code_hash text
)
returns table (
  user_id uuid,
  access_token text,
  refresh_token text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  delete from public.desktop_auth_codes dac
  where dac.code_hash = p_code_hash
    and dac.expires_at > now()
  returning dac.user_id, dac.access_token, dac.refresh_token;
end;
$$;

revoke execute on function public.exchange_desktop_auth_code(text) from public, anon, authenticated;
grant execute on function public.exchange_desktop_auth_code(text) to service_role;

-- 10. Idempotent unique constraint on Razorpay payment IDs (prevents webhook replay)
create unique index if not exists idx_payment_history_razorpay_payment_id_unique
  on public.payment_history (razorpay_payment_id)
  where razorpay_payment_id is not null;

-- 11. Contributor applications (only if table exists in this project):
--     https?:// URL guard (NOT VALID preserves legacy rows) + authenticated INSERT
do $$
begin
  if to_regclass('public.contributor_applications') is not null then
    if not exists (
      select 1
      from pg_constraint
      where conname = 'contributor_applications_resume_url_http_check'
    ) then
      alter table public.contributor_applications
        add constraint contributor_applications_resume_url_http_check
        check (resume_url ~* '^https?://') not valid;
    end if;

    grant insert on table public.contributor_applications to authenticated;

    drop policy if exists "Authenticated users can submit a valid contributor application"
      on public.contributor_applications;

    create policy "Authenticated users can submit a valid contributor application"
      on public.contributor_applications
      for insert
      to authenticated
      with check (
        char_length(full_name) between 1 and 100
        and char_length(email) between 3 and 255
        and char_length(github_username) between 1 and 39
        and char_length(resume_url) between 10 and 500
        and resume_url ~* '^https?://'
        and char_length(motivation) between 10 and 1000
      );
  end if;
end $$;
