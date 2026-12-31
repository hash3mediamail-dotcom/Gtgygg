-- =============================================================================
-- Hash3 Media v2 Migration — OTP Logs, Device Limits, VPN Tracking, Channels,
-- Group Wizard Fields, Ads Manager, Deferred Config & Dynamic Web Site Config
-- =============================================================================

-- Extend profiles with monetization mode, VPN tracking, and 24h restriction
alter table public.profiles
  add column if not exists email_verified boolean not null default false,
  add column if not exists monetization_mode text check (monetization_mode in ('ads', 'engagement')),
  add column if not exists vpn_minutes_used integer not null default 0 check (vpn_minutes_used >= 0),
  add column if not exists restricted_until timestamptz,
  add column if not exists last_device_hash text;

-- Extend groups with 3-step wizard fields
alter table public.groups
  add column if not exists icon_url text default '',
  add column if not exists bio text default '';

-- Extend admin_settings with deferred payment keys flag & Bright Data/Oxylabs support
alter table public.admin_settings
  add column if not exists paystack_configured boolean not null default false,
  add column if not exists flutterwave_configured boolean not null default false;

-- Daily OTP email log (strict 295/day cap via Brevo, automatic noreply fallback)
create table if not exists public.otp_email_logs (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  code_hash text not null,
  provider text not null check (provider in ('brevo', 'fallback_noreply')),
  expires_at timestamptz not null,
  used_at timestamptz,
  sent_date date not null default current_date,
  created_at timestamptz not null default now()
);
create index if not exists idx_otp_email_logs_date on public.otp_email_logs(sent_date, provider);

-- Device account registrations (strict max 5 accounts per device hash)
create table if not exists public.device_accounts (
  id uuid primary key default gen_random_uuid(),
  device_hash text not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (device_hash, user_id)
);
create index if not exists idx_device_accounts_hash on public.device_accounts(device_hash);

-- VPN detection & cumulative usage log (3 hours = 180 min => 24h restriction)
create table if not exists public.vpn_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  ip_hash text not null,
  minutes_added integer not null default 0,
  detected_at timestamptz not null default now()
);

-- Channels (3-step wizard, up to 3 total admins, $10/mo per 1,000 active followers)
create table if not exists public.channels (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null,
  categories text[] not null default '{}',
  followers_count integer not null default 1 check (followers_count >= 0),
  monthly_revenue_usd numeric(12, 2) generated always as (round(((followers_count / 1000.0) * 10.0)::numeric, 2)) stored,
  is_blocked boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.channel_admins (
  channel_id uuid not null references public.channels(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (channel_id, user_id)
);

-- Enforce max 3 admins per channel (creator + 2 extra)
create or replace function public.enforce_max_3_channel_admins()
returns trigger language plpgsql as $$
declare
  admin_count integer;
begin
  select count(*) into admin_count from public.channel_admins where channel_id = new.channel_id;
  if admin_count >= 3 then
    raise exception 'A channel can have at most 3 total admins.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_enforce_max_3_channel_admins on public.channel_admins;
create trigger trg_enforce_max_3_channel_admins
before insert on public.channel_admins
for each row execute function public.enforce_max_3_channel_admins();

create table if not exists public.channel_posts (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.channels(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  media_url text,
  created_at timestamptz not null default now()
);

-- Ads Manager (for users who selected "Earn by Ads")
create table if not exists public.video_ads (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  title text not null,
  sponsor_name text not null,
  click_url text,
  cpm_usd numeric(10, 2) not null default 2.00,
  impressions integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Dynamic Web App Site Config (for Admin In-App AI Web Editor — Web Only)
create table if not exists public.site_config (
  id integer primary key default 1 check (id = 1),
  primary_color text not null default '#1877F2',
  canvas_color text not null default '#F0F2F5',
  hero_kicker text not null default 'Connect · Share · Discover',
  hero_title text not null default 'Hash3 Media helps you connect and share with the people in your life.',
  hero_subtitle text not null default 'Share photos, videos, and status updates, watch short Reels, browse Facebook and TikTok posts in one place, chat with friends in real time, and join Pages, Groups, and Channels.',
  banner_text text not null default '',
  banner_enabled boolean not null default false,
  show_stories_bar boolean not null default true,
  show_guest_feeds boolean not null default true,
  section_order text[] not null default array['hero', 'guest_feeds', 'features', 'highlights'],
  updated_at timestamptz not null default now()
);

insert into public.site_config (id) values (1) on conflict (id) do nothing;

-- Enable RLS on new tables
alter table public.otp_email_logs enable row level security;
alter table public.device_accounts enable row level security;
alter table public.vpn_events enable row level security;
alter table public.channels enable row level security;
alter table public.channel_admins enable row level security;
alter table public.channel_posts enable row level security;
alter table public.video_ads enable row level security;
alter table public.site_config enable row level security;

create policy "Channels readable" on public.channels for select using (not is_blocked or owner_id = auth.uid() or public.is_admin());
create policy "Users create channels" on public.channels for insert with check (auth.uid() = owner_id);
create policy "Channel admins read" on public.channel_admins for select using (true);
create policy "Channel posts readable" on public.channel_posts for select using (true);
create policy "Channel posts insert" on public.channel_posts for insert with check (auth.uid() = author_id);
create policy "Video ads readable" on public.video_ads for select using (true);
create policy "Only admin manages ads" on public.video_ads for all using (public.is_admin());
create policy "Site config readable" on public.site_config for select using (true);
create policy "Only admin edits site config" on public.site_config for update using (public.is_admin());
