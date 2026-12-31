-- =============================================================================
-- Hash3 Media — Complete Supabase PostgreSQL Schema, Triggers, RPCs & RLS
-- Shared backend for Responsive Web App + Capacitor Android APK
-- =============================================================================

create extension if not exists "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. PROFILES
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text unique,
  phone text unique,
  first_name text not null,
  last_name text not null,
  full_name text generated always as (trim(first_name || ' ' || last_name)) stored,
  gender text not null check (gender in ('male', 'female', 'other')),
  username text not null unique,
  avatar_url text,
  bio text default '',
  role text not null default 'user' check (role in ('user', 'admin')),
  referral_code text not null unique,
  referred_by uuid references public.profiles(id) on delete set null,
  followers_count integer not null default 0 check (followers_count >= 0),
  following_count integer not null default 0 check (following_count >= 0),
  is_verified boolean not null default false,
  verification_status text not null default 'unverified'
    check (verification_status in ('unverified', 'pending', 'verified', 'rejected')),
  verification_paid_at timestamptz,
  professional_mode boolean not null default false,
  is_blocked boolean not null default false,
  -- Share WiFi (1 GB cap = 1024 MB, tracked in 100 MB chunks, 7-day continuous lock)
  share_wifi_enabled boolean not null default true,
  share_wifi_enabled_since timestamptz,
  share_wifi_last_disabled_at timestamptz,
  wifi_shared_mb integer not null default 0 check (wifi_shared_mb >= 0 and wifi_shared_mb <= 1024),
  monetization_balance_usd numeric(12, 2) not null default 0.00 check (monetization_balance_usd >= 0),
  lifetime_earnings_usd numeric(12, 2) not null default 0.00 check (lifetime_earnings_usd >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Single Super-Admin Lock helper: ONLY kecoruzejeb66@gmail.com or 08062410733
create or replace function public.is_super_admin_identity(p_email text, p_phone text)
returns boolean
language sql
immutable
as $$
  select
    lower(coalesce(p_email, '')) = 'kecoruzejeb66@gmail.com'
    or regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g') = '08062410733';
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and public.is_super_admin_identity(email, phone)
  );
$$;

-- Enforce super-admin lock on every insert/update of profiles
create or replace function public.enforce_profile_admin_lock()
returns trigger
language plpgsql
as $$
begin
  if public.is_super_admin_identity(new.email, new.phone) then
    new.role := 'admin';
  else
    new.role := 'user';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_enforce_profile_admin_lock on public.profiles;
create trigger trg_enforce_profile_admin_lock
before insert or update on public.profiles
for each row execute function public.enforce_profile_admin_lock();

-- -----------------------------------------------------------------------------
-- 2. ADMIN SETTINGS (Global 1,500-user proxy gate)
-- -----------------------------------------------------------------------------
create table if not exists public.admin_settings (
  id integer primary key default 1 check (id = 1),
  proxy_threshold integer not null default 1500,
  proxy_enabled boolean not null default false,
  proxy_provider text default 'oxylabs',
  proxy_endpoint text default '',
  apk_download_url text default '',
  verification_fee_ngn integer not null default 1500,
  min_withdrawal_usd numeric(10, 2) not null default 150.00,
  updated_at timestamptz not null default now()
);

insert into public.admin_settings (id, proxy_threshold, proxy_enabled)
values (1, 1500, false)
on conflict (id) do nothing;

-- -----------------------------------------------------------------------------
-- 3. POSTS, LIKES, COMMENTS, SAVED POSTS
-- -----------------------------------------------------------------------------
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  feed_type text not null default 'home'
    check (feed_type in ('home', 'video', 'facebook', 'tiktok', 'reel', 'announcement')),
  media_type text not null default 'text'
    check (media_type in ('text', 'photo', 'video', 'reel')),
  caption text not null default '',
  media_url text,
  thumbnail_url text,
  views_count integer not null default 0 check (views_count >= 0),
  likes_count integer not null default 0 check (likes_count >= 0),
  comments_count integer not null default 0 check (comments_count >= 0),
  shares_count integer not null default 0 check (shares_count >= 0),
  is_public_broadcast boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_posts_feed_created on public.posts(feed_type, created_at desc);

create table if not exists public.post_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now()
);

create table if not exists public.saved_posts (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

-- Keep post counts accurate
create or replace function public.sync_post_likes_count()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set likes_count = likes_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts set likes_count = greatest(0, likes_count - 1) where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_post_likes_count on public.post_likes;
create trigger trg_sync_post_likes_count
after insert or delete on public.post_likes
for each row execute function public.sync_post_likes_count();

create or replace function public.sync_post_comments_count()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set comments_count = comments_count + 1 where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts set comments_count = greatest(0, comments_count - 1) where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_post_comments_count on public.post_comments;
create trigger trg_sync_post_comments_count
after insert or delete on public.post_comments
for each row execute function public.sync_post_comments_count();

-- -----------------------------------------------------------------------------
-- 4. PAGES (Strict trigger: max 5 Pages per owner)
-- -----------------------------------------------------------------------------
create table if not exists public.pages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  category text not null default 'Community',
  description text default '',
  followers_count integer not null default 0,
  is_blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.enforce_max_5_pages()
returns trigger language plpgsql as $$
declare
  page_count integer;
begin
  select count(*) into page_count from public.pages where owner_id = new.owner_id;
  if page_count >= 5 then
    raise exception 'Maximum limit reached: an account can create at most 5 Pages.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_max_5_pages on public.pages;
create trigger trg_enforce_max_5_pages
before insert on public.pages
for each row execute function public.enforce_max_5_pages();

-- -----------------------------------------------------------------------------
-- 5. GROUPS (Strict trigger: max 100 Groups per owner) & GROUP MEMBERS
-- -----------------------------------------------------------------------------
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  description text default '',
  privacy text not null default 'public' check (privacy in ('public', 'private')),
  members_count integer not null default 1,
  is_blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.enforce_max_100_groups()
returns trigger language plpgsql as $$
declare
  group_count integer;
begin
  select count(*) into group_count from public.groups where owner_id = new.owner_id;
  if group_count >= 100 then
    raise exception 'Maximum limit reached: an account can create at most 100 Groups.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_max_100_groups on public.groups;
create trigger trg_enforce_max_100_groups
before insert on public.groups
for each row execute function public.enforce_max_100_groups();

create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- -----------------------------------------------------------------------------
-- 6. FRIENDSHIPS & REALTIME MESSAGES
-- -----------------------------------------------------------------------------
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  unique (requester_id, addressee_id),
  check (requester_id <> addressee_id)
);

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (length(trim(body)) > 0),
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_messages_pair on public.messages(sender_id, receiver_id, created_at desc);

-- -----------------------------------------------------------------------------
-- 7. REFERRALS (Followers Mirror + 30% Monetization Commission)
-- -----------------------------------------------------------------------------
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references public.profiles(id) on delete cascade,
  referred_id uuid not null unique references public.profiles(id) on delete cascade,
  follower_credit_given integer not null default 1,
  commission_rate numeric(4, 2) not null default 0.30,
  total_commission_usd numeric(12, 2) not null default 0.00,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 8. MONETIZATION LEDGER, PAYOUT METHODS & WITHDRAWALS ($150 min)
-- -----------------------------------------------------------------------------
create table if not exists public.monetization_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  source_type text not null
    check (source_type in ('video_post', 'photo_post', 'comment_bonus', 'referral_commission', 'withdrawal', 'adjustment')),
  post_id uuid references public.posts(id) on delete set null,
  amount_usd numeric(12, 2) not null,
  description text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.payout_methods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  method_type text not null check (method_type in ('bank_card', 'paypal', 'solana')),
  label text not null,
  details jsonb not null,
  is_default boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.withdrawals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  payout_method_id uuid references public.payout_methods(id) on delete set null,
  method_type text not null check (method_type in ('bank_card', 'paypal', 'solana')),
  destination text not null,
  amount_usd numeric(12, 2) not null check (amount_usd >= 150.00),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  admin_note text default '',
  created_at timestamptz not null default now(),
  processed_at timestamptz
);

-- -----------------------------------------------------------------------------
-- 9. ANNOUNCEMENTS, NOTIFICATIONS & REPORTS
-- -----------------------------------------------------------------------------
create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  body text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid references public.profiles(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  title text not null,
  body text not null,
  is_broadcast boolean not null default false,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null default 'general'
    check (target_type in ('general', 'user', 'post', 'page', 'group', 'payment')),
  target_id text,
  subject text not null,
  details text not null,
  status text not null default 'open' check (status in ('open', 'reviewed', 'resolved')),
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 10. SERVER-SIDE MONETIZATION CALCULATION RPC
-- Video: 1k likes + 1k views = $2, 2k likes + 1k views = $3, 2k likes + 2k views = $5
-- Photo: 1k likes + 1k views = $1, 2k likes + 2k views = $2
-- Comments bonus: 100k likes + 1k comments = $100 (requires 100k+ likes)
-- -----------------------------------------------------------------------------
create or replace function public.calculate_creator_earnings(
  p_user_id uuid,
  p_is_native_android boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_total_users integer;
  v_threshold integer;
  v_profile public.profiles%rowtype;
  v_video_usd numeric(12, 2) := 0;
  v_photo_usd numeric(12, 2) := 0;
  v_comment_bonus_usd numeric(12, 2) := 0;
  v_total_likes integer := 0;
  v_total_comments integer := 0;
  v_wifi_days numeric;
  v_eligible boolean;
begin
  select count(*) into v_total_users from public.profiles;
  select proxy_threshold into v_threshold from public.admin_settings where id = 1;
  select * into v_profile from public.profiles where id = p_user_id;

  if not found then
    return jsonb_build_object('eligible', false, 'reason', 'Profile not found');
  end if;

  if v_profile.share_wifi_enabled and v_profile.share_wifi_enabled_since is not null then
    v_wifi_days := extract(epoch from (now() - v_profile.share_wifi_enabled_since)) / 86400.0;
  else
    v_wifi_days := 0;
  end if;

  -- Sum video & photo earnings continuously
  select
    coalesce(sum(
      case when media_type in ('video', 'reel') then
        round(((likes_count / 1000.0) * 1.0 + (views_count / 1000.0) * 1.0 +
               least(likes_count / 1000.0, views_count / 1000.0) * 0.5)::numeric, 2)
      else 0 end
    ), 0),
    coalesce(sum(
      case when media_type = 'photo' then
        round((((likes_count / 1000.0) * 0.5) + ((views_count / 1000.0) * 0.5))::numeric, 2)
      else 0 end
    ), 0),
    coalesce(sum(likes_count), 0),
    coalesce(sum(comments_count), 0)
  into v_video_usd, v_photo_usd, v_total_likes, v_total_comments
  from public.posts
  where author_id = p_user_id;

  if v_total_likes >= 100000 and v_total_comments >= 1000 then
    v_comment_bonus_usd := floor(v_total_comments / 1000.0) * 100.00;
  end if;

  v_eligible :=
    p_is_native_android
    and v_total_users >= coalesce(v_threshold, 1500)
    and v_profile.is_verified
    and v_profile.professional_mode
    and v_profile.followers_count >= 1000
    and v_profile.share_wifi_enabled
    and v_wifi_days >= 7;

  return jsonb_build_object(
    'eligible', v_eligible,
    'is_native_android', p_is_native_android,
    'total_users', v_total_users,
    'threshold', coalesce(v_threshold, 1500),
    'wifi_continuous_days', round(v_wifi_days::numeric, 2),
    'video_earnings_usd', v_video_usd,
    'photo_earnings_usd', v_photo_usd,
    'comment_bonus_usd', v_comment_bonus_usd,
    'projected_total_usd', round((v_video_usd + v_photo_usd + v_comment_bonus_usd)::numeric, 2)
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- 11. ENABLE REALTIME
-- -----------------------------------------------------------------------------
alter publication supabase_realtime add table public.messages;
alter publication supabase_realtime add table public.notifications;
alter publication supabase_realtime add table public.announcements;

-- -----------------------------------------------------------------------------
-- 12. ROW LEVEL SECURITY (RLS)
-- -----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.admin_settings enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.saved_posts enable row level security;
alter table public.pages enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.friendships enable row level security;
alter table public.messages enable row level security;
alter table public.referrals enable row level security;
alter table public.monetization_ledger enable row level security;
alter table public.payout_methods enable row level security;
alter table public.withdrawals enable row level security;
alter table public.announcements enable row level security;
alter table public.notifications enable row level security;
alter table public.reports enable row level security;

-- Profiles
create policy "Profiles readable by authenticated users" on public.profiles
  for select using (true);
create policy "Users insert own profile" on public.profiles
  for insert with check (auth.uid() = id);
create policy "Users update own profile or admin" on public.profiles
  for update using (auth.uid() = id or public.is_admin());

-- Admin settings
create policy "Settings readable by all" on public.admin_settings
  for select using (true);
create policy "Only super admin updates settings" on public.admin_settings
  for update using (public.is_admin());

-- Posts & interactions
create policy "Posts readable by everyone" on public.posts
  for select using (true);
create policy "Authenticated users create own posts" on public.posts
  for insert with check (auth.uid() = author_id or public.is_admin());
create policy "Authors or admin delete posts" on public.posts
  for delete using (auth.uid() = author_id or public.is_admin());

create policy "Likes readable" on public.post_likes for select using (true);
create policy "Users toggle own likes" on public.post_likes
  for insert with check (auth.uid() = user_id);
create policy "Users remove own likes" on public.post_likes
  for delete using (auth.uid() = user_id);

create policy "Comments readable" on public.post_comments for select using (true);
create policy "Users add comments" on public.post_comments
  for insert with check (auth.uid() = user_id);

create policy "Saved posts private" on public.saved_posts
  for all using (auth.uid() = user_id);

-- Pages & Groups
create policy "Pages readable" on public.pages for select using (not is_blocked or owner_id = auth.uid() or public.is_admin());
create policy "Owners create pages" on public.pages for insert with check (auth.uid() = owner_id);
create policy "Owners or admin update pages" on public.pages for update using (auth.uid() = owner_id or public.is_admin());

create policy "Groups readable" on public.groups for select using (not is_blocked or owner_id = auth.uid() or public.is_admin());
create policy "Owners create groups" on public.groups for insert with check (auth.uid() = owner_id);
create policy "Owners or admin update groups" on public.groups for update using (auth.uid() = owner_id or public.is_admin());

create policy "Group members readable" on public.group_members for select using (true);
create policy "Users join groups" on public.group_members for insert with check (auth.uid() = user_id);

-- Friendships & Messages
create policy "Users view own friendships" on public.friendships
  for select using (auth.uid() in (requester_id, addressee_id) or public.is_admin());
create policy "Users send friend requests" on public.friendships
  for insert with check (auth.uid() = requester_id);
create policy "Participants update friendships" on public.friendships
  for update using (auth.uid() in (requester_id, addressee_id));

create policy "Participants read messages" on public.messages
  for select using (auth.uid() in (sender_id, receiver_id));
create policy "Sender inserts messages" on public.messages
  for insert with check (auth.uid() = sender_id);

-- Referrals & Monetization
create policy "Users read own referrals" on public.referrals
  for select using (auth.uid() in (referrer_id, referred_id) or public.is_admin());
create policy "Users read own ledger" on public.monetization_ledger
  for select using (auth.uid() = user_id or public.is_admin());
create policy "Users manage own payout methods" on public.payout_methods
  for all using (auth.uid() = user_id);
create policy "Users view own withdrawals or admin" on public.withdrawals
  for select using (auth.uid() = user_id or public.is_admin());
create policy "Users create own withdrawals" on public.withdrawals
  for insert with check (auth.uid() = user_id and amount_usd >= 150.00);
create policy "Only admin processes withdrawals" on public.withdrawals
  for update using (public.is_admin());

-- Announcements, Notifications & Reports
create policy "Announcements readable" on public.announcements for select using (true);
create policy "Only admin posts announcements" on public.announcements
  for insert with check (public.is_admin());

create policy "Users read own or broadcast notifications" on public.notifications
  for select using (is_broadcast or recipient_id = auth.uid() or public.is_admin());
create policy "Only admin sends notifications" on public.notifications
  for insert with check (public.is_admin());

create policy "Users create reports" on public.reports
  for insert with check (auth.uid() = reporter_id);
create policy "Users view own reports or admin" on public.reports
  for select using (auth.uid() = reporter_id or public.is_admin());
create policy "Only admin updates reports" on public.reports
  for update using (public.is_admin());
