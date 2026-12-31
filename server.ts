import 'dotenv/config';
import express from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import { initializeApp as initFirebaseAdminApp, getApps as getFirebaseAdminApps, getApp as getFirebaseAdminApp } from 'firebase-admin/app';
import { getAuth as getFirebaseAdminAuth } from 'firebase-admin/auth';
import QRCode from 'qrcode';
import {
  OAUTH_SESSION_COOKIE_NAME,
  OAUTH_STATE_COOKIE_NAME,
  collectWorkspaceFilesForGitLab,
  consumeOAuthState,
  createOAuthState,
  deleteGitLabSessionToken,
  getGitLabRedirectUri,
  getGitLabSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveGitLabSessionToken,
  type GitLabCommitFile,
} from './server/gitlabOAuth.ts';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.env.HASH3_DATA_DIR?.trim() || process.env.DATA_DIR?.trim() || path.join(process.cwd(), '.data'));
const DB_FILE = path.join(DATA_DIR, 'hash3-db.json');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const LEGACY_UPLOAD_DIR = process.env.LEGACY_UPLOAD_DIR?.trim()
  ? path.resolve(process.env.LEGACY_UPLOAD_DIR.trim())
  : path.resolve(process.cwd(), '.data', 'uploads');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

function resolveLocalMediaFile(rawName: string): string | null {
  const primary = path.resolve(UPLOAD_DIR, rawName);
  if (primary.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(primary)) {
    return primary;
  }
  if (LEGACY_UPLOAD_DIR !== UPLOAD_DIR) {
    const legacy = path.resolve(LEGACY_UPLOAD_DIR, rawName);
    if (legacy.startsWith(LEGACY_UPLOAD_DIR + path.sep) && fs.existsSync(legacy)) {
      return legacy;
    }
  }
  return null;
}

function mediaFileExists(mediaUrl?: string | null): boolean {
  if (!mediaUrl || typeof mediaUrl !== 'string') return false;
  const trimmed = mediaUrl.trim();
  if (!trimmed.startsWith('/media/')) return true;
  const rawName = path.basename(trimmed);
  if (!/^[a-zA-Z0-9._-]+$/.test(rawName)) return false;
  return resolveLocalMediaFile(rawName) !== null;
}

const SECRET_FILE = path.join(DATA_DIR, 'session-secret');
function readDiskSessionSecret(): string | null {
  try {
    if (fs.existsSync(SECRET_FILE)) {
      const saved = fs.readFileSync(SECRET_FILE, 'utf8').trim();
      if (saved.length >= 32) return saved;
    }
  } catch {
    // Ignore disk read failure
  }
  return null;
}

function derivePersistentSessionSecret(): string {
  const fromEnv = process.env.SESSION_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;

  // Prefer deterministic key derived from server-only runtime secrets so Cloud Run
  // container restarts / scale-to-zero cycles never invalidate user session cookies.
  const serverKeyMaterial = [
    process.env.GEMINI_API_KEY?.trim() || '',
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '',
    process.env.BREVO_API_KEY?.trim() || '',
    process.env.PAYSTACK_SECRET_KEY?.trim() || '',
    process.env.FLUTTERWAVE_SECRET_KEY?.trim() || '',
  ]
    .filter(Boolean)
    .join('|');

  if (serverKeyMaterial) {
    return crypto
      .createHmac('sha256', serverKeyMaterial)
      .update(`hash3-media-persistent-session:${process.env.FIREBASE_PROJECT_ID || 'hash3-media'}`)
      .digest('hex');
  }

  const saved = readDiskSessionSecret();
  if (saved) return saved;

  try {
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SECRET_FILE, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
}

const SESSION_SECRET = derivePersistentSessionSecret();
const LEGACY_DISK_SECRET = readDiskSessionSecret();
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 1 full year (well over 1 month)
const SESSION_COOKIE_NAME = 'h3_session';
const SUPER_ADMIN_EMAIL = 'kecoruzejeb66@gmail.com';
const SUPER_ADMIN_PHONE = '08062410733';
const BREVO_DAILY_CAP = 295;
const MAX_ACCOUNTS_PER_DEVICE = 5;
const VPN_LIMIT_MINUTES = 180; // 3 hours => 24-hour restriction

const aiClient = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    })
  : null;

let firebaseProjectId = '';
let firebaseOAuthClientId = '';
try {
  const rawCfg = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
  const parsed = JSON.parse(rawCfg) as { projectId?: string; oAuthClientId?: string };
  if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
    firebaseProjectId = parsed.projectId;
  }
  if (parsed.oAuthClientId) {
    firebaseOAuthClientId = parsed.oAuthClientId.trim();
  }
} catch {
  firebaseProjectId = '';
  firebaseOAuthClientId = '';
}

// verifyIdToken() requires only projectId — no IAM roles needed on Starter Tier projects
const firebaseAdminApp = firebaseProjectId
  ? (getFirebaseAdminApps().length
      ? getFirebaseAdminApp()
      : initFirebaseAdminApp({ projectId: firebaseProjectId }))
  : null;
const firebaseAdminAuth = firebaseAdminApp ? getFirebaseAdminAuth(firebaseAdminApp) : null;

interface StoredUser {
  id: string;
  email: string | null;
  phone: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  gender: 'male' | 'female' | 'other';
  username: string;
  avatar_url: string;
  cover_url?: string;
  bio: string;
  default_post_visibility?: 'public' | 'followers' | null;
  role: 'user' | 'admin';
  email_verified: boolean;
  totp_enabled?: boolean;
  totp_secret?: string | null;
  totp_pending_secret?: string | null;
  password_salt: string;
  password_hash: string;
  referral_code: string;
  referred_by: string | null;
  followers_count: number;
  following_count: number;
  is_verified: boolean;
  verification_status: 'unverified' | 'pending' | 'verified' | 'rejected';
  verification_paid_at: string | null;
  professional_mode: boolean;
  monetization_mode: 'ads' | 'engagement' | null;
  is_blocked: boolean;
  vpn_minutes_used: number;
  restricted_until: string | null;
  last_device_hash: string;
  share_wifi_enabled: boolean;
  share_wifi_enabled_since: string | null;
  share_wifi_last_disabled_at: string | null;
  wifi_shared_mb: number;
  monetization_balance_usd: number;
  lifetime_earnings_usd: number;
  created_at: string;
}

interface StoredOtpLog {
  id: string;
  email: string;
  code_hash: string;
  purpose?: 'register' | 'reset';
  provider: 'brevo' | 'fallback_noreply';
  sent_date: string;
  expires_at: string;
  verified: boolean;
  created_at: string;
}

interface StoredDeviceAccount {
  device_hash: string;
  user_id: string;
  created_at: string;
}

interface StoredPost {
  id: string;
  author_id: string;
  feed_type: 'home' | 'video' | 'reel' | 'announcement';
  media_type: 'text' | 'photo' | 'video' | 'reel';
  visibility?: 'public' | 'followers';
  caption: string;
  media_url: string | null;
  media_urls?: string[];
  views_count: number;
  likes_count: number;
  comments_count: number;
  shares_count: number;
  is_public_broadcast: boolean;
  liked_by: string[];
  saved_by: string[];
  viewed_by?: string[];
  comments: Array<{
    id: string;
    post_id: string;
    user_id: string;
    author_name: string;
    author_username: string;
    body: string;
    created_at: string;
  }>;
  source_type?: 'user' | 'channel' | 'group';
  source_id?: string;
  source_post_id?: string;
  is_anonymous?: boolean;
  created_at: string;
}

interface StoredVideoAd {
  id: string;
  post_id: string;
  creator_id: string;
  title: string;
  sponsor_name: string;
  click_url: string;
  cta_label?: string;
  cpm_usd: number;
  impressions: number;
  is_active: boolean;
  created_at: string;
}

interface StoredPage {
  id: string;
  owner_id: string;
  name: string;
  category: string;
  description: string;
  followers_count: number;
  is_blocked: boolean;
  created_at: string;
}

interface StoredGroupPollOption {
  text: string;
  votes: string[];
}

interface StoredGroupPost {
  id: string;
  group_id: string;
  author_id: string;
  author_name: string;
  author_avatar?: string;
  body: string;
  media_type?: 'text' | 'photo' | 'video';
  media_url?: string | null;
  is_announcement: boolean;
  is_anonymous?: boolean;
  feeling?: string | null;
  poll_options?: StoredGroupPollOption[];
  created_at: string;
}

interface StoredGroup {
  id: string;
  owner_id: string;
  name: string;
  icon_url: string;
  cover_url?: string;
  description: string;
  bio: string;
  privacy: 'public' | 'private';
  members: string[];
  posts: StoredGroupPost[];
  is_blocked: boolean;
  created_at: string;
}

interface StoredChannelPost {
  id: string;
  channel_id: string;
  author_id: string;
  author_name: string;
  body: string;
  media_type?: 'text' | 'photo' | 'video' | 'reel';
  media_url: string | null;
  created_at: string;
}

interface StoredChannel {
  id: string;
  owner_id: string;
  name: string;
  icon_url?: string;
  cover_url?: string;
  bio?: string;
  categories: string[];
  admin_ids: string[];
  followers: string[];
  posts: StoredChannelPost[];
  is_blocked: boolean;
  created_at: string;
}

interface StoredFriendship {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
}

interface StoredMessage {
  id: string;
  sender_id: string;
  receiver_id: string;
  body: string;
  media_type?: 'text' | 'image' | 'video' | 'audio';
  media_url?: string | null;
  media_name?: string | null;
  is_read: boolean;
  created_at: string;
}

interface StoredReferral {
  id: string;
  referrer_id: string;
  referred_id: string;
  follower_credit_given: number;
  commission_rate: number;
  total_commission_usd: number;
  created_at: string;
}

interface StoredLedger {
  id: string;
  user_id: string;
  source_type:
    | 'video_post'
    | 'photo_post'
    | 'comment_bonus'
    | 'referral_commission'
    | 'withdrawal'
    | 'adjustment'
    | 'ad_revenue';
  post_id: string | null;
  amount_usd: number;
  description: string;
  created_at: string;
}

interface StoredPayoutMethod {
  id: string;
  user_id: string;
  method_type: 'bank_card' | 'paypal' | 'solana';
  label: string;
  details: Record<string, string>;
  is_default: boolean;
  created_at: string;
}

interface StoredWithdrawal {
  id: string;
  user_id: string;
  method_type: 'bank_card' | 'paypal' | 'solana';
  destination: string;
  amount_usd: number;
  status: 'pending' | 'approved' | 'rejected';
  admin_note: string;
  created_at: string;
  processed_at: string | null;
}

interface StoredAnnouncement {
  id: string;
  admin_id: string;
  title: string;
  body: string;
  created_at: string;
}

interface StoredNotification {
  id: string;
  recipient_id: string | null;
  sender_id: string | null;
  title: string;
  body: string;
  is_broadcast: boolean;
  read_by: string[];
  created_at: string;
}

interface StoredReport {
  id: string;
  reporter_id: string;
  target_type: 'general' | 'user' | 'post' | 'page' | 'group' | 'channel' | 'payment';
  target_id: string;
  subject: string;
  details: string;
  status: 'open' | 'reviewed' | 'resolved';
  created_at: string;
}

interface StoredSiteConfig {
  primary_color: string;
  canvas_color: string;
  hero_kicker: string;
  hero_title: string;
  hero_subtitle: string;
  banner_text: string;
  banner_enabled: boolean;
  show_stories_bar: boolean;
  show_guest_feeds: boolean;
  section_order: string[];
  updated_at: string;
}

interface StoredStatus {
  id: string;
  author_id: string;
  media_type: 'photo' | 'video';
  media_url: string;
  caption: string;
  visibility: 'public' | 'followers';
  music_type: 'none' | 'preset' | 'upload';
  music_id: string | null;
  music_title: string | null;
  music_url: string | null;
  created_at: string;
  expires_at: string;
}

interface DatabaseState {
  users: StoredUser[];
  otp_email_logs: StoredOtpLog[];
  device_accounts: StoredDeviceAccount[];
  posts: StoredPost[];
  statuses: StoredStatus[];
  video_ads: StoredVideoAd[];
  pages: StoredPage[];
  groups: StoredGroup[];
  channels: StoredChannel[];
  friendships: StoredFriendship[];
  messages: StoredMessage[];
  chat_groups: Array<{
    id: string;
    name: string;
    avatar_url: string;
    creator_id: string;
    member_ids: string[];
    created_at: string;
  }>;
  chat_group_messages: Array<{
    id: string;
    group_id: string;
    sender_id: string;
    sender_name: string;
    sender_avatar: string;
    body: string;
    media_type: 'text' | 'image' | 'video' | 'audio';
    media_url?: string | null;
    media_name?: string | null;
    created_at: string;
  }>;
  referrals: StoredReferral[];
  ledger: StoredLedger[];
  payout_methods: StoredPayoutMethod[];
  withdrawals: StoredWithdrawal[];
  announcements: StoredAnnouncement[];
  notifications: StoredNotification[];
  reports: StoredReport[];
  site_config: StoredSiteConfig;
  admin_settings: {
    proxy_threshold: number;
    proxy_enabled: boolean;
    proxy_provider: string;
    proxy_endpoint: string;
    proxy_username?: string;
    proxy_password?: string;
    monetization_enabled: boolean;
    engagement_verification_enabled: boolean;
    milestone_1500_admin_notified?: boolean;
    paypal_enabled: boolean;
    paypal_mode: 'sandbox' | 'live';
    paypal_client_id?: string;
    paypal_secret?: string;
    paystack_enabled: boolean;
    paystack_secret_key?: string;
    paystack_public_key?: string;
    flutterwave_enabled: boolean;
    flutterwave_secret_key?: string;
    flutterwave_public_key?: string;
    crypto_enabled: boolean;
    crypto_wallet_address?: string;
    crypto_network: 'solana' | 'usdt_trc20' | 'ethereum';
    apk_download_url: string;
    verification_fee_ngn: number;
    min_withdrawal_usd: number;
    posts_cleared_at?: string | null;
  };
  meta_saved_at?: string;
}

function defaultSiteConfig(): StoredSiteConfig {
  return {
    primary_color: '#1877F2',
    canvas_color: '#F0F2F5',
    hero_kicker: 'Connect · Share · Discover',
    hero_title: 'Hash3 Media helps you connect and share with the people in your life.',
    hero_subtitle:
      'Share photos, videos, and stories, watch short Reels, chat with friends in real time, and join Pages, Groups, and Channels.',
    banner_text: '',
    banner_enabled: false,
    show_stories_bar: true,
    show_guest_feeds: false,
    section_order: ['hero', 'features', 'highlights'],
    updated_at: new Date().toISOString(),
  };
}

function defaultDb(): DatabaseState {
  return {
    users: [],
    otp_email_logs: [],
    device_accounts: [],
    posts: [],
    statuses: [],
    video_ads: [],
    pages: [],
    groups: [],
    channels: [],
    friendships: [],
    messages: [],
    chat_groups: [],
    chat_group_messages: [],
    referrals: [],
    ledger: [],
    payout_methods: [],
    withdrawals: [],
    announcements: [],
    notifications: [],
    reports: [],
    site_config: defaultSiteConfig(),
    admin_settings: {
      proxy_threshold: 1500,
      proxy_enabled: false,
      proxy_provider: 'oxylabs',
      proxy_endpoint: 'pr.oxylabs.io:7777',
      proxy_username: '',
      proxy_password: '',
      monetization_enabled: false,
      engagement_verification_enabled: false,
      milestone_1500_admin_notified: false,
      paypal_enabled: false,
      paypal_mode: 'sandbox',
      paypal_client_id: '',
      paypal_secret: '',
      paystack_enabled: false,
      paystack_secret_key: '',
      paystack_public_key: '',
      flutterwave_enabled: false,
      flutterwave_secret_key: '',
      flutterwave_public_key: '',
      crypto_enabled: false,
      crypto_wallet_address: '',
      crypto_network: 'solana',
      apk_download_url: process.env.VITE_APK_DOWNLOAD_URL || '',
      verification_fee_ngn: 1550,
      min_withdrawal_usd: 150,
      posts_cleared_at: null,
    },
    meta_saved_at: new Date(0).toISOString(),
  };
}

function hydrateDatabaseState(raw: Record<string, unknown>): DatabaseState {
  const base = defaultDb();
  return {
    ...base,
    ...raw,
    statuses: Array.isArray(raw.statuses) ? (raw.statuses as StoredStatus[]) : [],
    chat_groups: Array.isArray(raw.chat_groups) ? (raw.chat_groups as DatabaseState['chat_groups']) : [],
    chat_group_messages: Array.isArray(raw.chat_group_messages)
      ? (raw.chat_group_messages as DatabaseState['chat_group_messages'])
      : [],
    site_config: { ...defaultSiteConfig(), ...((raw.site_config as Record<string, unknown>) || {}) },
    admin_settings: {
      ...base.admin_settings,
      ...((raw.admin_settings as Record<string, unknown>) || {}),
    },
  } as DatabaseState;
}

function loadDb(): DatabaseState {
  try {
    if (fs.existsSync(DB_FILE)) {
      const raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) as Record<string, unknown>;
      return hydrateDatabaseState(raw);
    }
  } catch {
    // Fallback to clean state
  }
  return defaultDb();
}

let db: DatabaseState = loadDb();

const SUPABASE_STATE_OBJECT = 'hash3-db.json';
const supabaseLiveStatus: {
  configured: boolean;
  live_verified: boolean;
  media_bucket: string;
  state_bucket: string;
  error: string | null;
  last_synced_at: string | null;
} = {
  configured: false,
  live_verified: false,
  media_bucket: 'hash3-media',
  state_bucket: 'hash3-state',
  error: null,
  last_synced_at: null,
};

function getSupabaseStorageConfig() {
  const rawUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '')
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .replace(/\/+$/, '');
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .trim()
    .replace(/^['"]|['"]$/g, '');
  const bucket =
    (process.env.SUPABASE_STORAGE_BUCKET || 'hash3-media')
      .trim()
      .replace(/^['"]|['"]$/g, '') || 'hash3-media';
  const stateBucket =
    (process.env.SUPABASE_STATE_BUCKET || 'hash3-state')
      .trim()
      .replace(/^['"]|['"]$/g, '') || 'hash3-state';
  const enabled = Boolean(rawUrl.startsWith('https://') && serviceKey && !rawUrl.includes('YOUR_PROJECT'));
  return { url: rawUrl, serviceKey, bucket, stateBucket, enabled };
}

let supabaseDbSyncTimer: ReturnType<typeof setTimeout> | null = null;
let supabaseDbSyncInFlight: Promise<boolean> | null = null;

async function syncDbToSupabaseNow(): Promise<boolean> {
  const sb = getSupabaseStorageConfig();
  if (!sb.enabled) return false;
  if (supabaseDbSyncInFlight) return supabaseDbSyncInFlight;
  supabaseDbSyncInFlight = (async () => {
    try {
      const payload = JSON.stringify(db);
      const res = await fetch(
        `${sb.url}/storage/v1/object/${encodeURIComponent(sb.stateBucket)}/${encodeURIComponent(SUPABASE_STATE_OBJECT)}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sb.serviceKey}`,
            apikey: sb.serviceKey,
            'Content-Type': 'application/json',
            'x-upsert': 'true',
          },
          body: payload,
        }
      );
      if (res.ok) {
        supabaseLiveStatus.last_synced_at = new Date().toISOString();
        supabaseLiveStatus.live_verified = true;
        supabaseLiveStatus.error = null;
        return true;
      }
      supabaseLiveStatus.error = `State sync returned HTTP ${res.status}`;
      return false;
    } catch {
      supabaseLiveStatus.error = 'Network error syncing database state to Supabase.';
      return false;
    } finally {
      supabaseDbSyncInFlight = null;
    }
  })();
  return supabaseDbSyncInFlight;
}

function scheduleSupabaseDbSync() {
  if (!getSupabaseStorageConfig().enabled) return;
  if (supabaseDbSyncTimer) clearTimeout(supabaseDbSyncTimer);
  supabaseDbSyncTimer = setTimeout(() => {
    supabaseDbSyncTimer = null;
    void syncDbToSupabaseNow();
  }, 800);
}

async function ensureSupabaseBuckets(): Promise<boolean> {
  const sb = getSupabaseStorageConfig();
  supabaseLiveStatus.configured = sb.enabled;
  supabaseLiveStatus.media_bucket = sb.bucket;
  supabaseLiveStatus.state_bucket = sb.stateBucket;
  if (!sb.enabled) {
    supabaseLiveStatus.live_verified = false;
    supabaseLiveStatus.error = 'Missing SUPABASE_SERVICE_ROLE_KEY or VITE_SUPABASE_URL.';
    return false;
  }
  try {
    const listRes = await fetch(`${sb.url}/storage/v1/bucket`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${sb.serviceKey}`,
        apikey: sb.serviceKey,
      },
    });
    if (!listRes.ok) {
      supabaseLiveStatus.live_verified = false;
      supabaseLiveStatus.error = `Supabase auth/storage check failed (HTTP ${listRes.status}).`;
      return false;
    }
    const existingBuckets = (await listRes.json().catch(() => [])) as Array<{ id?: string; name?: string }>;
    const bucketNames = new Set(existingBuckets.map((b) => String(b.id || b.name || '')));
    if (!bucketNames.has(sb.bucket)) {
      await fetch(`${sb.url}/storage/v1/bucket`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sb.serviceKey}`,
          apikey: sb.serviceKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: sb.bucket, name: sb.bucket, public: true }),
      }).catch(() => {});
    }
    if (!bucketNames.has(sb.stateBucket)) {
      await fetch(`${sb.url}/storage/v1/bucket`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sb.serviceKey}`,
          apikey: sb.serviceKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ id: sb.stateBucket, name: sb.stateBucket, public: false }),
      }).catch(() => {});
    }
    supabaseLiveStatus.live_verified = true;
    supabaseLiveStatus.error = null;
    return true;
  } catch {
    supabaseLiveStatus.live_verified = false;
    supabaseLiveStatus.error = 'Could not reach Supabase Storage API.';
    return false;
  }
}

function saveDbLocalOnly() {
  db.meta_saved_at = new Date().toISOString();
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

async function loadDbFromSupabase(): Promise<void> {
  const sb = getSupabaseStorageConfig();
  if (!sb.enabled) return;
  try {
    const res = await fetch(
      `${sb.url}/storage/v1/object/${encodeURIComponent(sb.stateBucket)}/${encodeURIComponent(SUPABASE_STATE_OBJECT)}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${sb.serviceKey}`,
          apikey: sb.serviceKey,
        },
      }
    );
    if (!res.ok) return;
    const raw = (await res.json()) as Record<string, unknown>;
    const remoteDb = hydrateDatabaseState(raw);
    const localExists = fs.existsSync(DB_FILE);
    const localSavedAt = Date.parse(db.meta_saved_at || '') || 0;
    const remoteSavedAt = Date.parse(remoteDb.meta_saved_at || '') || 0;
    const localClearedAt = Date.parse(db.admin_settings.posts_cleared_at || '') || 0;
    const remoteClearedAt = Date.parse(remoteDb.admin_settings.posts_cleared_at || '') || 0;

    if (!localExists || remoteSavedAt > localSavedAt || remoteDb.users.length > db.users.length) {
      const mergedClearedAt =
        localClearedAt > remoteClearedAt
          ? db.admin_settings.posts_cleared_at
          : remoteDb.admin_settings.posts_cleared_at || db.admin_settings.posts_cleared_at;
      db = remoteDb;
      if (mergedClearedAt) {
        db.admin_settings.posts_cleared_at = mergedClearedAt;
        const clearedMs = Date.parse(mergedClearedAt) || 0;
        db.posts = db.posts.filter((p) => (Date.parse(p.created_at) || 0) > clearedMs);
        db.statuses = db.statuses.filter((s) => (Date.parse(s.created_at) || 0) > clearedMs);
        for (const g of db.groups || []) {
          if (Array.isArray(g.posts)) {
            g.posts = g.posts.filter((p) => (Date.parse(p.created_at) || 0) > clearedMs);
          }
        }
        for (const c of db.channels || []) {
          if (Array.isArray(c.posts)) {
            c.posts = c.posts.filter((p) => (Date.parse(p.created_at) || 0) > clearedMs);
          }
        }
        const remainingPostIds = new Set(db.posts.map((p) => p.id));
        db.video_ads = db.video_ads.filter((a) => remainingPostIds.has(a.post_id));
      }
      saveDbLocalOnly();
      supabaseLiveStatus.last_synced_at = new Date().toISOString();
    }
  } catch {
    // Keep local DB if remote backup does not exist yet or is unreachable
  }
}

function saveDb() {
  saveDbLocalOnly();
  scheduleSupabaseDbSync();
}

async function clearAllAppPosts(): Promise<{ cleared_at: string; deleted_files: number }> {
  const clearedAt = new Date().toISOString();
  db.posts = [];
  db.video_ads = [];
  db.statuses = [];
  for (const g of db.groups || []) {
    if (Array.isArray(g.posts)) g.posts = [];
  }
  for (const c of db.channels || []) {
    if (Array.isArray(c.posts)) c.posts = [];
  }
  db.admin_settings.posts_cleared_at = clearedAt;

  // Keep any files still referenced by user avatars/covers, chat messages, or community icons
  const keepFiles = new Set<string>();
  const addKeep = (rawUrl?: string | null) => {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    const match = rawUrl.match(/\/media\/([^/?#]+)/) || rawUrl.match(/\/hash3-media\/([^/?#]+)/);
    if (match?.[1]) keepFiles.add(decodeURIComponent(match[1]));
  };
  for (const u of db.users) {
    addKeep(u.avatar_url);
    addKeep(u.cover_url);
  }
  for (const m of db.messages) addKeep(m.media_url);
  for (const cg of db.chat_groups) addKeep(cg.avatar_url);
  for (const cgm of db.chat_group_messages) addKeep(cgm.media_url);

  let deletedFiles = 0;
  try {
    if (fs.existsSync(UPLOAD_DIR)) {
      for (const fname of fs.readdirSync(UPLOAD_DIR)) {
        if (!keepFiles.has(fname)) {
          fs.unlinkSync(path.join(UPLOAD_DIR, fname));
          deletedFiles += 1;
        }
      }
    }
  } catch {
    // Ignore local upload cleanup errors
  }

  saveDbLocalOnly();
  await syncDbToSupabaseNow();
  return { cleared_at: clearedAt, deleted_files: deletedFiles };
}

const DEFAULT_TEST_ACCOUNTS: Array<{
  first_name: string;
  last_name: string;
  username: string;
  gender: 'male' | 'female';
  email: string;
  bio: string;
}> = [
  { first_name: 'Ahmad', last_name: 'Muhid', username: 'Ahmad99', gender: 'male', email: 'ahmad99@hash3media.test', bio: 'Sharing daily photos and updates on Hash3 Media.' },
  { first_name: 'Joseph', last_name: 'Olowo', username: 'Olowojphi', gender: 'male', email: 'olowojphi@hash3media.test', bio: 'Video creator and community builder.' },
  { first_name: 'Kashim', last_name: 'Hassan', username: 'KSHH', gender: 'male', email: 'kshh@hash3media.test', bio: 'Connecting with friends and groups.' },
  { first_name: 'Mansur', last_name: 'B P', username: 'Mansurpop', gender: 'male', email: 'mansurpop@hash3media.test', bio: 'Stories, music, and everyday moments.' },
  { first_name: 'Al-Muktasar', last_name: 'Isa', username: 'Muktasar', gender: 'male', email: 'muktasar@hash3media.test', bio: 'Exploring Channels and Pages on Hash3 Media.' },
  { first_name: 'Mustapha', last_name: 'Laray', username: 'Mustaiba', gender: 'male', email: 'mustaiba@hash3media.test', bio: 'Short clips, photography, and sports.' },
  { first_name: 'Yusuf', last_name: 'Musa', username: 'Yusuf Hore', gender: 'male', email: 'yusufhore@hash3media.test', bio: 'Always online to chat with friends.' },
  { first_name: 'Kamaludeen', last_name: 'Adamu', username: 'Kamalu99', gender: 'male', email: 'kamalu99@hash3media.test', bio: 'Tech, news, and Hash3 community updates.' },
  { first_name: 'Muhammad', last_name: 'Musa', username: 'Mazapop', gender: 'male', email: 'mazapop@hash3media.test', bio: 'Posting videos and Reels weekly.' },
  { first_name: 'Rose', last_name: 'Chandra', username: 'Rose', gender: 'female', email: 'rose@hash3media.test', bio: 'Lifestyle, stories, and friendly conversations.' },
];

function ensureSeededTestAccounts() {
  let changed = false;
  const now = new Date().toISOString();
  // Normalize fee to 1550 Naira if previously stored as 1500
  if (db.admin_settings.verification_fee_ngn === 1500) {
    db.admin_settings.verification_fee_ngn = 1550;
    changed = true;
  }
  // Remove legacy Facebook/TikTok wording from saved default hero subtitle
  if (/facebook|tiktok/i.test(db.site_config.hero_subtitle || '')) {
    db.site_config.hero_subtitle = defaultSiteConfig().hero_subtitle;
    db.site_config.show_guest_feeds = false;
    changed = true;
  }

  const SEEDED_TEST_PASSWORD = 'musa08062';

  for (const acc of DEFAULT_TEST_ACCOUNTS) {
    const existing = db.users.find(
      (u) => u.username.trim().toLowerCase() === acc.username.trim().toLowerCase()
    );
    if (!existing) {
      const { salt, hash } = hashPassword(SEEDED_TEST_PASSWORD);
      db.users.push({
        id: crypto.randomUUID(),
        email: acc.email,
        phone: null,
        first_name: acc.first_name,
        last_name: acc.last_name,
        full_name: `${acc.first_name} ${acc.last_name}`,
        gender: acc.gender,
        username: acc.username,
        avatar_url: '',
        bio: acc.bio,
        role: 'user',
        email_verified: true,
        password_salt: salt,
        password_hash: hash,
        referral_code: generateReferralCode(acc.username),
        referred_by: null,
        followers_count: 12,
        following_count: 8,
        is_verified: false,
        verification_status: 'unverified',
        verification_paid_at: null,
        professional_mode: false,
        monetization_mode: null,
        is_blocked: false,
        vpn_minutes_used: 0,
        restricted_until: null,
        last_device_hash: 'seeded',
        share_wifi_enabled: true,
        share_wifi_enabled_since: now,
        share_wifi_last_disabled_at: null,
        wifi_shared_mb: 0,
        monetization_balance_usd: 0,
        lifetime_earnings_usd: 0,
        created_at: now,
      });
      changed = true;
    } else if (!verifyPassword(SEEDED_TEST_PASSWORD, existing.password_salt, existing.password_hash)) {
      const { salt, hash } = hashPassword(SEEDED_TEST_PASSWORD);
      existing.password_salt = salt;
      existing.password_hash = hash;
      changed = true;
    }
  }

  if (db.posts.length === 0 && db.users.length > 0 && !db.admin_settings.posts_cleared_at) {
    const author = db.users[0];
    db.posts.push({
      id: crypto.randomUUID(),
      author_id: author.id,
      feed_type: 'home',
      media_type: 'text',
      caption: 'Welcome to Hash3 Media! Share photos, videos, stories, chat with friends, and join Groups and Channels.',
      media_url: null,
      views_count: 24,
      likes_count: 5,
      comments_count: 0,
      shares_count: 1,
      is_public_broadcast: true,
      liked_by: [],
      saved_by: [],
      comments: [],
      created_at: now,
    });
    changed = true;
  }

  if (changed) saveDb();
}

function isSuperAdminIdentity(email?: string | null, phone?: string | null): boolean {
  const normalizedEmail = (email || '').trim().toLowerCase();
  const normalizedPhone = (phone || '').replace(/[^0-9]/g, '');
  return normalizedEmail === SUPER_ADMIN_EMAIL || normalizedPhone === SUPER_ADMIN_PHONE;
}

function hashPassword(password: string, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash: derived };
}

function verifyPassword(password: string, salt: string, storedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const target = Buffer.from(storedHash, 'hex');
  if (derived.length !== target.length) return false;
  return crypto.timingSafeEqual(derived, target);
}

function sha256(val: string): string {
  return crypto.createHash('sha256').update(val).digest('hex');
}

function isSeededTestUsername(username?: string | null): boolean {
  if (!username) return false;
  const clean = username.trim().toLowerCase();
  return DEFAULT_TEST_ACCOUNTS.some((a) => a.username.trim().toLowerCase() === clean);
}

function countRegularDeviceAccounts(deviceHash: string): number {
  const seenUserIds = new Set<string>();
  for (const row of db.device_accounts) {
    if (row.device_hash !== deviceHash) continue;
    const u = db.users.find((x) => x.id === row.user_id);
    if (!u) continue;
    if (isSeededTestUsername(u.username)) continue;
    seenUserIds.add(u.id);
  }
  return seenUserIds.size;
}

interface SessionTokenPayload {
  uid: string;
  em?: string | null;
  ph?: string | null;
  un?: string;
  fn?: string;
  ln?: string;
  nm?: string;
  av?: string;
  rl?: 'user' | 'admin';
  rc?: string;
  vr?: number;
  iat: number;
  exp: number;
}

function signToken(userOrId: StoredUser | string): string {
  const user =
    typeof userOrId === 'string'
      ? db.users.find((u) => u.id === userOrId)
      : userOrId;
  const uid = typeof userOrId === 'string' ? userOrId : userOrId.id;
  // Keep user signed in persistently (1 year, refreshed on visit) until explicit Logout
  const body: SessionTokenPayload = {
    uid,
    em: user?.email || null,
    ph: user?.phone || null,
    un: user?.username,
    fn: user?.first_name,
    ln: user?.last_name,
    nm: user?.full_name,
    av: user?.avatar_url && user.avatar_url.length <= 280 ? user.avatar_url : '',
    rl: user?.role,
    rc: user?.referral_code,
    vr: user?.is_verified ? 1 : 0,
    iat: Date.now(),
    exp: Date.now() + SESSION_TTL_MS,
  };
  const payload = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyTokenWithSecret(payload: string, sig: string, secret: string): boolean {
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function verifyTokenPayload(token: string | undefined): SessionTokenPayload | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const validPrimary = verifyTokenWithSecret(payload, sig, SESSION_SECRET);
  const validLegacy =
    !validPrimary &&
    Boolean(LEGACY_DISK_SECRET && LEGACY_DISK_SECRET !== SESSION_SECRET) &&
    verifyTokenWithSecret(payload, sig, LEGACY_DISK_SECRET!);
  if (!validPrimary && !validLegacy) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as SessionTokenPayload;
    if (!parsed?.uid || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function verifyToken(token: string | undefined): string | null {
  return verifyTokenPayload(token)?.uid || null;
}

function parseCookies(req: express.Request): Record<string, string> {
  const raw = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function isHttpsRequest(req: express.Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || proto.includes('https');
}

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
  const expires = new Date(Date.now() + SESSION_TTL_MS).toUTCString();
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    `Max-Age=${maxAgeSec}`,
    `Expires=${expires}`,
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) parts.push('Secure', 'Partitioned');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearSessionCookie(req: express.Request, res: express.Response) {
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
    'HttpOnly',
    https ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (https) parts.push('Secure', 'Partitioned');
  res.setHeader('Set-Cookie', parts.join('; '));
}

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function generateBase32Secret(byteLen = 20): string {
  const bytes = crypto.randomBytes(byteLen);
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

function decodeBase32(base32: string): Buffer {
  const clean = base32.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

function computeTotp(secretBase32: string, stepOffset = 0): string {
  const key = decodeBase32(secretBase32);
  const counter = Math.floor(Date.now() / 1000 / 30) + stepOffset;
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, '0');
}

function verifyTotpCode(secretBase32: string | null | undefined, rawCode: string): boolean {
  if (!secretBase32) return false;
  const code = String(rawCode || '').replace(/\s+/g, '').trim();
  if (!/^\d{6}$/.test(code)) return false;
  const inputBuf = Buffer.from(code);
  for (const offset of [-1, 0, 1]) {
    const candidateBuf = Buffer.from(computeTotp(secretBase32, offset));
    if (inputBuf.length === candidateBuf.length && crypto.timingSafeEqual(inputBuf, candidateBuf)) {
      return true;
    }
  }
  return false;
}

interface ScopedChallengePayload {
  uid: string;
  purpose: '2fa' | 'pw_reset';
  exp: number;
}

function signScopedToken(payloadObj: ScopedChallengePayload): string {
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(`scoped::${payload}`).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyScopedToken(
  token: string | undefined,
  expectedPurpose: '2fa' | 'pw_reset'
): ScopedChallengePayload | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto.createHmac('sha256', SESSION_SECRET).update(`scoped::${payload}`).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as ScopedChallengePayload;
    if (!parsed?.uid || parsed.purpose !== expectedPurpose || typeof parsed.exp !== 'number' || parsed.exp < Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function maskEmailAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!domain) return '***';
  const head = local.slice(0, 2);
  return `${head}***@${domain}`;
}

function maskPhoneNumber(phone: string): string {
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length <= 4) return '****';
  return `***${digits.slice(-4)}`;
}

function getAutoAccountUsers(): StoredUser[] {
  ensureSeededTestAccounts();
  return DEFAULT_TEST_ACCOUNTS.map((acc) =>
    db.users.find((u) => u.username.trim().toLowerCase() === acc.username.trim().toLowerCase())
  ).filter((u): u is StoredUser => Boolean(u));
}

function sanitizeUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/media/')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function sanitizeHexColor(input: string | undefined, fallback: string): string {
  if (!input) return fallback;
  return /^#[0-9a-fA-F]{6}$/.test(input.trim()) ? input.trim() : fallback;
}

function publicProfile(u: StoredUser) {
  const {
    password_hash: _h,
    password_salt: _s,
    last_device_hash: _d,
    totp_secret: _ts,
    totp_pending_secret: _tp,
    ...rest
  } = u;
  return {
    ...rest,
    totp_enabled: Boolean(u.totp_enabled),
  };
}

function generateReferralCode(username: string): string {
  const clean = username.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase() || 'H3';
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${clean}-${suffix}`;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDeviceHash(req: express.Request, bodyDeviceId?: string): string {
  const rawDevice = String(bodyDeviceId || req.headers['x-device-id'] || 'unknown-device').trim();
  const rawIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  return sha256(`${rawDevice}::${rawIp}`);
}

function continuousWifiDays(u: StoredUser): number {
  if (!u.share_wifi_enabled || !u.share_wifi_enabled_since) return 0;
  const ms = Date.now() - new Date(u.share_wifi_enabled_since).getTime();
  return Math.max(0, Number((ms / 86400000).toFixed(2)));
}

function calculateUserEarnings(u: StoredUser, isNativeAndroid: boolean) {
  const totalUsers = db.users.length;
  const threshold = db.admin_settings.proxy_threshold;
  const userPosts = db.posts.filter((p) => p.author_id === u.id);

  let videoUsd = 0;
  let photoUsd = 0;
  let totalLikes = 0;
  let totalViews = 0;
  let totalComments = 0;

  for (const post of userPosts) {
    totalLikes += post.likes_count;
    totalViews += post.views_count;
    totalComments += post.comments_count;
    if (post.media_type === 'video' || post.media_type === 'reel') {
      const lk = post.likes_count / 1000;
      const vw = post.views_count / 1000;
      videoUsd += lk * 1.0 + vw * 1.0 + Math.min(lk, vw) * 0.5;
    } else if (post.media_type === 'photo') {
      photoUsd += (post.likes_count / 1000) * 0.5 + (post.views_count / 1000) * 0.5;
    }
  }

  let commentBonusUsd = 0;
  if (totalLikes >= 100000 && totalComments >= 1000) {
    commentBonusUsd = Math.floor(totalComments / 1000) * 100;
  }

  const wifiDays = continuousWifiDays(u);
  const meetsFollowers = u.followers_count >= 1000;
  const meetsWifi = u.share_wifi_enabled && wifiDays >= 7;
  const meetsThreshold = totalUsers >= threshold;

  const eligible =
    isNativeAndroid && meetsThreshold && u.is_verified && u.professional_mode && meetsFollowers && meetsWifi;

  const userPostsChrono = [...userPosts].sort(
    (a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
  );
  const marketSeries = userPostsChrono.slice(-14).map((post, idx, arr) => {
    const likes = post.likes_count || 0;
    const views = post.views_count || 0;
    const comments = post.comments_count || 0;
    const shares = post.shares_count || 0;
    const closeScore = views + likes * 3 + comments * 5 + shares * 4;
    const prev = idx > 0 ? arr[idx - 1] : null;
    const openScore = prev
      ? (prev.views_count || 0) +
        (prev.likes_count || 0) * 3 +
        (prev.comments_count || 0) * 5 +
        (prev.shares_count || 0) * 4
      : Math.max(0, Math.round(closeScore * 0.85));
    const spread = Math.max(1, Math.round(Math.max(openScore, closeScore) * 0.12));
    const high = Math.max(openScore, closeScore) + Math.round(spread * 0.6);
    const low = Math.max(0, Math.min(openScore, closeScore) - Math.round(spread * 0.45));
    const dt = new Date(post.created_at);
    const label = `${dt.getMonth() + 1}/${dt.getDate()}`;
    return {
      id: post.id,
      label,
      views,
      likes,
      comments,
      shares,
      open: openScore,
      close: closeScore,
      high,
      low,
      direction: closeScore >= openScore ? ('up' as const) : ('down' as const),
    };
  });

  let trendPct = 0;
  if (marketSeries.length >= 2) {
    const first = marketSeries[0].open || 1;
    const last = marketSeries[marketSeries.length - 1].close;
    trendPct = Number((((last - first) / Math.max(1, first)) * 100).toFixed(1));
  } else if (marketSeries.length === 1 && marketSeries[0].close > 0) {
    trendPct = 100;
  }

  return {
    eligible,
    is_native_android: isNativeAndroid,
    total_users: totalUsers,
    threshold,
    wifi_continuous_days: wifiDays,
    video_earnings_usd: Number(videoUsd.toFixed(2)),
    photo_earnings_usd: Number(photoUsd.toFixed(2)),
    comment_bonus_usd: Number(commentBonusUsd.toFixed(2)),
    projected_total_usd: Number((videoUsd + photoUsd + commentBonusUsd).toFixed(2)),
    total_likes: totalLikes,
    total_views: totalViews,
    total_comments: totalComments,
    posts_count: userPosts.length,
    trend_pct: trendPct,
    market_series: marketSeries,
    meets_followers: meetsFollowers,
    meets_wifi_7_days: meetsWifi,
    meets_user_threshold: meetsThreshold,
  };
}

function creditFollowers(userId: string, delta: number) {
  const user = db.users.find((u) => u.id === userId);
  if (!user || delta <= 0) return;
  user.followers_count += delta;
  if (user.referred_by) {
    const referrer = db.users.find((u) => u.id === user.referred_by);
    const referral = db.referrals.find((r) => r.referred_id === userId);
    if (referrer && referral) {
      referrer.followers_count += delta;
      referral.follower_credit_given += delta;
    }
  }
}

function hydratePost(p: StoredPost, viewerId: string | null) {
  const author = db.users.find((u) => u.id === p.author_id);
  const postAds = db.video_ads.filter((a) => a.post_id === p.id && a.is_active);
  const uniqueLikedIds = Array.from(new Set(p.liked_by || []));
  const likers = uniqueLikedIds
    .map((uid) => db.users.find((u) => u.id === uid))
    .filter((u): u is StoredUser => Boolean(u))
    .map((u) => ({
      id: u.id,
      full_name: u.full_name,
      username: u.username,
      avatar_url: u.avatar_url || '',
    }));
  let sourceName: string | undefined;
  let sourceAvatar: string | undefined;
  let sourcePrivacy: 'public' | 'private' | undefined;
  let sourceVerified = false;
  if (p.source_type === 'channel' && p.source_id) {
    const ch = db.channels.find((c) => c.id === p.source_id);
    if (ch) {
      sourceName = ch.name;
      sourceAvatar = ch.icon_url || '';
      const owner = db.users.find((u) => u.id === ch.owner_id);
      sourceVerified = Boolean(owner?.is_verified);
    }
  } else if (p.source_type === 'group' && p.source_id) {
    const grp = db.groups.find((g) => g.id === p.source_id);
    if (grp) {
      sourceName = grp.name;
      sourceAvatar = grp.icon_url || '';
      sourcePrivacy = grp.privacy;
    }
  }
  const isAnon = Boolean(p.is_anonymous && p.source_type === 'group');
  return {
    id: p.id,
    author_id: isAnon ? 'anonymous' : p.author_id,
    author_name: isAnon ? 'Anonymous Member' : author?.full_name || 'Hash3 Member',
    author_username: isAnon ? 'anonymous' : author?.username || 'member',
    author_avatar: isAnon ? '' : author?.avatar_url || '',
    author_verified: p.source_type === 'channel' ? sourceVerified : Boolean(author?.is_verified),
    feed_type: p.feed_type,
    media_type: p.media_type,
    visibility: sourcePrivacy === 'private' ? 'followers' : p.visibility || 'public',
    caption: p.caption,
    media_url: p.media_url,
    media_urls: Array.isArray(p.media_urls) && p.media_urls.length > 0 ? p.media_urls : p.media_url ? [p.media_url] : [],
    views_count: p.views_count,
    likes_count: Math.max(uniqueLikedIds.length, p.likes_count || 0),
    comments_count: Array.isArray(p.comments) ? p.comments.length : p.comments_count || 0,
    shares_count: p.shares_count,
    is_public_broadcast: p.is_public_broadcast,
    liked_by_me: viewerId ? uniqueLikedIds.includes(viewerId) : false,
    saved_by_me: viewerId ? p.saved_by.includes(viewerId) : false,
    viewed_by_me: viewerId ? Array.isArray(p.viewed_by) && p.viewed_by.includes(viewerId) : false,
    media_available: p.media_url ? mediaFileExists(p.media_url) : true,
    likers,
    comments: p.comments,
    ads: postAds,
    source_type: p.source_type,
    source_id: p.source_id,
    source_name: sourceName,
    source_avatar: sourceAvatar,
    source_privacy: sourcePrivacy,
    created_at: p.created_at,
  };
}

function hydrateGroup(g: StoredGroup, viewerId: string) {
  const memberPreviews = g.members.slice(0, 7).map((uid) => {
    const u = db.users.find((x) => x.id === uid);
    return {
      id: uid,
      full_name: u?.full_name || 'Member',
      avatar_url: u?.avatar_url || '',
    };
  });
  return {
    id: g.id,
    owner_id: g.owner_id,
    owner_name: db.users.find((u) => u.id === g.owner_id)?.full_name || 'Creator',
    name: g.name,
    icon_url: g.icon_url || '',
    cover_url: g.cover_url || '',
    description: g.description,
    bio: g.bio || '',
    privacy: g.privacy,
    members_count: g.members.length,
    member_previews: memberPreviews,
    joined_by_me: g.members.includes(viewerId),
    is_blocked: g.is_blocked,
    posts: (g.posts || [])
      .slice()
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((p) => {
        const author = db.users.find((u) => u.id === p.author_id);
        return {
          ...p,
          author_name: p.is_anonymous ? 'Anonymous member' : p.author_name || author?.full_name || 'Member',
          author_avatar: p.is_anonymous ? '' : author?.avatar_url || p.author_avatar || '',
          media_type: p.media_type || 'text',
          media_url: p.media_url || null,
          poll_options: Array.isArray(p.poll_options) ? p.poll_options : [],
        };
      }),
    created_at: g.created_at,
  };
}

function hydrateChannel(c: StoredChannel, viewerId: string) {
  const owner = db.users.find((u) => u.id === c.owner_id);
  return {
    id: c.id,
    owner_id: c.owner_id,
    owner_name: owner?.full_name || 'Creator',
    owner_verified: Boolean(owner?.is_verified),
    name: c.name,
    icon_url: c.icon_url || '',
    cover_url: c.cover_url || '',
    bio: c.bio || '',
    categories: c.categories,
    admin_ids: c.admin_ids,
    admin_names: c.admin_ids.map((id) => db.users.find((u) => u.id === id)?.full_name || 'Admin'),
    followers_count: c.followers.length,
    monthly_revenue_usd: Number(((c.followers.length / 1000) * 10).toFixed(2)),
    is_following: c.followers.includes(viewerId),
    is_blocked: c.is_blocked,
    posts: (c.posts || [])
      .slice()
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((p) => ({
        ...p,
        media_type: p.media_type || (p.media_url ? 'photo' : 'text'),
      })),
    created_at: c.created_at,
  };
}

function cleanEnv(value: string | undefined): string {
  return (value || '').trim().replace(/^['"]|['"]$/g, '').trim();
}

function getBrevoConfig() {
  const apiKey = cleanEnv(process.env.BREVO_API_KEY);
  const senderEmail =
    cleanEnv(process.env.BREVO_SENDER_EMAIL) ||
    cleanEnv(process.env.BREVO_EMAIL) ||
    cleanEnv(process.env.FALLBACK_NOREPLY_EMAIL) ||
    'hash3mediamail@gmail.com';
  const fallbackEmail =
    cleanEnv(process.env.FALLBACK_NOREPLY_EMAIL) || senderEmail;
  return { apiKey, senderEmail, fallbackEmail };
}

function getSupabaseServerConfig() {
  const url = cleanEnv(process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL);
  const key = cleanEnv(
    process.env.VITE_SUPABASE_PUBLISHABLE_OR_ANON_KEY ||
      process.env.VITE_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      process.env.SUPABASE_ANON_KEY
  );
  const valid =
    Boolean(url && key && url.startsWith('https://') && !url.includes('YOUR_PROJECT'));
  return { url, key, valid };
}

async function sendOtpEmail(
  email: string,
  code: string,
  purpose: 'register' | 'reset' = 'register'
): Promise<{ provider: 'brevo' | 'fallback_noreply'; delivered: boolean; error?: string }> {
  const today = todayKey();
  const brevoSentToday = db.otp_email_logs.filter(
    (l) => l.sent_date === today && l.provider === 'brevo'
  ).length;
  const { apiKey: brevoKey, senderEmail } = getBrevoConfig();
  const appBase = cleanEnv(process.env.APP_URL) || 'https://hash3media.ai.studio';
  const heading = purpose === 'reset' ? 'Reset your password' : 'Verify your email address';
  const intro =
    purpose === 'reset'
      ? 'Enter this 6-digit OTP code to reset your Hash3 Media account password:'
      : 'Enter this 6-digit verification code to finish creating your Hash3 Media account:';
  const subject =
    purpose === 'reset'
      ? `${code} is your Hash3 Media password reset code`
      : `${code} is your Hash3 Media verification code`;
  const html = `
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;border:1px solid #E4E6EB;border-radius:12px;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">
        <img src="${appBase}/icon-512.svg" alt="Hash3 Media" width="36" height="36" style="border-radius:8px;" />
        <strong style="font-size:18px;color:#1877F2;">Hash3 Media</strong>
      </div>
      <h2 style="margin:0 0 8px;color:#050505;font-size:20px;">${heading}</h2>
      <p style="margin:0 0 16px;color:#65676B;font-size:14px;">${intro}</p>
      <div style="font-size:32px;font-weight:700;letter-spacing:8px;color:#1877F2;background:#E7F3FF;padding:16px;border-radius:10px;text-align:center;">${code}</div>
      <p style="margin:16px 0 0;color:#65676B;font-size:12px;">Sent by Hash3 Media (${senderEmail}). This code expires in 10 minutes.</p>
    </div>
  `;

  if (!brevoKey) {
    return {
      provider: 'fallback_noreply',
      delivered: false,
      error: 'BREVO_API_KEY is not available in the server environment yet.',
    };
  }

  if (brevoKey.startsWith('xsmtpsib-')) {
    return {
      provider: 'fallback_noreply',
      delivered: false,
      error:
        'You pasted a Brevo SMTP key (xsmtpsib-...). Please use a Brevo API v3 key (xkeysib-...) instead.',
    };
  }

  if (!senderEmail.includes('@')) {
    return {
      provider: 'fallback_noreply',
      delivered: false,
      error: 'BREVO_SENDER_EMAIL must be a valid verified email address in your Brevo account.',
    };
  }

  if (brevoSentToday < BREVO_DAILY_CAP) {
    try {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': brevoKey,
          accept: 'application/json',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          sender: { name: 'Hash3 Media', email: senderEmail },
          to: [{ email }],
          subject,
          htmlContent: html,
        }),
      });
      if (resp.ok) {
        return { provider: 'brevo', delivered: true };
      }
      const errBody = (await resp.json().catch(() => ({}))) as {
        message?: string;
        code?: string;
      };
      const reason = errBody.message || errBody.code || `HTTP ${resp.status}`;
      console.error(`[Hash3 Media Brevo error] (${resp.status}): ${reason}`);
      return {
        provider: 'fallback_noreply',
        delivered: false,
        error: `Brevo rejected email (${resp.status}): ${reason}`,
      };
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Network error';
      console.error(`[Hash3 Media Brevo error]: ${reason}`);
      return {
        provider: 'fallback_noreply',
        delivered: false,
        error: `Could not reach Brevo API: ${reason}`,
      };
    }
  }

  // Fallback noreply sender branded as Hash3 Media with App Icon
  console.log(`[Hash3 Media noreply fallback <${senderEmail}>] OTP email queued for ${email}`);
  return { provider: 'fallback_noreply', delivered: false };
}

function syncSourcePostsToFeed() {
  let changed = false;
  const existingSourceIds = new Set(
    db.posts.map((p) => p.source_post_id).filter((id): id is string => Boolean(id))
  );
  for (const ch of db.channels) {
    if (ch.is_blocked) continue;
    for (const cp of ch.posts || []) {
      if (existingSourceIds.has(cp.id)) continue;
      db.posts.push({
        id: crypto.randomUUID(),
        author_id: cp.author_id,
        feed_type: 'home',
        media_type: cp.media_type === 'reel' ? 'video' : cp.media_type || (cp.media_url ? 'photo' : 'text'),
        visibility: 'public',
        caption: cp.body || '',
        media_url: cp.media_url || null,
        views_count: 0,
        likes_count: 0,
        comments_count: 0,
        shares_count: 0,
        is_public_broadcast: true,
        liked_by: [],
        saved_by: [],
        comments: [],
        source_type: 'channel',
        source_id: ch.id,
        source_post_id: cp.id,
        created_at: cp.created_at,
      });
      existingSourceIds.add(cp.id);
      changed = true;
    }
  }
  for (const g of db.groups) {
    if (g.is_blocked) continue;
    for (const gp of g.posts || []) {
      if (existingSourceIds.has(gp.id)) continue;
      const pollText =
        Array.isArray(gp.poll_options) && gp.poll_options.length >= 2
          ? `\n\nPoll: ${gp.poll_options.map((o) => o.text).join(' · ')}`
          : '';
      const feelingText = gp.feeling ? `Feeling ${gp.feeling}\n` : '';
      db.posts.push({
        id: crypto.randomUUID(),
        author_id: gp.author_id,
        feed_type: 'home',
        media_type: gp.media_type || (gp.media_url ? 'photo' : 'text'),
        visibility: 'public',
        caption: `${feelingText}${gp.body || ''}${pollText}`.trim(),
        media_url: gp.media_url || null,
        views_count: 0,
        likes_count: 0,
        comments_count: 0,
        shares_count: 0,
        is_public_broadcast: g.privacy === 'public',
        liked_by: [],
        saved_by: [],
        comments: [],
        source_type: 'group',
        source_id: g.id,
        source_post_id: gp.id,
        is_anonymous: Boolean(gp.is_anonymous),
        created_at: gp.created_at,
      });
      existingSourceIds.add(gp.id);
      changed = true;
    }
  }
  if (changed) saveDb();
}

function hasRemoteMediaFallback(): boolean {
  const sbUrl = cleanEnv(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL).replace(/\/+$/, '');
  const sbKey = cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY);
  if (sbUrl.startsWith('https://') && sbKey && !sbUrl.includes('YOUR_PROJECT')) return true;
  const remoteOrigin = cleanEnv(process.env.PUBLIC_MEDIA_BASE_URL).replace(/\/+$/, '');
  return Boolean(remoteOrigin);
}

function isMediaAvailableForFeed(mediaUrl?: string | null): boolean {
  if (!mediaUrl || typeof mediaUrl !== 'string') return true;
  const trimmed = mediaUrl.trim();
  if (!trimmed.startsWith('/media/')) return true;
  if (mediaFileExists(trimmed)) return true;
  return hasRemoteMediaFallback();
}

function pruneBrokenMediaPosts() {
  if (hasRemoteMediaFallback()) return;
  let removedPosts = 0;
  let removedStatuses = 0;
  let removedCommunity = 0;

  const beforePosts = db.posts.length;
  db.posts = db.posts.filter((p) => {
    if (p.media_url && !isMediaAvailableForFeed(p.media_url)) return false;
    if (Array.isArray(p.media_urls) && p.media_urls.length > 0) {
      const validUrls = p.media_urls.filter((u) => isMediaAvailableForFeed(u));
      if (validUrls.length === 0 && !p.caption?.trim()) return false;
      p.media_urls = validUrls;
      if (!p.media_url && validUrls.length > 0) p.media_url = validUrls[0];
    }
    return true;
  });
  removedPosts = beforePosts - db.posts.length;

  const beforeStatuses = db.statuses.length;
  db.statuses = db.statuses.filter((s) => !s.media_url || isMediaAvailableForFeed(s.media_url));
  removedStatuses = beforeStatuses - db.statuses.length;

  for (const group of db.groups || []) {
    if (Array.isArray(group.posts)) {
      const before = group.posts.length;
      group.posts = group.posts.filter((p) => !p.media_url || isMediaAvailableForFeed(p.media_url));
      removedCommunity += before - group.posts.length;
    }
  }
  for (const ch of db.channels || []) {
    if (Array.isArray(ch.posts)) {
      const before = ch.posts.length;
      ch.posts = ch.posts.filter((p) => !p.media_url || isMediaAvailableForFeed(p.media_url));
      removedCommunity += before - ch.posts.length;
    }
  }

  if (removedPosts > 0 || removedStatuses > 0 || removedCommunity > 0) {
    console.log(
      `[Media Cleanup] Removed ${removedPosts} broken post(s), ${removedStatuses} broken status(es), ${removedCommunity} broken community post(s).`
    );
    saveDb();
  }
  return { removedPosts, removedStatuses, removedCommunity };
}

async function startServer() {
  await ensureSupabaseBuckets();
  await loadDbFromSupabase();
  ensureSeededTestAccounts();
  pruneBrokenMediaPosts();
  syncSourcePostsToFeed();
  if (supabaseLiveStatus.live_verified) {
    await syncDbToSupabaseNow();
  }
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const allowedExact = new Set([
      'https://localhost',
      'http://localhost',
      'capacitor://localhost',
      'ionic://localhost',
      'https://hash3media.ai.studio',
    ]);
    const isAllowed =
      !origin ||
      allowedExact.has(origin) ||
      /^https:\/\/[a-z0-9.-]+\.(ai\.studio|run\.app)$/i.test(origin) ||
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
    if (origin && isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Requested-With, Range, X-Upload-Kind, X-File-Name'
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length');
    if (req.method === 'OPTIONS') {
      res.sendStatus(204);
      return;
    }
    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws' });
  const wsClients = new Map<string, Set<WebSocket>>();

  function emitToUser(userId: string, event: string, payload: unknown) {
    const sockets = wsClients.get(userId);
    if (!sockets) return;
    const msg = JSON.stringify({ event, payload });
    for (const sock of sockets) {
      if (sock.readyState === WebSocket.OPEN) sock.send(msg);
    }
  }

  function broadcastAll(event: string, payload: unknown) {
    const msg = JSON.stringify({ event, payload });
    for (const sockets of wsClients.values()) {
      for (const sock of sockets) {
        if (sock.readyState === WebSocket.OPEN) sock.send(msg);
      }
    }
  }

  // Server-authoritative active WhatsApp-style group call rooms
  interface ActiveGroupCallRoom {
    group_id: string;
    mode: 'audio' | 'video';
    started_by: string;
    started_at: string;
    participants: Map<string, { user_id: string; full_name: string; avatar_url: string }>;
  }
  const activeGroupCalls = new Map<string, ActiveGroupCallRoom>();

  function serializeGroupCall(groupId: string) {
    const room = activeGroupCalls.get(groupId);
    if (!room || room.participants.size === 0) return null;
    return {
      group_id: room.group_id,
      mode: room.mode,
      started_by: room.started_by,
      started_at: room.started_at,
      participants: Array.from(room.participants.values()),
    };
  }

  function hydrateChatGroup(g: DatabaseState['chat_groups'][number]) {
    const members = g.member_ids
      .map((id) => db.users.find((u) => u.id === id))
      .filter((u): u is StoredUser => Boolean(u))
      .map((u) => ({
        id: u.id,
        full_name: u.full_name,
        username: u.username,
        avatar_url: u.avatar_url || '',
      }));
    const msgs = db.chat_group_messages
      .filter((m) => m.group_id === g.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    return {
      ...g,
      members,
      last_message: msgs[0] || null,
      active_call: serializeGroupCall(g.id),
    };
  }

  function broadcastToChatGroup(groupId: string, event: string, payload: unknown) {
    const grp = db.chat_groups.find((g) => g.id === groupId);
    if (!grp) return;
    for (const memberId of grp.member_ids) {
      emitToUser(memberId, event, payload);
    }
  }

  function removeUserFromGroupCall(groupId: string, userId: string) {
    const room = activeGroupCalls.get(groupId);
    if (!room || !room.participants.has(userId)) return;
    room.participants.delete(userId);
    if (room.participants.size === 0) {
      activeGroupCalls.delete(groupId);
    }
    broadcastToChatGroup(groupId, 'group_call:peer_left', {
      group_id: groupId,
      user_id: userId,
    });
    broadcastToChatGroup(groupId, 'group_call:updated', {
      group_id: groupId,
      active_call: serializeGroupCall(groupId),
    });
  }

  const CALL_EVENTS = new Set(['call:offer', 'call:answer', 'call:ice', 'call:hangup', 'call:reject']);
  const GROUP_CALL_EVENTS = new Set([
    'group_call:join',
    'group_call:leave',
    'group_call:offer',
    'group_call:answer',
    'group_call:ice',
  ]);
  const pendingGroupLeaveTimers = new Map<string, ReturnType<typeof setTimeout>>();

  function handleCallSignal(uid: string, event: string, payload: Record<string, unknown>) {
    const sender = db.users.find((u) => u.id === uid);

    if (CALL_EVENTS.has(event)) {
      const targetId = String(payload.to || '');
      if (!targetId || targetId === uid) return { delivered: false, reason: 'invalid_target' };
      const targetSockets = wsClients.get(targetId);
      if (event === 'call:offer' && (!targetSockets || targetSockets.size === 0)) {
        emitToUser(uid, 'call:offline', { to: targetId });
        return { delivered: false, reason: 'offline' };
      }
      emitToUser(targetId, event, {
        ...payload,
        from_id: uid,
        from_name: sender?.full_name || 'Hash3 Friend',
        from_avatar: sender?.avatar_url || '',
      });
      return { delivered: true };
    }

    if (GROUP_CALL_EVENTS.has(event)) {
      const groupId = String(payload.group_id || '');
      if (!groupId) return { delivered: false, reason: 'invalid_group' };
      const grp = db.chat_groups.find((g) => g.id === groupId);
      if (!grp || !grp.member_ids.includes(uid)) return { delivered: false, reason: 'forbidden' };

      if (event === 'group_call:join') {
        const leaveKey = `${groupId}:${uid}`;
        const existingLeave = pendingGroupLeaveTimers.get(leaveKey);
        if (existingLeave) {
          clearTimeout(existingLeave);
          pendingGroupLeaveTimers.delete(leaveKey);
        }

        const mode: 'audio' | 'video' = payload.mode === 'video' ? 'video' : 'audio';
        let room = activeGroupCalls.get(groupId);
        const isBrandNewCall = !room || room.participants.size === 0;
        if (!room) {
          room = {
            group_id: groupId,
            mode,
            started_by: uid,
            started_at: new Date().toISOString(),
            participants: new Map(),
          };
          activeGroupCalls.set(groupId, room);
        } else if (mode === 'video' && room.mode !== 'video') {
          room.mode = 'video';
        }
        const existingPeers = Array.from(room.participants.values()).filter(
          (p) => p.user_id !== uid
        );
        room.participants.set(uid, {
          user_id: uid,
          full_name: sender?.full_name || 'Member',
          avatar_url: sender?.avatar_url || '',
        });
        emitToUser(uid, 'group_call:participants', {
          group_id: groupId,
          mode: room.mode,
          participants: existingPeers,
        });
        broadcastToChatGroup(groupId, 'group_call:updated', {
          group_id: groupId,
          active_call: serializeGroupCall(groupId),
        });
        if (isBrandNewCall) {
          for (const memberId of grp.member_ids) {
            if (memberId === uid) continue;
            emitToUser(memberId, 'group_call:ring', {
              group_id: groupId,
              group_name: grp.name,
              group_avatar: grp.avatar_url || '',
              mode: room.mode,
              caller_id: uid,
              caller_name: sender?.full_name || 'Member',
              caller_avatar: sender?.avatar_url || '',
            });
          }
        }
        return { delivered: true, participants: existingPeers };
      }

      if (event === 'group_call:leave') {
        const leaveKey = `${groupId}:${uid}`;
        const existingLeave = pendingGroupLeaveTimers.get(leaveKey);
        if (existingLeave) {
          clearTimeout(existingLeave);
          pendingGroupLeaveTimers.delete(leaveKey);
        }
        removeUserFromGroupCall(groupId, uid);
        return { delivered: true };
      }

      // Forward targeted WebRTC offer/answer/ice inside the group call room
      const targetId = String(payload.to || '');
      if (!targetId || targetId === uid || !grp.member_ids.includes(targetId)) {
        return { delivered: false, reason: 'invalid_target' };
      }
      emitToUser(targetId, event, {
        ...payload,
        group_id: groupId,
        from_id: uid,
        from_name: sender?.full_name || 'Member',
        from_avatar: sender?.avatar_url || '',
      });
      return { delivered: true };
    }

    return { delivered: false, reason: 'unknown_event' };
  }

  wss.on('connection', (socket, req) => {
    try {
      const reqUrl = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
      const token = reqUrl.searchParams.get('token') || undefined;
      const uid = verifyToken(token);
      if (!uid) {
        socket.close(4401, 'Unauthorized');
        return;
      }
      if (!wsClients.has(uid)) wsClients.set(uid, new Set());
      wsClients.get(uid)!.add(socket);

      socket.on('message', (rawData) => {
        try {
          const parsed = JSON.parse(String(rawData || '{}')) as {
            event?: string;
            payload?: Record<string, unknown>;
          };
          if (parsed.event === 'ping') {
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ event: 'pong', ts: Date.now() }));
            }
            return;
          }
          if (!parsed.event || !parsed.payload) return;
          handleCallSignal(uid, parsed.event, parsed.payload);
        } catch {
          // Ignore malformed signaling packets
        }
      });

      socket.on('close', () => {
        wsClients.get(uid)?.delete(socket);
        if (wsClients.get(uid)?.size === 0) {
          wsClients.delete(uid);
          // Give mobile networks a 5-second grace period to reconnect before dropping group call membership
          for (const [groupId, room] of Array.from(activeGroupCalls.entries())) {
            if (room.participants.has(uid)) {
              const leaveKey = `${groupId}:${uid}`;
              if (pendingGroupLeaveTimers.has(leaveKey)) {
                clearTimeout(pendingGroupLeaveTimers.get(leaveKey)!);
              }
              const timer = setTimeout(() => {
                pendingGroupLeaveTimers.delete(leaveKey);
                if (!wsClients.has(uid) || wsClients.get(uid)!.size === 0) {
                  removeUserFromGroupCall(groupId, uid);
                }
              }, 5000);
              pendingGroupLeaveTimers.set(leaveKey, timer);
            }
          }
        }
      });
    } catch {
      socket.close(4400, 'Invalid request');
    }
  });

  // Safe static media serving with HTTP 206 byte-range streaming for smooth Android/iOS video & audio playback
  const MEDIA_CONTENT_TYPES: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.3gp': 'video/3gpp',
    '.3g2': 'video/3gpp2',
    '.mkv': 'video/x-matroska',
    '.avi': 'video/x-msvideo',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.f4v': 'video/x-f4v',
    '.mpeg': 'video/mpeg',
    '.mpg': 'video/mpeg',
    '.ts': 'video/mp2t',
    '.mts': 'video/mp2t',
    '.m2ts': 'video/mp2t',
    '.ogv': 'video/ogg',
    '.asf': 'video/x-ms-asf',
    '.vob': 'video/x-ms-vob',
    '.divx': 'video/divx',
    '.rm': 'application/vnd.rn-realmedia',
    '.rmvb': 'application/vnd.rn-realmedia-vbr',
    '.mxf': 'application/mxf',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.wav': 'audio/wav',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/ogg',
    '.aac': 'audio/aac',
    '.amr': 'audio/amr',
    '.flac': 'audio/flac',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
  };

  const DAILY_DEVICE_DATA_LIMIT_BYTES = 100 * 1024 * 1024; // 100 MB/day per device
  const MAX_MEDIA_CHUNK_BYTES = 1024 * 1024; // 1 MB max per open-ended video/audio Range request
  const STREAMING_MEDIA_EXTS = new Set([
    '.mp4', '.m4v', '.webm', '.mov', '.3gp', '.3g2', '.mkv', '.avi', '.wmv', '.flv', '.f4v',
    '.mpeg', '.mpg', '.ts', '.mts', '.m2ts', '.ogv', '.asf', '.vob', '.divx', '.rm', '.rmvb', '.mxf',
    '.mp3', '.m4a', '.wav', '.ogg', '.opus', '.aac', '.amr', '.flac',
  ]);
  let dailyMediaDate = todayKey();
  const dailyMediaBytesByDevice = new Map<string, number>();

  function getMediaDeviceKey(req: express.Request): string {
    const authUser = getAuthUser(req);
    if (authUser) return `u:${authUser.id}`;
    const rawDevice = String(req.headers['x-device-id'] || '').trim();
    if (rawDevice) return `d:${sha256(rawDevice).slice(0, 16)}`;
    const cookieTok = parseCookies(req)[SESSION_COOKIE_NAME] || '';
    if (cookieTok) return `c:${sha256(cookieTok).slice(0, 16)}`;
    const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    return `ip:${sha256(ip).slice(0, 16)}`;
  }

  function getDailyDeviceBytes(deviceKey: string): number {
    const today = todayKey();
    if (dailyMediaDate !== today) {
      dailyMediaDate = today;
      dailyMediaBytesByDevice.clear();
    }
    return dailyMediaBytesByDevice.get(deviceKey) || 0;
  }

  function addDailyDeviceBytes(deviceKey: string, bytes: number): number {
    const next = getDailyDeviceBytes(deviceKey) + Math.max(0, Math.floor(bytes));
    dailyMediaBytesByDevice.set(deviceKey, next);
    return next;
  }

  let supabaseBucketChecked = false;
  async function persistUploadedMedia(buf: Buffer, filename: string, mime: string): Promise<string> {
    const dest = path.resolve(UPLOAD_DIR, filename);
    try {
      if (dest.startsWith(UPLOAD_DIR + path.sep)) {
        fs.writeFileSync(dest, buf);
      }
    } catch {
      // Continue even if local filesystem is read-only
    }
    const sb = getSupabaseStorageConfig();
    if (!sb.enabled) {
      return `/media/${filename}`;
    }
    try {
      if (!supabaseBucketChecked) {
        supabaseBucketChecked = true;
        await fetch(`${sb.url}/storage/v1/bucket`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${sb.serviceKey}`,
            apikey: sb.serviceKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ id: sb.bucket, name: sb.bucket, public: true }),
        }).catch(() => {});
      }
      const uploadRes = await fetch(`${sb.url}/storage/v1/object/${encodeURIComponent(sb.bucket)}/${encodeURIComponent(filename)}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${sb.serviceKey}`,
          apikey: sb.serviceKey,
          'Content-Type': mime,
          'x-upsert': 'true',
        },
        body: new Uint8Array(buf),
      });
      if (uploadRes.ok) {
        return `${sb.url}/storage/v1/object/public/${encodeURIComponent(sb.bucket)}/${encodeURIComponent(filename)}`;
      }
    } catch {
      // Fallback to local /media URL if Supabase Storage is temporarily unreachable
    }
    return `/media/${filename}`;
  }

  function isAllowedUploadedMediaUrl(rawUrl: string): boolean {
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('/media/') && !trimmed.includes('..')) return true;
    const sb = getSupabaseStorageConfig();
    if (sb.enabled && trimmed.startsWith(`${sb.url}/storage/v1/object/public/`)) return true;
    const extraOrigin = cleanEnv(process.env.PUBLIC_MEDIA_BASE_URL).replace(/\/+$/, '');
    if (extraOrigin && trimmed.startsWith(`${extraOrigin}/media/`)) return true;
    return false;
  }

  app.get('/api/data-saver/status', requireAuth, (req, res) => {
    const deviceKey = getMediaDeviceKey(req);
    const usedBytes = getDailyDeviceBytes(deviceKey);
    const proxyConnected = Boolean(db.admin_settings.proxy_enabled);
    const usedMb = Number((usedBytes / (1024 * 1024)).toFixed(2));
    const remainingMb = Number((Math.max(0, DAILY_DEVICE_DATA_LIMIT_BYTES - usedBytes) / (1024 * 1024)).toFixed(2));
    res.json({
      proxy_connected: proxyConnected,
      daily_limit_mb: 100,
      used_mb: usedMb,
      remaining_mb: remainingMb,
      cap_reached: !proxyConnected && usedBytes >= DAILY_DEVICE_DATA_LIMIT_BYTES,
    });
  });

  app.get('/media/:filename', (req, res) => {
    const rawName = path.basename(req.params.filename || '');
    if (!/^[a-zA-Z0-9._-]+$/.test(rawName)) return res.status(400).json({ error: 'Invalid filename' });
    const resolved = resolveLocalMediaFile(rawName);
    if (!resolved) {
      const sb = getSupabaseStorageConfig();
      if (sb.enabled) {
        return res.redirect(302, `${sb.url}/storage/v1/object/public/${encodeURIComponent(sb.bucket)}/${encodeURIComponent(rawName)}`);
      }
      const remoteOrigin = cleanEnv(process.env.PUBLIC_MEDIA_BASE_URL).replace(/\/+$/, '');
      const currentHost = String(req.headers.host || '').toLowerCase();
      if (remoteOrigin && !remoteOrigin.toLowerCase().includes(currentHost)) {
        return res.redirect(302, `${remoteOrigin}/media/${encodeURIComponent(rawName)}`);
      }
      return res.status(404).json({ error: 'Media file unavailable on this server' });
    }

    const stat = fs.statSync(resolved);
    const ext = path.extname(rawName).toLowerCase();
    const isVoiceAudio = rawName.startsWith('aud_') || ['.mp3', '.m4a', '.wav', '.ogg', '.opus', '.aac', '.amr', '.flac'].includes(ext);
    const contentType =
      rawName.startsWith('aud_') && ext === '.webm'
        ? 'audio/webm'
        : MEDIA_CONTENT_TYPES[ext] || 'application/octet-stream';
    const isHeavyStream = STREAMING_MEDIA_EXTS.has(ext) && !(isVoiceAudio && stat.size <= 2 * 1024 * 1024);
    const proxyConnected = Boolean(db.admin_settings.proxy_enabled);
    const deviceKey = getMediaDeviceKey(req);
    const usedBytesBefore = getDailyDeviceBytes(deviceKey);

    res.setHeader('Content-Type', contentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Daily-MB-Limit', '100');
    res.setHeader('X-Daily-MB-Used', (usedBytesBefore / (1024 * 1024)).toFixed(2));

    // Enforce 100 MB/day per-device limit on large video/audio streams while Oxylabs/Bright Data is not connected
    if (isHeavyStream && !proxyConnected && usedBytesBefore >= DAILY_DEVICE_DATA_LIMIT_BYTES) {
      res.setHeader('X-Data-Cap-Reached', 'true');
      return res.status(429).json({
        error: 'Daily 100 MB data saver limit reached for this device. Resets tomorrow.',
      });
    }

    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (match) {
        const start = match[1] ? parseInt(match[1], 10) : 0;
        let end = match[2] ? Math.min(parseInt(match[2], 10), stat.size - 1) : stat.size - 1;
        // Clamp open-ended large video chunk requests to 2 MB when proxy is off for fast start + data savings
        const chunkCap = Math.max(MAX_MEDIA_CHUNK_BYTES, 2 * 1024 * 1024);
        if (isHeavyStream && !proxyConnected && !match[2] && end - start + 1 > chunkCap) {
          end = Math.min(stat.size - 1, start + chunkCap - 1);
        }
        if (!Number.isNaN(start) && !Number.isNaN(end) && start >= 0 && start <= end && start < stat.size) {
          const chunkLen = end - start + 1;
          const updatedBytes = addDailyDeviceBytes(deviceKey, chunkLen);
          res.setHeader('X-Daily-MB-Used', (updatedBytes / (1024 * 1024)).toFixed(2));
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
          res.setHeader('Content-Length', chunkLen);
          const stream = fs.createReadStream(resolved, { start, end });
          stream.on('error', () => {
            if (!res.headersSent) res.status(500).end();
            else res.end();
          });
          stream.pipe(res);
          return;
        }
        res.status(416);
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        return res.end();
      }
    }

    // Clamp initial non-Range large video request to first 2 MB chunk so playback starts in <= 1s
    const initialChunkCap = Math.max(MAX_MEDIA_CHUNK_BYTES, 2 * 1024 * 1024);
    if (isHeavyStream && !proxyConnected && stat.size > initialChunkCap) {
      const end = initialChunkCap - 1;
      const chunkLen = end + 1;
      const updatedBytes = addDailyDeviceBytes(deviceKey, chunkLen);
      res.setHeader('X-Daily-MB-Used', (updatedBytes / (1024 * 1024)).toFixed(2));
      res.status(206);
      res.setHeader('Content-Range', `bytes 0-${end}/${stat.size}`);
      res.setHeader('Content-Length', chunkLen);
      const stream = fs.createReadStream(resolved, { start: 0, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
      return;
    }

    const updatedBytes = addDailyDeviceBytes(deviceKey, stat.size);
    res.setHeader('X-Daily-MB-Used', (updatedBytes / (1024 * 1024)).toFixed(2));
    res.setHeader('Content-Length', stat.size);
    const stream = fs.createReadStream(resolved);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
  });

  function getAuthUser(req: express.Request): StoredUser | null {
    const header = req.headers.authorization || '';
    const bearer = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const cookieToken = parseCookies(req)[SESSION_COOKIE_NAME] || '';
    const rawToken = bearer || cookieToken;
    const payload = verifyTokenPayload(rawToken);
    if (!payload) return null;

    let user = db.users.find((u) => u.id === payload.uid) || null;
    if (!user && payload.em) {
      const lowerEmail = payload.em.toLowerCase();
      user = db.users.find((u) => u.email?.toLowerCase() === lowerEmail) || null;
    }
    if (!user && payload.un) {
      const lowerUser = payload.un.toLowerCase();
      user = db.users.find((u) => u.username.toLowerCase() === lowerUser) || null;
    }
    if (!user && payload.un) {
      // Rehydrate verified session user if Cloud Run recycled container storage
      const isAdmin = isSuperAdminIdentity(payload.em || null, payload.ph || null);
      const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
      const now = new Date().toISOString();
      user = {
        id: payload.uid,
        email: payload.em || null,
        phone: payload.ph || null,
        first_name: payload.fn || payload.nm?.split(/\s+/)[0] || payload.un,
        last_name: payload.ln || '',
        full_name: payload.nm || payload.un,
        gender: 'other',
        username: payload.un,
        avatar_url: payload.av || '',
        bio: '',
        role: isAdmin ? 'admin' : 'user',
        email_verified: true,
        password_salt: salt,
        password_hash: hash,
        referral_code: payload.rc || generateReferralCode(payload.un),
        referred_by: null,
        followers_count: 0,
        following_count: 0,
        is_verified: isAdmin || Boolean(payload.vr),
        verification_status: isAdmin || Boolean(payload.vr) ? 'verified' : 'unverified',
        verification_paid_at: isAdmin || Boolean(payload.vr) ? now : null,
        professional_mode: false,
        monetization_mode: null,
        is_blocked: false,
        vpn_minutes_used: 0,
        restricted_until: null,
        last_device_hash: 'restored',
        share_wifi_enabled: true,
        share_wifi_enabled_since: now,
        share_wifi_last_disabled_at: null,
        wifi_shared_mb: 0,
        monetization_balance_usd: 0,
        lifetime_earnings_usd: 0,
        created_at: now,
      };
      db.users.push(user);
      saveDb();
    }
    return user;
  }

  function requireAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    if (user.is_blocked) return res.status(403).json({ error: 'This account has been blocked by an administrator.' });
    if (user.restricted_until && new Date(user.restricted_until).getTime() > Date.now()) {
      return res.status(403).json({
        error: `Account temporarily restricted until ${new Date(user.restricted_until).toLocaleString()} due to VPN policy.`,
      });
    }
    (req as express.Request & { authUser?: StoredUser }).authUser = user;
    next();
  }

  function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Authentication required' });
    if (user.role !== 'admin' || !isSuperAdminIdentity(user.email, user.phone)) {
      return res.status(403).json({ error: 'Admin access is strictly locked to the super-admin account.' });
    }
    (req as express.Request & { authUser?: StoredUser }).authUser = user;
    next();
  }

  function paymentAvailabilityPayload() {
    const s = db.admin_settings;
    const monetizationOn = Boolean(s.monetization_enabled);
    const engagementOn = Boolean(monetizationOn && s.engagement_verification_enabled);
    return {
      monetization_enabled: monetizationOn,
      engagement_verification_enabled: engagementOn,
      paypal_enabled: Boolean(engagementOn && s.paypal_enabled && (s.paypal_client_id || process.env.PAYPAL_CLIENT_ID) && (s.paypal_secret || process.env.PAYPAL_SECRET)),
      paystack_enabled: Boolean(engagementOn && s.paystack_enabled && (s.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY)),
      flutterwave_enabled: Boolean(engagementOn && s.flutterwave_enabled && (s.flutterwave_secret_key || process.env.FLUTTERWAVE_SECRET_KEY)),
      crypto_enabled: Boolean(engagementOn && s.crypto_enabled && s.crypto_wallet_address?.trim()),
      crypto_wallet_address: engagementOn && s.crypto_enabled ? (s.crypto_wallet_address || '') : '',
      crypto_network: s.crypto_network || 'solana',
    };
  }

  function notifyAdminMilestoneIfReached() {
    if (db.users.length < db.admin_settings.proxy_threshold) return;
    if (db.admin_settings.milestone_1500_admin_notified) return;
    db.admin_settings.milestone_1500_admin_notified = true;
    const admins = db.users.filter((u) => u.role === 'admin' && isSuperAdminIdentity(u.email, u.phone));
    const now = new Date().toISOString();
    for (const adm of admins) {
      const n: StoredNotification = {
        id: crypto.randomUUID(),
        recipient_id: adm.id,
        sender_id: null,
        title: '1,500 Users Reached — Enable Monetization',
        body: 'Hash3 Media has reached 1,500 users. Open Admin Panel → Monetization & Payments to enable Monetization, configure PayPal, Flutterwave, Paystack, and Crypto, and toggle Engagement Verification.',
        is_broadcast: false,
        read_by: [],
        created_at: now,
      };
      db.notifications.push(n);
      emitToUser(adm.id, 'notification:new', n);
    }
    saveDb();
  }

  // ---- PUBLIC LEGAL PAGES (Google OAuth Branding / Public Access) ----
  function renderLegalPage(title: string, updated: string, bodyHtml: string) {
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title} — Hash3 Media</title>
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #F0F2F5; color: #0B1B3F; line-height: 1.6; }
    header { background: #1877F2; color: #fff; padding: 16px 20px; }
    header .wrap { max-width: 760px; margin: 0 auto; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    header a { color: #fff; text-decoration: none; font-weight: 700; font-size: 15px; }
    main { max-width: 760px; margin: 24px auto; padding: 0 16px 48px; }
    .card { background: #fff; border: 1px solid #E4E6EB; border-radius: 16px; padding: 28px 24px; }
    h1 { margin: 0 0 6px; font-size: 26px; color: #0B1B3F; }
    .meta { margin: 0 0 24px; font-size: 13px; color: #65676B; }
    h2 { margin: 24px 0 8px; font-size: 17px; color: #0B1B3F; }
    p, li { font-size: 14px; color: #334155; }
    ul { padding-left: 20px; margin: 8px 0; }
    a { color: #1877F2; }
    footer { text-align: center; font-size: 12px; color: #65676B; margin-top: 20px; }
    footer a { margin: 0 8px; }
  </style>
</head>
<body>
  <header>
    <div class="wrap">
      <a href="/">Hash3 Media</a>
      <a href="/">Open App</a>
    </div>
  </header>
  <main>
    <div class="card">
      <h1>${title}</h1>
      <p class="meta">Effective date: ${updated} · Hash3 Media</p>
      ${bodyHtml}
    </div>
    <footer>
      <a href="/">Home</a>
      <a href="/privacy">Privacy Policy</a>
      <a href="/terms">Terms of Service</a>
      <a href="https://t.me/hash3medialchannel" target="_blank" rel="noopener noreferrer">Telegram Support</a>
    </footer>
  </main>
</body>
</html>`;
  }

  app.get('/privacy', (_req, res) => {
    res.type('html').send(
      renderLegalPage(
        'Privacy Policy',
        'December 2026',
        `
        <p>Hash3 Media respects your privacy. This Privacy Policy explains what information we collect, how we use it, and the choices you have when using Hash3 Media.</p>
        <h2>1. Information We Collect</h2>
        <ul>
          <li><strong>Account Information:</strong> Your name, email address or phone number, username, gender, profile picture, cover photo, and bio.</li>
          <li><strong>Google Sign-In Data:</strong> When you sign in with Google, we receive your basic profile information (name, email address, and profile photo URL) to create or sign in to your Hash3 Media account.</li>
          <li><strong>Content You Share:</strong> Photos, videos, Reels, stories/statuses, captions, comments, likes, messages, and Groups or Channels you create or join.</li>
          <li><strong>Device & Security Data:</strong> Basic device identifiers to help keep your account signed in, enforce per-device account limits, and protect against abuse.</li>
        </ul>
        <h2>2. How We Use Your Information</h2>
        <ul>
          <li>To provide, maintain, and personalize Hash3 Media features (feeds, Reels, stories, messaging, Groups, Channels, and creator tools).</li>
          <li>To authenticate your account via email/password, OTP verification, or Google Sign-In.</li>
          <li>To notify you about likes, comments, friend requests, messages, and important service updates.</li>
          <li>To enforce community safety rules and prevent fraud or unauthorized access.</li>
        </ul>
        <h2>3. Sharing & Payments</h2>
        <p>We do not sell your personal information. When optional creator verification or payouts are enabled, payments are processed directly on official third-party payment providers (such as PayPal, Flutterwave, Paystack, or your crypto wallet). Hash3 Media does not store your ATM card numbers or banking passwords.</p>
        <h2>4. Data Retention & Account Controls</h2>
        <p>Your posts and profile remain active until you edit, delete, or request deletion of your account. Public posts are visible to all Hash3 Media users; Private posts are visible only to your followers.</p>
        <h2>5. Contact Us</h2>
        <p>If you have privacy questions or data deletion requests, email us at <a href="mailto:hash3mediasupport@gmail.com">hash3mediasupport@gmail.com</a> or reach our official Telegram channel <a href="https://t.me/hash3medialchannel">@hash3medialchannel</a>.</p>
        `
      )
    );
  });

  app.get('/terms', (_req, res) => {
    res.type('html').send(
      renderLegalPage(
        'Terms of Service',
        'December 2026',
        `
        <p>By creating an account or using Hash3 Media, you agree to the following Terms of Service and Community Rules.</p>
        <h2>1. Community Respect & Safety</h2>
        <p>Treat everyone on Hash3 Media with respect. Harassment, bullying, hate speech, threats, impersonation, and harmful content are strictly prohibited and may lead to account removal.</p>
        <h2>2. Authentic Content & Uploads</h2>
        <p>Share original photos, videos, Reels, stories, and updates that you have the right to post. Spam, scams, misleading content, and illegal material are not allowed.</p>
        <h2>3. Public and Private Posts</h2>
        <p>When creating a post, you control who can view it. Public posts are visible to everyone on Hash3 Media, while Private posts are visible only to your followers.</p>
        <h2>4. Account Responsibility</h2>
        <p>Keep your login details private and use accurate information on your profile. You are responsible for activity that happens on your account.</p>
        <h2>5. Groups & Channels</h2>
        <p>Group and Channel owners should maintain a safe and welcoming community. Members can report or block abusive content using the built-in menu options.</p>
        <h2>6. Monetization & Verification</h2>
        <p>Creator monetization and account verification features are available only when enabled by Hash3 Media administration and are subject to platform eligibility and anti-fraud review.</p>
        <h2>7. Fair Use Policy</h2>
        <p>Do not misuse Hash3 Media or attempt to disrupt other users' experience. Using a VPN or anonymizing tool to bypass platform rules is prohibited.</p>
        <h2>8. Reporting & Enforcement</h2>
        <p>If you see content or behavior that violates these terms, report it via Settings or directly on the post. Accounts that violate these terms may be suspended or removed.</p>
        <h2>9. Contact Us</h2>
        <p>Questions about these Terms can be sent to <a href="mailto:hash3mediasupport@gmail.com">hash3mediasupport@gmail.com</a> or <a href="https://t.me/hash3medialchannel">@hash3medialchannel</a>.</p>
        `
      )
    );
  });

  // ---- PUBLIC STATUS & SITE CONFIG ----
  app.get('/api/status', (_req, res) => {
    res.json({
      apk_download_url: db.admin_settings.apk_download_url || process.env.VITE_APK_DOWNLOAD_URL || '',
      verification_fee_ngn: db.admin_settings.verification_fee_ngn,
      min_withdrawal_usd: db.admin_settings.min_withdrawal_usd,
      monetization_enabled: Boolean(db.admin_settings.monetization_enabled),
      posts_cleared_at: db.admin_settings.posts_cleared_at || null,
      supabase_configured: supabaseLiveStatus.configured,
      supabase_live_verified: supabaseLiveStatus.live_verified,
      supabase_error: supabaseLiveStatus.error,
      supabase_last_synced_at: supabaseLiveStatus.last_synced_at,
      site_config: db.site_config,
    });
  });

  app.get('/api/site-config', (_req, res) => {
    res.json({ site_config: db.site_config });
  });

  // ---- VPN DETECTION & 24-HOUR RESTRICTION ----
  app.post('/api/security/vpn-check', async (req, res) => {
    const headerStr = [
      String(req.headers['via'] || ''),
      String(req.headers['x-proxy-id'] || ''),
      String(req.headers['forwarded'] || ''),
      String(req.headers['x-vpn-detected'] || ''),
    ].join(' ').toLowerCase();

    const minutesDelta = Math.max(0, Math.min(60, Number(req.body?.minutes_delta || 0)));
    let vpnDetected =
      Boolean(req.body?.simulated_vpn) ||
      headerStr.includes('vpn') ||
      headerStr.includes('proxy') ||
      headerStr.includes('tor') ||
      req.headers['x-vpn-detected'] === '1';

    // Optional external IP intelligence when VPN_CHECK_API_KEY is configured
    const vpnKey = process.env.VPN_CHECK_API_KEY?.trim();
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (!vpnDetected && vpnKey && clientIp && !clientIp.startsWith('127.') && clientIp !== '::1') {
      try {
        const ipRes = await fetch(`https://vpnapi.io/api/${encodeURIComponent(clientIp)}?key=${encodeURIComponent(vpnKey)}`);
        if (ipRes.ok) {
          const ipJson = (await ipRes.json()) as { security?: { vpn?: boolean; proxy?: boolean; tor?: boolean } };
          vpnDetected = Boolean(ipJson?.security?.vpn || ipJson?.security?.proxy || ipJson?.security?.tor);
        }
      } catch {
        // Ignore transient lookup failure
      }
    }

    const user = getAuthUser(req);
    let restrictedUntil: string | null = user?.restricted_until || null;
    let totalMinutes = user?.vpn_minutes_used || 0;

    if (user && vpnDetected) {
      totalMinutes = user.vpn_minutes_used + (minutesDelta || 1);
      user.vpn_minutes_used = totalMinutes;
      if (totalMinutes >= VPN_LIMIT_MINUTES) {
        restrictedUntil = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
        user.restricted_until = restrictedUntil;
      }
      saveDb();
    }

    res.json({
      vpn_detected: vpnDetected,
      warning_message: vpnDetected ? 'Using a VPN is not legal on Hash3 Media.' : '',
      vpn_minutes_used: totalMinutes,
      limit_minutes: VPN_LIMIT_MINUTES,
      restricted_until: restrictedUntil,
    });
  });

  // ---- OTP EMAIL (BREVO 295/DAY CAP + NOREPLY FALLBACK) ----
  app.post('/api/auth/send-otp', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email.includes('@')) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (db.users.some((u) => u.email?.toLowerCase() === email)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const { provider, delivered, error: deliveryError } = await sendOtpEmail(email, code);
    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    db.otp_email_logs.push({
      id: crypto.randomUUID(),
      email,
      code_hash: sha256(`${email}::${code}`),
      purpose: 'register',
      provider,
      sent_date: todayKey(),
      expires_at: expiresAt,
      verified: false,
      created_at: now,
    });
    saveDb();

    const brevoToday = db.otp_email_logs.filter(
      (l) => l.sent_date === todayKey() && l.provider === 'brevo'
    ).length;

    res.json({
      sent: true,
      delivered,
      provider,
      brevo_sent_today: brevoToday,
      daily_cap: BREVO_DAILY_CAP,
      ...(delivered
        ? {}
        : {
            preview_hint:
              deliveryError || 'Email delivery requires BREVO_API_KEY in server Secrets.',
          }),
    });
  });

  app.post('/api/auth/verify-otp', (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const code = String(req.body?.code || '').trim();
    if (!email || code.length !== 6) return res.status(400).json({ error: 'Enter the 6-digit OTP code.' });

    const expectedHash = sha256(`${email}::${code}`);
    const latest = db.otp_email_logs
      .filter(
        (l) =>
          l.email === email &&
          (!l.purpose || l.purpose === 'register') &&
          !l.verified &&
          new Date(l.expires_at).getTime() > Date.now()
      )
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];

    if (!latest || latest.code_hash !== expectedHash) {
      return res.status(400).json({ error: 'Invalid or expired OTP code.' });
    }
    latest.verified = true;
    saveDb();
    res.json({ verified: true });
  });

  // ---- AUTH: REGISTER (EMAIL+OTP OR PHONE+232 COUNTRY CODE, MAX 5 ACCOUNTS/DEVICE) ----
  app.post('/api/auth/register', (req, res) => {
    const {
      method,
      email,
      phone,
      first_name,
      last_name,
      gender,
      username,
      password,
      referral_code,
      device_id,
    } = req.body || {};

    if (!first_name?.trim() || !last_name?.trim() || !username?.trim() || !password || password.length < 6) {
      return res.status(400).json({ error: 'All fields are required and password must be at least 6 characters.' });
    }

    const deviceHash = getDeviceHash(req, device_id);
    const deviceCount = countRegularDeviceAccounts(deviceHash);
    if (deviceCount >= MAX_ACCOUNTS_PER_DEVICE) {
      return res.status(403).json({
        error: `Device limit reached: a maximum of ${MAX_ACCOUNTS_PER_DEVICE} regular accounts are allowed per phone/device.`,
      });
    }

    const cleanEmail = method === 'email' ? String(email || '').trim().toLowerCase() : null;
    const cleanPhone = method === 'phone' ? String(phone || '').replace(/[^0-9+]/g, '') : null;

    if (method === 'email') {
      if (!cleanEmail?.includes('@')) return res.status(400).json({ error: 'Enter a valid email address.' });
      const hasVerifiedOtp = db.otp_email_logs.some(
        (l) => l.email === cleanEmail && l.verified
      );
      const { apiKey: brevoKey } = getBrevoConfig();
      if (!hasVerifiedOtp && brevoKey && !brevoKey.startsWith('xsmtpsib-')) {
        const latestDelivered = db.otp_email_logs.some(
          (l) => l.email === cleanEmail && l.provider === 'brevo'
        );
        if (latestDelivered) {
          return res.status(400).json({ error: 'Please verify your 6-digit email OTP code first.' });
        }
      }
    }
    if (method === 'phone' && (!cleanPhone || cleanPhone.replace(/[^0-9]/g, '').length < 8)) {
      return res.status(400).json({ error: 'Enter a valid phone number with country code.' });
    }

    const cleanUsername = String(username).trim().toLowerCase().replace(/[^a-z0-9._]/g, '');
    if (cleanUsername.length < 3) return res.status(400).json({ error: 'Username must be at least 3 characters.' });

    if (cleanEmail && db.users.some((u) => u.email?.toLowerCase() === cleanEmail)) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }
    if (cleanPhone && db.users.some((u) => u.phone?.replace(/[^0-9]/g, '') === cleanPhone.replace(/[^0-9]/g, ''))) {
      return res.status(409).json({ error: 'An account with this phone number already exists.' });
    }
    if (db.users.some((u) => u.username === cleanUsername)) {
      return res.status(409).json({ error: 'Username is already taken.' });
    }

    const { salt, hash } = hashPassword(String(password));
    const isAdmin = isSuperAdminIdentity(cleanEmail, cleanPhone);
    const validGender = gender === 'female' || gender === 'other' ? gender : 'male';

    let referrer: StoredUser | undefined;
    if (referral_code && typeof referral_code === 'string') {
      const code = referral_code.trim().toUpperCase();
      referrer = db.users.find((u) => u.referral_code.toUpperCase() === code);
    }

    const now = new Date().toISOString();
    const user: StoredUser = {
      id: crypto.randomUUID(),
      email: cleanEmail,
      phone: cleanPhone,
      first_name: String(first_name).trim(),
      last_name: String(last_name).trim(),
      full_name: `${String(first_name).trim()} ${String(last_name).trim()}`,
      gender: validGender,
      username: cleanUsername,
      avatar_url: '',
      bio: '',
      role: isAdmin ? 'admin' : 'user',
      email_verified: method === 'email',
      password_salt: salt,
      password_hash: hash,
      referral_code: generateReferralCode(cleanUsername),
      referred_by: referrer?.id || null,
      followers_count: 0,
      following_count: 0,
      is_verified: isAdmin,
      verification_status: isAdmin ? 'verified' : 'unverified',
      verification_paid_at: isAdmin ? now : null,
      professional_mode: false,
      monetization_mode: null,
      is_blocked: false,
      vpn_minutes_used: 0,
      restricted_until: null,
      last_device_hash: deviceHash,
      share_wifi_enabled: true,
      share_wifi_enabled_since: now,
      share_wifi_last_disabled_at: null,
      wifi_shared_mb: 0,
      monetization_balance_usd: 0,
      lifetime_earnings_usd: 0,
      created_at: now,
    };

    db.users.push(user);
    db.device_accounts.push({ device_hash: deviceHash, user_id: user.id, created_at: now });

    if (referrer) {
      referrer.followers_count += 1;
      db.referrals.push({
        id: crypto.randomUUID(),
        referrer_id: referrer.id,
        referred_id: user.id,
        follower_credit_given: 1,
        commission_rate: 0.3,
        total_commission_usd: 0,
        created_at: now,
      });
    }

    saveDb();
    notifyAdminMilestoneIfReached();
    const token = signToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({ token, user: publicProfile(user) });
  });

  // ---- AUTH: GOOGLE SIGN-IN (VERIFIED FIREBASE ID TOKEN) ----
  app.post('/api/auth/google', async (req, res) => {
    const idToken = String(req.body?.id_token || '').trim();
    const referralCode = String(req.body?.referral_code || '').trim();
    const deviceId = req.body?.device_id;

    if (!idToken) {
      return res.status(400).json({ error: 'Missing Google sign-in token.' });
    }

    try {
      let decoded: {
        email?: string;
        email_verified?: boolean;
        name?: string;
        picture?: string;
      } | null = null;

      if (firebaseAdminAuth) {
        try {
          decoded = await firebaseAdminAuth.verifyIdToken(idToken);
        } catch {
          decoded = null;
        }
      }

      // Fallback: verify raw Google Credential Manager ID token (used by native Android APK picker)
      if (!decoded) {
        const infoRes = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`
        );
        if (infoRes.ok) {
          const info = (await infoRes.json()) as {
            aud?: string;
            email?: string;
            email_verified?: string | boolean;
            name?: string;
            picture?: string;
            exp?: string;
          };
          const expSec = Number(info.exp || 0);
          const audValid = !firebaseOAuthClientId || info.aud === firebaseOAuthClientId;
          const notExpired = expSec * 1000 > Date.now();
          if (audValid && notExpired && info.email) {
            decoded = {
              email: info.email,
              email_verified: info.email_verified === true || info.email_verified === 'true',
              name: info.name,
              picture: info.picture,
            };
          }
        }
      }

      if (!decoded) {
        return res.status(401).json({ error: 'Could not verify Google sign-in token.' });
      }
      const email = decoded.email?.trim().toLowerCase() || '';
      if (!email || !decoded.email_verified) {
        return res.status(403).json({ error: 'A verified Google email address is required.' });
      }

      const existingUser = db.users.find((u) => u.email?.toLowerCase() === email);
      if (existingUser) {
        if (existingUser.is_blocked) {
          return res.status(403).json({ error: 'Your account has been suspended by an administrator.' });
        }
        existingUser.email_verified = true;
        if (!existingUser.avatar_url && decoded.picture) {
          existingUser.avatar_url = decoded.picture;
        }
        saveDb();
        if (existingUser.totp_enabled && existingUser.totp_secret) {
          const challengeToken = signScopedToken({
            uid: existingUser.id,
            purpose: '2fa',
            exp: Date.now() + 5 * 60 * 1000,
          });
          return res.json({
            requires_2fa: true,
            challenge_token: challengeToken,
            user_hint: {
              full_name: existingUser.full_name,
              username: existingUser.username,
              avatar_url: existingUser.avatar_url,
            },
          });
        }
        const token = signToken(existingUser);
        setSessionCookie(req, res, token);
        return res.json({ token, user: publicProfile(existingUser), is_new: false });
      }

      const deviceHash = getDeviceHash(req, deviceId);
      const deviceCount = countRegularDeviceAccounts(deviceHash);
      if (deviceCount >= MAX_ACCOUNTS_PER_DEVICE) {
        return res.status(403).json({
          error: `Device limit reached: a maximum of ${MAX_ACCOUNTS_PER_DEVICE} regular accounts are allowed per phone/device.`,
        });
      }

      const fullName = (decoded.name || email.split('@')[0] || 'Hash3 Member').trim();
      const parts = fullName.split(/\s+/);
      const firstName = parts[0] || 'Hash3';
      const lastName = parts.slice(1).join(' ') || 'Member';
      const baseUsername = email.split('@')[0].toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 18) || 'member';
      let cleanUsername = baseUsername.length >= 3 ? baseUsername : `${baseUsername}_h3`;
      let suffix = 1;
      while (db.users.some((u) => u.username.toLowerCase() === cleanUsername)) {
        cleanUsername = `${baseUsername}${suffix++}`;
      }

      const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
      const isAdmin = isSuperAdminIdentity(email, null);
      const now = new Date().toISOString();

      const referrer = referralCode
        ? db.users.find((u) => u.referral_code.toUpperCase() === referralCode.toUpperCase())
        : undefined;

      const user: StoredUser = {
        id: crypto.randomUUID(),
        email,
        phone: null,
        first_name: firstName,
        last_name: lastName,
        full_name: fullName,
        gender: 'other',
        username: cleanUsername,
        avatar_url: decoded.picture || '',
        bio: '',
        role: isAdmin ? 'admin' : 'user',
        email_verified: true,
        password_salt: salt,
        password_hash: hash,
        referral_code: generateReferralCode(cleanUsername),
        referred_by: referrer?.id || null,
        followers_count: 0,
        following_count: 0,
        is_verified: isAdmin,
        verification_status: isAdmin ? 'verified' : 'unverified',
        verification_paid_at: isAdmin ? now : null,
        professional_mode: false,
        monetization_mode: null,
        is_blocked: false,
        vpn_minutes_used: 0,
        restricted_until: null,
        last_device_hash: deviceHash,
        share_wifi_enabled: true,
        share_wifi_enabled_since: now,
        share_wifi_last_disabled_at: null,
        wifi_shared_mb: 0,
        monetization_balance_usd: 0,
        lifetime_earnings_usd: 0,
        created_at: now,
      };

      db.users.push(user);
      db.device_accounts.push({ device_hash: deviceHash, user_id: user.id, created_at: now });
      if (referrer) {
        referrer.followers_count += 1;
        db.referrals.push({
          id: crypto.randomUUID(),
          referrer_id: referrer.id,
          referred_id: user.id,
          follower_credit_given: 1,
          commission_rate: 0.3,
          total_commission_usd: 0,
          created_at: now,
        });
      }
      saveDb();
      notifyAdminMilestoneIfReached();
      const token = signToken(user);
      setSessionCookie(req, res, token);
      return res.status(201).json({ token, user: publicProfile(user), is_new: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in verification failed.';
      return res.status(401).json({ error: msg });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    const { identifier, password } = req.body || {};
    if (!identifier || !password) return res.status(400).json({ error: 'Enter your login details and password.' });
    const raw = String(identifier).trim();
    const lower = raw.toLowerCase();
    const digits = raw.replace(/[^0-9]/g, '');

    const user = db.users.find(
      (u) =>
        (u.email && u.email.toLowerCase() === lower) ||
        u.username.trim().toLowerCase() === lower ||
        (digits.length >= 8 && u.phone && u.phone.replace(/[^0-9]/g, '') === digits)
    );
    if (!user || !verifyPassword(String(password), user.password_salt, user.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    if (user.is_blocked) return res.status(403).json({ error: 'This account has been blocked.' });
    if (user.restricted_until && new Date(user.restricted_until).getTime() > Date.now()) {
      return res.status(403).json({
        error: `Account restricted for 24h until ${new Date(user.restricted_until).toLocaleString()} (VPN policy).`,
      });
    }
    user.role = isSuperAdminIdentity(user.email, user.phone) ? 'admin' : 'user';
    saveDb();
    if (user.totp_enabled && user.totp_secret) {
      const challengeToken = signScopedToken({
        uid: user.id,
        purpose: '2fa',
        exp: Date.now() + 5 * 60 * 1000,
      });
      return res.json({
        requires_2fa: true,
        challenge_token: challengeToken,
        user_hint: {
          full_name: user.full_name,
          username: user.username,
          avatar_url: user.avatar_url,
        },
      });
    }
    const token = signToken(user);
    setSessionCookie(req, res, token);
    res.json({ token, user: publicProfile(user) });
  });

  app.post('/api/auth/verify-2fa', (req, res) => {
    const { challenge_token, code } = req.body || {};
    const parsed = verifyScopedToken(String(challenge_token || ''), '2fa');
    if (!parsed) {
      return res.status(401).json({ error: 'Verification session expired. Please log in again.' });
    }
    const user = db.users.find((u) => u.id === parsed.uid);
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    if (user.is_blocked) return res.status(403).json({ error: 'This account has been blocked.' });
    if (!user.totp_enabled || !user.totp_secret) {
      return res.status(400).json({ error: 'Authenticator is not enabled for this account.' });
    }
    if (!verifyTotpCode(user.totp_secret, String(code || ''))) {
      return res.status(401).json({ error: 'Invalid authenticator code. Check your authenticator app and try again.' });
    }
    const token = signToken(user);
    setSessionCookie(req, res, token);
    res.json({ token, user: publicProfile(user) });
  });

  // ---- FORGOT PASSWORD (EMAIL OTP OR PHONE IDENTITY VERIFICATION) ----
  function findUserForRecovery(identifier: string): StoredUser | undefined {
    const raw = String(identifier || '').trim();
    const lower = raw.toLowerCase();
    const digits = raw.replace(/[^0-9]/g, '');
    return db.users.find((u) => {
      if (u.email && u.email.toLowerCase() === lower) return true;
      if (digits.length >= 7 && u.phone) {
        const uDigits = u.phone.replace(/[^0-9]/g, '');
        if (uDigits === digits) return true;
        if (digits.length >= 9 && uDigits.endsWith(digits.slice(-9))) return true;
      }
      return false;
    });
  }

  async function verifyRecoveryAvatar(user: StoredUser, avatarDataUrl: string): Promise<boolean> {
    if (!user.avatar_url || !avatarDataUrl || !avatarDataUrl.startsWith('data:image/')) {
      return false;
    }
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(avatarDataUrl);
    if (!match) return false;
    const uploadedMime = match[1].toLowerCase();
    const uploadedB64 = match[2];
    const uploadedBuf = Buffer.from(uploadedB64, 'base64');
    if (uploadedBuf.length === 0 || uploadedBuf.length > 8 * 1024 * 1024) return false;

    let storedBuf: Buffer | null = null;
    let storedMime = 'image/jpeg';

    if (user.avatar_url.startsWith('/media/')) {
      const relName = path.basename(user.avatar_url);
      const resolved = path.resolve(UPLOAD_DIR, relName);
      if (resolved.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolved)) {
        storedBuf = fs.readFileSync(resolved);
        const ext = path.extname(resolved).toLowerCase();
        if (ext === '.png') storedMime = 'image/png';
        else if (ext === '.webp') storedMime = 'image/webp';
      }
    } else if (/^https:\/\//i.test(user.avatar_url)) {
      try {
        const imgResp = await fetch(user.avatar_url);
        if (imgResp.ok) {
          const arr = await imgResp.arrayBuffer();
          if (arr.byteLength > 0 && arr.byteLength <= 8 * 1024 * 1024) {
            storedBuf = Buffer.from(arr);
            storedMime = (imgResp.headers.get('content-type') || 'image/jpeg').split(';')[0];
          }
        }
      } catch {
        // Ignore remote avatar fetch failure
      }
    }

    if (!storedBuf) return false;
    if (crypto.createHash('sha256').update(uploadedBuf).digest('hex') === crypto.createHash('sha256').update(storedBuf).digest('hex')) {
      return true;
    }

    if (aiClient) {
      try {
        const response = await aiClient.models.generateContent({
          model: 'gemini-2.5-flash',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: 'Compare these two profile images carefully. Are they the same person or the same profile image? Answer strictly YES or NO.',
                },
                {
                  inlineData: { mimeType: storedMime, data: storedBuf.toString('base64') },
                },
                {
                  inlineData: { mimeType: uploadedMime, data: uploadedB64 },
                },
              ],
            },
          ],
        });
        const answer = (response.text || '').trim().toUpperCase();
        return answer.startsWith('YES');
      } catch {
        return false;
      }
    }
    return false;
  }

  app.post('/api/auth/forgot-password/start', async (req, res) => {
    const rawIdentifier = String(req.body?.identifier || '').trim();
    if (!rawIdentifier) {
      return res.status(400).json({ error: 'Enter your email address or phone number.' });
    }
    const user = findUserForRecovery(rawIdentifier);
    if (!user) {
      return res.status(404).json({ error: 'No account found with that email address or phone number.' });
    }

    const isEmailInput = rawIdentifier.includes('@') && Boolean(user.email);
    if (isEmailInput && user.email) {
      const code = String(crypto.randomInt(100000, 1000000));
      const { provider, delivered, error: deliveryError } = await sendOtpEmail(user.email, code, 'reset');
      const now = new Date().toISOString();
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      db.otp_email_logs.push({
        id: crypto.randomUUID(),
        email: user.email.toLowerCase(),
        code_hash: sha256(`reset::${user.email.toLowerCase()}::${code}`),
        purpose: 'reset',
        provider,
        sent_date: todayKey(),
        expires_at: expiresAt,
        verified: false,
        created_at: now,
      });
      saveDb();
      return res.json({
        method: 'email',
        target_hint: maskEmailAddress(user.email),
        delivered,
        ...(delivered
          ? {}
          : {
              preview_hint:
                deliveryError || 'Email OTP delivery requires BREVO_API_KEY in server Secrets.',
            }),
      });
    }

    if (!user.phone) {
      return res.status(400).json({ error: 'Please enter the email address linked to your account.' });
    }

    return res.json({
      method: 'phone',
      target_hint: maskPhoneNumber(user.phone),
      has_avatar: Boolean(user.avatar_url),
      has_totp: Boolean(user.totp_enabled && user.totp_secret),
    });
  });

  app.post('/api/auth/forgot-password/reset-email', (req, res) => {
    const { identifier, code, new_password } = req.body || {};
    const user = findUserForRecovery(String(identifier || ''));
    if (!user || !user.email) {
      return res.status(404).json({ error: 'Account not found.' });
    }
    const cleanCode = String(code || '').trim();
    if (!/^\d{6}$/.test(cleanCode)) {
      return res.status(400).json({ error: 'Enter the 6-digit OTP code from your email.' });
    }
    if (!new_password || String(new_password).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const emailLower = user.email.toLowerCase();
    const expectedHash = sha256(`reset::${emailLower}::${cleanCode}`);
    const latest = db.otp_email_logs
      .filter(
        (l) =>
          l.email === emailLower &&
          l.purpose === 'reset' &&
          !l.verified &&
          new Date(l.expires_at).getTime() > Date.now()
      )
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())[0];

    if (!latest || latest.code_hash !== expectedHash) {
      return res.status(400).json({ error: 'Invalid or expired OTP code.' });
    }

    latest.verified = true;
    const { salt, hash } = hashPassword(String(new_password));
    user.password_salt = salt;
    user.password_hash = hash;
    saveDb();
    res.json({ success: true });
  });

  app.post('/api/auth/forgot-password/verify-phone', async (req, res) => {
    const { identifier, first_name, last_name, avatar_data_url, followers_count, totp_code } = req.body || {};
    const user = findUserForRecovery(String(identifier || ''));
    if (!user || !user.phone) {
      return res.status(404).json({ error: 'Account not found for that phone number.' });
    }

    const fName = String(first_name || '').trim().toLowerCase();
    const lName = String(last_name || '').trim().toLowerCase();
    if (!fName || !lName) {
      return res.status(400).json({ error: 'Enter your First Name and Last Name.' });
    }
    if (fName !== user.first_name.trim().toLowerCase() || lName !== user.last_name.trim().toLowerCase()) {
      return res.status(400).json({ error: 'First Name or Last Name does not match this account.' });
    }

    const hasAvatar = Boolean(user.avatar_url);
    const hasTotp = Boolean(user.totp_enabled && user.totp_secret);

    let pictureMatched = false;
    if (typeof avatar_data_url === 'string' && avatar_data_url.startsWith('data:image/') && hasAvatar) {
      pictureMatched = await verifyRecoveryAvatar(user, avatar_data_url);
    }

    if (pictureMatched) {
      const resetToken = signScopedToken({
        uid: user.id,
        purpose: 'pw_reset',
        exp: Date.now() + 10 * 60 * 1000,
      });
      return res.json({ verified: true, reset_token: resetToken });
    }

    const hasFollowersInput = followers_count !== undefined && followers_count !== null && String(followers_count).trim() !== '';
    if (!hasFollowersInput) {
      return res.json({
        verified: false,
        require_extra_verification: true,
        has_totp: hasTotp,
        message: hasAvatar
          ? hasTotp
            ? 'We could not confirm that profile photo automatically. Please enter your followers count and authenticator code to verify.'
            : 'We could not confirm that profile photo automatically. Please enter your followers count to verify.'
          : hasTotp
          ? 'No profile photo is saved on this account yet. Enter your followers count and authenticator code to verify.'
          : 'No profile photo is saved on this account yet. Enter your followers count to verify.',
      });
    }

    const parsedFollowers = Number(followers_count);
    const expectedFollowers = Number(user.followers_count || 0);
    const followersMatch =
      Number.isFinite(parsedFollowers) &&
      (expectedFollowers === 0 ? parsedFollowers === 0 : Math.abs(parsedFollowers - expectedFollowers) <= 1);
    if (!followersMatch) {
      return res.status(400).json({ error: 'Followers count does not match this account.' });
    }

    if (hasTotp && !verifyTotpCode(user.totp_secret, String(totp_code || ''))) {
      return res.status(401).json({ error: 'Invalid authenticator code.' });
    }

    const resetToken = signScopedToken({
      uid: user.id,
      purpose: 'pw_reset',
      exp: Date.now() + 10 * 60 * 1000,
    });
    return res.json({ verified: true, reset_token: resetToken });
  });

  app.post('/api/auth/forgot-password/complete', (req, res) => {
    const { reset_token, new_password } = req.body || {};
    const parsed = verifyScopedToken(String(reset_token || ''), 'pw_reset');
    if (!parsed) {
      return res.status(401).json({ error: 'Password reset session expired. Please verify again.' });
    }
    if (!new_password || String(new_password).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    const user = db.users.find((u) => u.id === parsed.uid);
    if (!user) return res.status(404).json({ error: 'Account not found.' });
    const { salt, hash } = hashPassword(String(new_password));
    user.password_salt = salt;
    user.password_hash = hash;
    saveDb();
    res.json({ success: true });
  });

  app.post('/api/auth/logout', (req, res) => {
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const isAdmin = user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone);
    const refreshedToken = signToken(user);
    setSessionCookie(req, res, refreshedToken);
    res.json({
      token: refreshedToken,
      user: publicProfile(user),
      total_users: isAdmin ? db.users.length : 0,
      proxy_threshold: db.admin_settings.proxy_threshold,
      posts_cleared_at: db.admin_settings.posts_cleared_at || null,
      payment_availability: paymentAvailabilityPayload(),
      site_config: db.site_config,
    });
  });

  // ---- MEDIA UPLOAD (PHOTO, VIDEO, AUDIO) ----
  app.post('/api/upload', requireAuth, (req, res) => {
    const { dataUrl, kind } = req.body || {};
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
      return res.status(400).json({ error: 'Invalid media payload.' });
    }
    const mimeExtMap: Record<string, string> = {
      'image/png': 'png',
      'image/jpeg': 'jpg',
      'image/jpg': 'jpg',
      'image/webp': 'webp',
      'image/gif': 'gif',
      'image/heic': 'heic',
      'image/heif': 'heif',
      'image/bmp': 'bmp',
      'video/mp4': 'mp4',
      'video/x-m4v': 'm4v',
      'video/webm': 'webm',
      'video/quicktime': 'mov',
      'video/3gpp': '3gp',
      'video/3gpp2': '3g2',
      'video/x-matroska': 'mkv',
      'video/x-msvideo': 'avi',
      'video/avi': 'avi',
      'video/msvideo': 'avi',
      'video/x-ms-wmv': 'wmv',
      'video/x-flv': 'flv',
      'video/x-f4v': 'f4v',
      'video/mpeg': 'mpg',
      'video/mp2t': 'ts',
      'video/ogg': 'ogv',
      'video/x-ms-asf': 'asf',
      'video/x-ms-vob': 'vob',
      'video/divx': 'divx',
      'application/mxf': 'mxf',
      'audio/mpeg': 'mp3',
      'audio/mp3': 'mp3',
      'audio/mp4': 'm4a',
      'audio/x-m4a': 'm4a',
      'audio/m4a': 'm4a',
      'audio/wav': 'wav',
      'audio/x-wav': 'wav',
      'audio/ogg': 'ogg',
      'audio/opus': 'ogg',
      'audio/webm': 'webm',
      'audio/aac': 'aac',
      'audio/3gpp': '3gp',
      'audio/amr': 'amr',
      'audio/flac': 'flac',
    };
    const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,(.+)$/i.exec(dataUrl);
    if (!match) return res.status(400).json({ error: 'Unsupported media format.' });
    let mime = match[1].toLowerCase();
    if (mime === 'application/octet-stream') {
      mime = kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/jpeg';
    }
    const ext =
      mimeExtMap[mime] ||
      (kind === 'video' || mime.startsWith('video/')
        ? 'mp4'
        : kind === 'audio' || mime.startsWith('audio/')
        ? 'mp3'
        : mime.startsWith('image/')
        ? 'jpg'
        : '');
    if (!ext) {
      return res.status(400).json({ error: 'Unsupported file type. Upload a photo, video, or audio file.' });
    }
    const buffer = Buffer.from(match[2], 'base64');
    if (buffer.length > 8 * 1024 * 1024) {
      return res.status(400).json({ error: 'Upload could not be processed. Please try another file.' });
    }
    const prefix = kind === 'video' || mime.startsWith('video/')
      ? 'vid'
      : kind === 'audio' || mime.startsWith('audio/')
      ? 'aud'
      : 'img';
    const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
    persistUploadedMedia(buffer, filename, mime)
      .then((url) => res.json({ url }))
      .catch(() => res.status(500).json({ error: 'Could not save uploaded file.' }));
  });

  // Fast raw binary upload (zero base64 overhead, up to 100 MB server-side, accepts any video/reel format)
  app.post(
    '/api/upload/raw',
    requireAuth,
    express.raw({
      type: ['image/*', 'video/*', 'audio/*', 'application/*'],
      limit: '100mb',
    }),
    (req, res) => {
      const buf = req.body as Buffer;
      if (!Buffer.isBuffer(buf) || buf.length === 0) {
        return res.status(400).json({ error: 'Empty upload file.' });
      }
      if (buf.length > 100 * 1024 * 1024) {
        return res.status(400).json({ error: 'This file could not be uploaded. Please try another video.' });
      }
      const kind = String(req.headers['x-upload-kind'] || '').toLowerCase();
      let rawMime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (!rawMime || rawMime === 'application/octet-stream') {
        rawMime = kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/jpeg';
      }
      const mimeExtMap: Record<string, string> = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'image/heic': 'heic',
        'image/heif': 'heif',
        'image/bmp': 'bmp',
        'video/mp4': 'mp4',
        'video/x-m4v': 'm4v',
        'video/webm': 'webm',
        'video/quicktime': 'mov',
        'video/3gpp': '3gp',
        'video/3gpp2': '3g2',
        'video/x-matroska': 'mkv',
        'video/x-msvideo': 'avi',
        'video/avi': 'avi',
        'video/msvideo': 'avi',
        'video/x-ms-wmv': 'wmv',
        'video/x-flv': 'flv',
        'video/x-f4v': 'f4v',
        'video/mpeg': 'mpg',
        'video/mp2t': 'ts',
        'video/ogg': 'ogv',
        'video/x-ms-asf': 'asf',
        'video/x-ms-vob': 'vob',
        'video/divx': 'divx',
        'application/mxf': 'mxf',
        'audio/mpeg': 'mp3',
        'audio/mp3': 'mp3',
        'audio/mp4': 'm4a',
        'audio/x-m4a': 'm4a',
        'audio/m4a': 'm4a',
        'audio/wav': 'wav',
        'audio/x-wav': 'wav',
        'audio/ogg': 'ogg',
        'audio/opus': 'ogg',
        'audio/webm': 'webm',
        'audio/aac': 'aac',
        'audio/3gpp': '3gp',
        'audio/amr': 'amr',
        'audio/flac': 'flac',
      };
      const rawFileNameHeader = String(req.headers['x-file-name'] || '').trim();
      let decodedExt = '';
      if (rawFileNameHeader) {
        try {
          const decodedName = decodeURIComponent(rawFileNameHeader);
          const m = /\.([a-z0-9]{1,8})$/i.exec(decodedName);
          if (m) decodedExt = m[1].toLowerCase();
        } catch {
          // Ignore malformed filename header
        }
      }
      const ext =
        mimeExtMap[rawMime] ||
        (kind === 'video' || rawMime.startsWith('video/')
          ? decodedExt || 'mp4'
          : kind === 'audio' || rawMime.startsWith('audio/')
          ? decodedExt || 'mp3'
          : rawMime.startsWith('image/')
          ? decodedExt || 'jpg'
          : '');
      if (!ext) {
        return res.status(400).json({ error: 'Unsupported file type. Upload a photo, video, or audio file.' });
      }
      const prefix = kind === 'video' || rawMime.startsWith('video/')
        ? 'vid'
        : kind === 'audio' || rawMime.startsWith('audio/')
        ? 'aud'
        : 'img';
      const filename = `${prefix}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}.${ext}`;
      persistUploadedMedia(buf, filename, rawMime)
        .then((url) => res.json({ url }))
        .catch(() => res.status(500).json({ error: 'Could not save uploaded file.' }));
    }
  );

  // ---- PROFILE, SHARE WIFI, PROFESSIONAL MODE & MONETIZATION CHOICE ----
  app.patch('/api/profile', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { first_name, last_name, bio, avatar_url, cover_url, default_post_visibility } = req.body || {};
    if (first_name !== undefined && String(first_name).trim()) user.first_name = String(first_name).trim().slice(0, 60);
    if (last_name !== undefined && String(last_name).trim()) user.last_name = String(last_name).trim().slice(0, 60);
    user.full_name = `${user.first_name} ${user.last_name}`.trim();
    if (bio !== undefined) user.bio = String(bio).slice(0, 280);
    if (avatar_url !== undefined) {
      const safe = sanitizeUrl(avatar_url);
      if (avatar_url && !safe) return res.status(400).json({ error: 'Invalid avatar URL.' });
      user.avatar_url = safe || '';
    }
    if (cover_url !== undefined) {
      const safe = sanitizeUrl(cover_url);
      if (cover_url && !safe) return res.status(400).json({ error: 'Invalid cover photo URL.' });
      user.cover_url = safe || '';
    }
    if (default_post_visibility !== undefined) {
      if (default_post_visibility === 'public' || default_post_visibility === 'followers') {
        user.default_post_visibility = default_post_visibility;
      } else if (default_post_visibility === null) {
        user.default_post_visibility = null;
      }
    }
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  app.post('/api/profile/password', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { current_password, new_password } = req.body || {};
    if (!current_password || !new_password || String(new_password).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }
    if (!verifyPassword(String(current_password), user.password_salt, user.password_hash)) {
      return res.status(400).json({ error: 'Current password is incorrect.' });
    }
    const { salt, hash } = hashPassword(String(new_password));
    user.password_salt = salt;
    user.password_hash = hash;
    saveDb();
    res.json({ success: true });
  });

  app.post('/api/profile/2fa/setup', requireAuth, async (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const secret = generateBase32Secret(20);
    user.totp_pending_secret = secret;
    saveDb();
    const label = encodeURIComponent(user.email || user.phone || user.username);
    const otpauthUri = `otpauth://totp/Hash3%20Media:${label}?secret=${secret}&issuer=Hash3%20Media&algorithm=SHA1&digits=6&period=30`;
    const qrDataUrl = await QRCode.toDataURL(otpauthUri, { width: 220, margin: 2 });
    res.json({ secret, otpauth_uri: otpauthUri, qr_data_url: qrDataUrl });
  });

  app.post('/api/profile/2fa/enable', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const code = String(req.body?.code || '').trim();
    if (!user.totp_pending_secret) {
      return res.status(400).json({ error: 'Tap "Set Up Authenticator" first to generate a key.' });
    }
    if (!verifyTotpCode(user.totp_pending_secret, code)) {
      return res.status(400).json({ error: 'Invalid 6-digit authenticator code. Check your app and try again.' });
    }
    user.totp_secret = user.totp_pending_secret;
    user.totp_pending_secret = null;
    user.totp_enabled = true;
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  app.post('/api/profile/2fa/disable', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const code = String(req.body?.code || '').trim();
    if (!user.totp_enabled || !user.totp_secret) {
      return res.status(400).json({ error: 'Authenticator is already disabled.' });
    }
    if (!verifyTotpCode(user.totp_secret, code)) {
      return res.status(400).json({ error: 'Enter a valid 6-digit code from your authenticator app to disable.' });
    }
    user.totp_enabled = false;
    user.totp_secret = null;
    user.totp_pending_secret = null;
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  app.post('/api/profile/share-wifi', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    if (db.users.length < db.admin_settings.proxy_threshold) {
      return res.status(403).json({ error: `Share WiFi unlocks at ${db.admin_settings.proxy_threshold} users.` });
    }
    const enabled = Boolean(req.body?.enabled);
    const now = new Date().toISOString();
    if (enabled) {
      if (!user.share_wifi_enabled) {
        user.share_wifi_enabled = true;
        user.share_wifi_enabled_since = now;
      }
    } else {
      user.share_wifi_enabled = false;
      user.share_wifi_enabled_since = null;
      user.share_wifi_last_disabled_at = now;
      user.professional_mode = false;
    }
    saveDb();
    res.json({ user: publicProfile(user), wifi_continuous_days: continuousWifiDays(user) });
  });

  app.post('/api/profile/share-wifi/chunk', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    if (db.users.length < db.admin_settings.proxy_threshold || !user.share_wifi_enabled) {
      return res.status(403).json({ error: 'Share WiFi is not active.' });
    }
    user.wifi_shared_mb = Math.min(1024, user.wifi_shared_mb + 100);
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  app.post('/api/profile/professional-mode', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const enabled = Boolean(req.body?.enabled);
    if (!enabled) {
      user.professional_mode = false;
      saveDb();
      return res.json({ user: publicProfile(user) });
    }
    const wifiDays = continuousWifiDays(user);
    if (db.users.length < db.admin_settings.proxy_threshold) {
      return res.status(403).json({ error: `Locked until ${db.admin_settings.proxy_threshold} total users join.` });
    }
    if (user.followers_count < 1000) {
      return res.status(403).json({ error: 'You need at least 1,000 followers to enable Professional Mode.' });
    }
    if (!user.share_wifi_enabled || wifiDays < 7) {
      return res.status(403).json({ error: `Keep Share WiFi ON continuously for 7 days (${wifiDays}/7 days).` });
    }
    user.professional_mode = true;
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  app.post('/api/profile/monetization-mode', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const mode = req.body?.mode;
    if (mode !== 'ads' && mode !== 'engagement') {
      return res.status(400).json({ error: 'Choose either Earn by Ads or Earn by Likes, Views & Comments.' });
    }
    user.monetization_mode = mode;
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  app.post('/api/profile/request-verification', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { reference, provider } = req.body || {};
    if (!reference?.trim()) return res.status(400).json({ error: 'Provide a payment or crypto transaction reference.' });
    user.verification_status = 'pending';
    db.reports.push({
      id: crypto.randomUUID(),
      reporter_id: user.id,
      target_type: 'payment',
      target_id: String(reference).trim(),
      subject: `₦1,550 / $1 Verification (${provider || 'paystack'})`,
      details: `${user.full_name} (@${user.username}) submitted reference: ${String(reference).trim()}`,
      status: 'open',
      created_at: new Date().toISOString(),
    });
    saveDb();
    res.json({ user: publicProfile(user) });
  });

  // Helper: check if viewer can see a private (followers-only) post
  function isFollowerOfAuthor(viewerId: string, authorId: string): boolean {
    if (viewerId === authorId) return true;
    const connected = db.friendships.some(
      (f) =>
        f.status === 'accepted' &&
        ((f.requester_id === viewerId && f.addressee_id === authorId) ||
          (f.requester_id === authorId && f.addressee_id === viewerId))
    );
    if (connected) return true;
    return db.referrals.some((r) => r.referred_id === viewerId && r.referrer_id === authorId);
  }

  // Helper: strict visibility check shared by feed listing and single-post view tracking
  function canViewerAccessPost(viewer: StoredUser, p: StoredPost): boolean {
    if (p.source_type === 'channel' && p.source_id) {
      const ch = db.channels.find((c) => c.id === p.source_id);
      if (!ch || ch.is_blocked) return false;
      return true;
    }
    if (p.source_type === 'group' && p.source_id) {
      const grp = db.groups.find((g) => g.id === p.source_id);
      if (!grp || grp.is_blocked) return false;
      if (grp.privacy === 'private') {
        return grp.owner_id === viewer.id || grp.members.includes(viewer.id);
      }
      return true;
    }
    const vis = p.visibility || 'public';
    if (vis === 'public' || p.is_public_broadcast || p.feed_type === 'announcement') return true;
    return isFollowerOfAuthor(viewer.id, p.author_id);
  }

  function comparePostsNewestFirst(a: StoredPost, b: StoredPost): number {
    const diff = (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
    if (diff !== 0) return diff;
    return b.id.localeCompare(a.id);
  }

  function isOlderThanCursor(p: StoredPost, cursorTs: number, cursorId: string): boolean {
    const ts = Date.parse(p.created_at) || 0;
    if (ts < cursorTs) return true;
    if (ts === cursorTs && p.id.localeCompare(cursorId) < 0) return true;
    return false;
  }

  // ---- POSTS ----
  app.get('/api/posts', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const feed = String(req.query.feed || 'home');
    const isVideoFeed = feed === 'video' || feed === 'reel';

    let list = db.posts
      .filter((p) => !p.media_url || isMediaAvailableForFeed(p.media_url))
      .filter((p) => canViewerAccessPost(user, p));

    if (isVideoFeed) {
      list = list.filter(
        (p) =>
          p.media_type === 'video' ||
          p.media_type === 'reel' ||
          p.feed_type === 'video' ||
          p.feed_type === 'reel'
      );
    } else if (feed === 'home') {
      list = list.filter(
        (p) =>
          (p.feed_type === 'home' ||
            p.feed_type === 'video' ||
            p.feed_type === 'announcement' ||
            p.is_public_broadcast) &&
          p.media_type !== 'reel' &&
          p.feed_type !== 'reel'
      );
    } else if (feed === 'profile' && req.query.author_id) {
      list = list.filter(
        (p) =>
          p.author_id === String(req.query.author_id) &&
          (!p.source_type || p.source_type === 'user')
      );
    }

    const totalCount = list.length;
    const rawLimit = req.query.limit !== undefined ? Number(req.query.limit) : NaN;
    const hasLimit = Number.isFinite(rawLimit) && rawLimit > 0;
    const pageLimit = hasLimit ? Math.min(50, Math.max(1, Math.floor(rawLimit))) : 0;
    const rawCursor = typeof req.query.cursor === 'string' ? req.query.cursor.trim() : '';

    if (isVideoFeed) {
      const unwatched = list
        .filter((p) => !Array.isArray(p.viewed_by) || !p.viewed_by.includes(user.id))
        .sort(comparePostsNewestFirst);
      const viewed = list
        .filter((p) => Array.isArray(p.viewed_by) && p.viewed_by.includes(user.id))
        .sort(comparePostsNewestFirst);

      if (!hasLimit) {
        const ordered = [...unwatched, ...viewed];
        return res.json({
          posts: ordered.map((p) => hydratePost(p, user.id)),
          next_cursor: null,
          has_more: false,
          total_count: totalCount,
        });
      }

      let cursorBucket: 'u' | 'v' | null = null;
      let cursorTs = 0;
      let cursorId = '';
      if (rawCursor) {
        const match = rawCursor.match(/^([uv]):(\d+):(.+)$/);
        if (match) {
          cursorBucket = match[1] as 'u' | 'v';
          cursorTs = Number(match[2]);
          cursorId = match[3];
        }
      }

      const pageItems: Array<{ post: StoredPost; bucket: 'u' | 'v' }> = [];
      let remainingUnwatched: StoredPost[] = [];
      let remainingViewed: StoredPost[] = [];

      if (cursorBucket === 'v') {
        const eligibleViewed = viewed.filter((p) => isOlderThanCursor(p, cursorTs, cursorId));
        const slice = eligibleViewed.slice(0, pageLimit);
        slice.forEach((post) => pageItems.push({ post, bucket: 'v' }));
        remainingViewed = eligibleViewed.slice(pageLimit);
      } else {
        const eligibleUnwatched =
          cursorBucket === 'u'
            ? unwatched.filter((p) => isOlderThanCursor(p, cursorTs, cursorId))
            : unwatched;
        const uSlice = eligibleUnwatched.slice(0, pageLimit);
        uSlice.forEach((post) => pageItems.push({ post, bucket: 'u' }));
        remainingUnwatched = eligibleUnwatched.slice(uSlice.length);

        const needed = pageLimit - pageItems.length;
        if (needed > 0) {
          const vSlice = viewed.slice(0, needed);
          vSlice.forEach((post) => pageItems.push({ post, bucket: 'v' }));
          remainingViewed = viewed.slice(vSlice.length);
        } else {
          remainingViewed = viewed;
        }
      }

      const hasMore = remainingUnwatched.length > 0 || remainingViewed.length > 0;
      const lastEntry = pageItems[pageItems.length - 1];
      const nextCursor =
        hasMore && lastEntry
          ? `${lastEntry.bucket}:${Date.parse(lastEntry.post.created_at) || 0}:${lastEntry.post.id}`
          : null;

      return res.json({
        posts: pageItems.map((entry) => hydratePost(entry.post, user.id)),
        next_cursor: nextCursor,
        has_more: hasMore,
        total_count: totalCount,
      });
    }

    list.sort(comparePostsNewestFirst);
    if (!hasLimit) {
      return res.json({
        posts: list.map((p) => hydratePost(p, user.id)),
        next_cursor: null,
        has_more: false,
        total_count: totalCount,
      });
    }

    let eligible = list;
    if (rawCursor) {
      const match = rawCursor.match(/^c:(\d+):(.+)$/);
      if (match) {
        const cursorTs = Number(match[1]);
        const cursorId = match[2];
        eligible = list.filter((p) => isOlderThanCursor(p, cursorTs, cursorId));
      }
    }
    const pageSlice = eligible.slice(0, pageLimit);
    const hasMore = eligible.length > pageSlice.length;
    const lastPost = pageSlice[pageSlice.length - 1];
    const nextCursor =
      hasMore && lastPost ? `c:${Date.parse(lastPost.created_at) || 0}:${lastPost.id}` : null;

    res.json({
      posts: pageSlice.map((p) => hydratePost(p, user.id)),
      next_cursor: nextCursor,
      has_more: hasMore,
      total_count: totalCount,
    });
  });

  app.post('/api/posts', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const {
      feed_type = 'home',
      media_type = 'text',
      visibility,
      caption = '',
      media_url,
      media_urls,
    } = req.body || {};

    // Enforce direct device upload ONLY (supports up to 50 photos in one post)
    let cleanMediaUrl: string | null = null;
    const cleanMediaUrls: string[] = [];

    if (Array.isArray(media_urls) && media_urls.length > 0) {
      if (media_urls.length > 50) {
        return res.status(400).json({ error: 'You can upload up to 50 photos in one post.' });
      }
      for (const item of media_urls) {
        const rawUrl = String(item || '').trim();
        if (!rawUrl) continue;
        if (!isAllowedUploadedMediaUrl(rawUrl)) {
          return res.status(400).json({ error: 'Only uploaded photos and videos from your device are allowed. External links cannot be pasted.' });
        }
        cleanMediaUrls.push(rawUrl);
      }
      if (cleanMediaUrls.length > 0) {
        cleanMediaUrl = cleanMediaUrls[0];
      }
    } else if (media_url !== undefined && media_url !== null && String(media_url).trim() !== '') {
      const rawUrl = String(media_url).trim();
      if (!isAllowedUploadedMediaUrl(rawUrl)) {
        return res.status(400).json({ error: 'Only uploaded photos and videos from your device are allowed. External links cannot be pasted.' });
      }
      cleanMediaUrl = rawUrl;
      cleanMediaUrls.push(rawUrl);
    }

    if (!String(caption).trim() && !cleanMediaUrl) {
      return res.status(400).json({ error: 'Write something or upload a photo/video.' });
    }

    const allowedFeeds = ['home', 'video', 'reel', 'announcement'];
    const allowedMedia = ['text', 'photo', 'video', 'reel'];
    const finalFeed = allowedFeeds.includes(feed_type) ? feed_type : 'home';
    const resolvedVis =
      user.role === 'admin'
        ? visibility === 'followers'
          ? 'followers'
          : 'public'
        : visibility === 'followers' || visibility === 'public'
        ? visibility
        : user.default_post_visibility || 'public';
    const finalVisibility: 'public' | 'followers' = resolvedVis === 'followers' ? 'followers' : 'public';
    const post: StoredPost = {
      id: crypto.randomUUID(),
      author_id: user.id,
      feed_type: finalFeed === 'announcement' && user.role !== 'admin' ? 'home' : finalFeed,
      media_type: allowedMedia.includes(media_type) ? media_type : 'text',
      visibility: finalVisibility,
      caption: String(caption).trim().slice(0, 2000),
      media_url: cleanMediaUrl,
      media_urls: cleanMediaUrls.length > 0 ? cleanMediaUrls : undefined,
      views_count: 1,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      is_public_broadcast: user.role === 'admin' && finalFeed === 'announcement',
      liked_by: [],
      saved_by: [],
      viewed_by: [],
      comments: [],
      created_at: new Date().toISOString(),
    };
    db.posts.push(post);
    saveDb();
    if (finalVisibility === 'public') {
      broadcastAll('notification:new', {
        id: crypto.randomUUID(),
        recipient_id: null,
        sender_id: user.id,
        title: 'New Post',
        body: `${user.full_name} posted on Hash3 Media.`,
        is_broadcast: true,
        is_read: false,
        created_at: post.created_at,
      });
    }
    res.status(201).json({ post: hydratePost(post, user.id) });
  });

  app.post('/api/posts/:id/like', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    const idx = post.liked_by.indexOf(user.id);
    if (idx >= 0) {
      post.liked_by.splice(idx, 1);
      post.likes_count = Math.max(0, post.likes_count - 1);
    } else {
      post.liked_by.push(user.id);
      post.likes_count += 1;
    }
    saveDb();
    res.json({ post: hydratePost(post, user.id) });
  });

  app.post('/api/posts/:id/comment', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    const body = String(req.body?.body || '').trim();
    if (!body) return res.status(400).json({ error: 'Comment cannot be empty.' });
    post.comments.push({
      id: crypto.randomUUID(),
      post_id: post.id,
      user_id: user.id,
      author_name: user.full_name,
      author_username: user.username,
      body: body.slice(0, 600),
      created_at: new Date().toISOString(),
    });
    post.comments_count += 1;
    saveDb();
    res.json({ post: hydratePost(post, user.id) });
  });

  app.post('/api/posts/:id/share', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    post.shares_count += 1;
    saveDb();
    res.json({ post: hydratePost(post, user.id) });
  });

  app.post('/api/posts/:id/save', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: 'Post not found.' });
    const idx = post.saved_by.indexOf(user.id);
    if (idx >= 0) post.saved_by.splice(idx, 1);
    else post.saved_by.push(user.id);
    saveDb();
    res.json({ post: hydratePost(post, user.id) });
  });

  app.post('/api/posts/:id/view', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const post = db.posts.find((p) => p.id === req.params.id);
    if (!post || !canViewerAccessPost(user, post)) {
      return res.status(404).json({ error: 'Post not found.' });
    }
    if (!Array.isArray(post.viewed_by)) {
      post.viewed_by = [];
    }
    if (!post.viewed_by.includes(user.id)) {
      post.viewed_by.push(user.id);
      if (post.viewed_by.length > 2000) {
        post.viewed_by = post.viewed_by.slice(-2000);
      }
      post.views_count = (post.views_count || 0) + 1;
      saveDb();
    }
    res.json({ ok: true, views_count: post.views_count, viewed_by_me: true });
  });

  app.delete('/api/posts/:id', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const idx = db.posts.findIndex((p) => p.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Post not found.' });
    const post = db.posts[idx];
    const isAdmin = user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone);
    if (post.author_id !== user.id && !isAdmin) {
      return res.status(403).json({ error: 'Not allowed to delete this post.' });
    }
    db.posts.splice(idx, 1);
    db.video_ads = db.video_ads.filter((a) => a.post_id !== post.id);
    saveDb();
    res.json({ ok: true, deleted_id: post.id });
  });

  app.post('/api/admin/posts/cleanup-broken', requireAdmin, (_req, res) => {
    const result = pruneBrokenMediaPosts();
    res.json({ ok: true, ...result });
  });

  app.post('/api/admin/posts/clear-all', requireAdmin, async (_req, res) => {
    const result = await clearAllAppPosts();
    broadcastAll('posts:cleared', { cleared_at: result.cleared_at });
    res.json({ ok: true, ...result, remaining_posts: db.posts.length });
  });

  // ---- STATUSES / STORIES (24-HOUR, SEPARATE FROM POSTS) ----
  function hydrateStatus(s: StoredStatus) {
    const author = db.users.find((u) => u.id === s.author_id);
    return {
      ...s,
      author_name: author?.full_name || 'Hash3 Member',
      author_username: author?.username || 'member',
      author_avatar: author?.avatar_url || '',
    };
  }

  app.get('/api/statuses', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const nowMs = Date.now();
    const isAdmin = user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone);
    const active = db.statuses
      .filter((s) => new Date(s.expires_at).getTime() > nowMs)
      .filter((s) => !s.media_url || isMediaAvailableForFeed(s.media_url))
      .filter((s) => {
        if (s.visibility === 'public') return true;
        if (isAdmin) return true;
        return isFollowerOfAuthor(user.id, s.author_id);
      })
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json({ statuses: active.map(hydrateStatus) });
  });

  app.post('/api/statuses', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const {
      media_type = 'photo',
      media_url,
      caption = '',
      visibility = 'public',
      music_type = 'none',
      music_id = null,
      music_title = null,
      music_url = null,
    } = req.body || {};

    const cleanMediaUrl = typeof media_url === 'string' ? media_url.trim() : '';
    if (!isAllowedUploadedMediaUrl(cleanMediaUrl)) {
      return res.status(400).json({ error: 'Please upload a photo or video from your device for your status.' });
    }

    const allowedMedia: 'photo' | 'video' = media_type === 'video' ? 'video' : 'photo';
    const finalVisibility: 'public' | 'followers' = visibility === 'followers' ? 'followers' : 'public';
    const finalMusicType: 'none' | 'preset' | 'upload' =
      music_type === 'preset' || music_type === 'upload' ? music_type : 'none';

    let cleanMusicUrl: string | null = null;
    let cleanMusicId: string | null = null;
    let cleanMusicTitle: string | null = null;

    if (finalMusicType === 'upload') {
      const rawAudio = typeof music_url === 'string' ? music_url.trim() : '';
      if (!rawAudio.startsWith('/media/')) {
        return res.status(400).json({ error: 'Only uploaded audio files from your device are allowed.' });
      }
      cleanMusicUrl = rawAudio;
      cleanMusicTitle = String(music_title || 'Custom Audio').trim().slice(0, 80);
    } else if (finalMusicType === 'preset') {
      const safePresetId = String(music_id || '').trim().slice(0, 40);
      if (!safePresetId) {
        return res.status(400).json({ error: 'Please choose a valid music track.' });
      }
      cleanMusicId = safePresetId;
      cleanMusicTitle = String(music_title || 'Hash3 Music').trim().slice(0, 80);
    }

    const now = new Date();
    const status: StoredStatus = {
      id: crypto.randomUUID(),
      author_id: user.id,
      media_type: allowedMedia,
      media_url: cleanMediaUrl,
      caption: String(caption || '').trim().slice(0, 500),
      visibility: finalVisibility,
      music_type: finalMusicType,
      music_id: cleanMusicId,
      music_title: cleanMusicTitle,
      music_url: cleanMusicUrl,
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    };

    // Prune expired statuses while saving
    const nowMs = now.getTime();
    db.statuses = db.statuses.filter((s) => new Date(s.expires_at).getTime() > nowMs);
    db.statuses.push(status);
    saveDb();

    const hydrated = hydrateStatus(status);
    if (finalVisibility === 'public') {
      broadcastAll('status:new', hydrated);
    } else {
      for (const recipient of db.users) {
        if (recipient.id === user.id || isFollowerOfAuthor(recipient.id, user.id)) {
          emitToUser(recipient.id, 'status:new', hydrated);
        }
      }
    }

    res.status(201).json({ status: hydrated });
  });

  app.delete('/api/statuses/:id', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const idx = db.statuses.findIndex((s) => s.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: 'Status not found.' });
    const target = db.statuses[idx];
    const isAdmin = user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone);
    if (target.author_id !== user.id && !isAdmin) {
      return res.status(403).json({ error: 'You can only delete your own status.' });
    }
    db.statuses.splice(idx, 1);
    saveDb();
    broadcastAll('status:deleted', { id: target.id });
    res.json({ deleted: true, id: target.id });
  });

  // ---- PAGES (MAX 5) ----
  app.get('/api/pages', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const visible = db.pages.filter((p) => !p.is_blocked || p.owner_id === user.id || user.role === 'admin');
    res.json({
      pages: visible.map((p) => ({
        ...p,
        owner_name: db.users.find((u) => u.id === p.owner_id)?.full_name || 'Creator',
      })),
      my_page_count: db.pages.filter((p) => p.owner_id === user.id).length,
      max_pages: 5,
    });
  });

  app.post('/api/pages', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    if (db.pages.filter((p) => p.owner_id === user.id).length >= 5) {
      return res.status(400).json({ error: 'Maximum limit reached: 5 Pages per account.' });
    }
    const { name, category = 'Community', description = '' } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ error: 'Page name is required.' });
    const page: StoredPage = {
      id: crypto.randomUUID(),
      owner_id: user.id,
      name: String(name).trim().slice(0, 80),
      category: String(category).trim().slice(0, 40),
      description: String(description).trim().slice(0, 300),
      followers_count: 1,
      is_blocked: false,
      created_at: new Date().toISOString(),
    };
    db.pages.push(page);
    saveDb();
    res.status(201).json({ page: { ...page, owner_name: user.full_name } });
  });

  // ---- GROUPS (3-STEP WIZARD, MAX 100 PER ACCOUNT) ----
  app.get('/api/groups', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const visible = db.groups.filter((g) => !g.is_blocked || g.owner_id === user.id || user.role === 'admin');
    res.json({
      groups: visible.map((g) => hydrateGroup(g, user.id)),
      my_group_count: db.groups.filter((g) => g.owner_id === user.id).length,
      max_groups: 100,
    });
  });

  app.post('/api/groups', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    if (db.groups.filter((g) => g.owner_id === user.id).length >= 100) {
      return res.status(400).json({ error: 'Maximum limit reached: 100 Groups per account.' });
    }
    const { name, icon_url = '', description = '', bio = '', privacy = 'public', member_ids = [] } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ error: 'Group name is required.' });
    const extraMembers = Array.isArray(member_ids)
      ? member_ids.filter((id) => typeof id === 'string' && db.users.some((u) => u.id === id))
      : [];
    const group: StoredGroup = {
      id: crypto.randomUUID(),
      owner_id: user.id,
      name: String(name).trim().slice(0, 80),
      icon_url: sanitizeUrl(icon_url) || '',
      description: String(description).trim().slice(0, 300),
      bio: String(bio).trim().slice(0, 200),
      privacy: privacy === 'private' ? 'private' : 'public',
      members: Array.from(new Set([user.id, ...extraMembers])),
      posts: [],
      is_blocked: false,
      created_at: new Date().toISOString(),
    };
    db.groups.push(group);
    saveDb();
    res.status(201).json({ group: hydrateGroup(group, user.id) });
  });

  app.post('/api/groups/:id/toggle-join', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const group = db.groups.find((g) => g.id === req.params.id);
    if (!group || group.is_blocked) return res.status(404).json({ error: 'Group not found.' });
    const idx = group.members.indexOf(user.id);
    if (idx >= 0) {
      if (group.owner_id === user.id) return res.status(400).json({ error: 'Creator cannot unjoin their own group.' });
      group.members.splice(idx, 1);
    } else {
      if (group.privacy === 'private') {
        return res.status(403).json({ error: 'This is a private group. Only the creator can add friends.' });
      }
      group.members.push(user.id);
    }
    saveDb();
    res.json({ group: hydrateGroup(group, user.id) });
  });

  app.patch('/api/groups/:id', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const group = db.groups.find((g) => g.id === req.params.id);
    if (!group || group.is_blocked) return res.status(404).json({ error: 'Group not found.' });
    if (group.owner_id !== user.id && user.role !== 'admin') {
      return res.status(403).json({ error: 'Only the group creator can update group details.' });
    }
    const { icon_url, cover_url, description, bio, name } = req.body || {};
    if (typeof icon_url === 'string') group.icon_url = sanitizeUrl(icon_url) || '';
    if (typeof cover_url === 'string') group.cover_url = sanitizeUrl(cover_url) || '';
    if (typeof description === 'string') group.description = description.trim().slice(0, 300);
    if (typeof bio === 'string') group.bio = bio.trim().slice(0, 200);
    if (typeof name === 'string' && name.trim()) group.name = name.trim().slice(0, 80);
    saveDb();
    res.json({ group: hydrateGroup(group, user.id) });
  });

  app.post('/api/groups/:id/posts', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const group = db.groups.find((g) => g.id === req.params.id);
    if (!group || group.is_blocked) return res.status(404).json({ error: 'Group not found.' });
    if (group.privacy === 'private' && !group.members.includes(user.id)) {
      return res.status(403).json({ error: 'Join or be added to this group before posting.' });
    }
    const body = String(req.body?.body || '').trim();
    const safeMediaUrl = sanitizeUrl(req.body?.media_url);
    const mediaType: 'text' | 'photo' | 'video' =
      safeMediaUrl && (req.body?.media_type === 'photo' || req.body?.media_type === 'video')
        ? req.body.media_type
        : safeMediaUrl
        ? 'photo'
        : 'text';
    const rawPoll = Array.isArray(req.body?.poll_options)
      ? (req.body.poll_options as unknown[])
          .map((x) => String(x || '').trim().slice(0, 80))
          .filter(Boolean)
          .slice(0, 4)
      : [];
    const pollOptions: StoredGroupPollOption[] =
      rawPoll.length >= 2 ? rawPoll.map((text) => ({ text, votes: [] })) : [];
    const feeling = typeof req.body?.feeling === 'string' ? req.body.feeling.trim().slice(0, 40) : '';

    if (!body && !safeMediaUrl && pollOptions.length < 2) {
      return res.status(400).json({ error: 'Write something, attach media, or add poll options.' });
    }
    if (!group.posts) group.posts = [];
    const nowIso = new Date().toISOString();
    const gpId = crypto.randomUUID();
    group.posts.push({
      id: gpId,
      group_id: group.id,
      author_id: user.id,
      author_name: user.full_name,
      author_avatar: user.avatar_url || '',
      body: body.slice(0, 1000),
      media_type: mediaType,
      media_url: safeMediaUrl,
      is_announcement: Boolean(req.body?.is_announcement),
      is_anonymous: Boolean(req.body?.is_anonymous),
      feeling: feeling || null,
      poll_options: pollOptions,
      created_at: nowIso,
    });
    // Mirror to Home feed so users (public groups) or members (private groups) can like/comment/share/save
    const pollText =
      pollOptions.length >= 2
        ? `\n\nPoll: ${pollOptions.map((o) => o.text).join(' · ')}`
        : '';
    const feelingPrefix = feeling ? `Feeling ${feeling}\n` : '';
    db.posts.push({
      id: crypto.randomUUID(),
      author_id: user.id,
      feed_type: 'home',
      media_type: mediaType,
      visibility: 'public',
      caption: `${feelingPrefix}${body.slice(0, 1000)}${pollText}`.trim(),
      media_url: safeMediaUrl,
      views_count: 0,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      is_public_broadcast: group.privacy === 'public',
      liked_by: [],
      saved_by: [],
      comments: [],
      source_type: 'group',
      source_id: group.id,
      source_post_id: gpId,
      is_anonymous: Boolean(req.body?.is_anonymous),
      created_at: nowIso,
    });
    saveDb();
    res.status(201).json({ group: hydrateGroup(group, user.id) });
  });

  app.post('/api/groups/:id/posts/:postId/vote', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const group = db.groups.find((g) => g.id === req.params.id);
    if (!group || group.is_blocked) return res.status(404).json({ error: 'Group not found.' });
    const post = (group.posts || []).find((p) => p.id === req.params.postId);
    if (!post || !Array.isArray(post.poll_options) || post.poll_options.length === 0) {
      return res.status(404).json({ error: 'Poll not found.' });
    }
    const optIdx = Number(req.body?.option_index);
    if (!Number.isInteger(optIdx) || optIdx < 0 || optIdx >= post.poll_options.length) {
      return res.status(400).json({ error: 'Invalid poll option.' });
    }
    post.poll_options.forEach((opt, i) => {
      opt.votes = opt.votes.filter((uid) => uid !== user.id);
      if (i === optIdx) opt.votes.push(user.id);
    });
    saveDb();
    res.json({ group: hydrateGroup(group, user.id) });
  });

  // ---- CHANNELS (3-STEP WIZARD, UP TO 3 ADMINS, FACEBOOK-PAGE STYLE) ----
  app.get('/api/channels', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const visible = db.channels.filter((c) => !c.is_blocked || c.owner_id === user.id || user.role === 'admin');
    res.json({ channels: visible.map((c) => hydrateChannel(c, user.id)) });
  });

  app.post('/api/channels', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { name, categories = [], extra_admins = [], bio = '', icon_url = '', cover_url = '' } = req.body || {};
    if (!String(name || '').trim()) return res.status(400).json({ error: 'Channel name is required.' });

    const resolvedExtras: string[] = [];
    if (Array.isArray(extra_admins)) {
      for (const entry of extra_admins.slice(0, 2)) {
        const clean = String(entry || '').trim().toLowerCase();
        const digits = clean.replace(/[^0-9]/g, '');
        const found = db.users.find(
          (u) =>
            u.id === entry ||
            (u.email && u.email.toLowerCase() === clean) ||
            (digits.length >= 8 && u.phone && u.phone.replace(/[^0-9]/g, '') === digits) ||
            u.username.toLowerCase() === clean
        );
        if (found && found.id !== user.id && !resolvedExtras.includes(found.id)) {
          resolvedExtras.push(found.id);
        }
      }
    }

    const channel: StoredChannel = {
      id: crypto.randomUUID(),
      owner_id: user.id,
      name: String(name).trim().slice(0, 80),
      icon_url: sanitizeUrl(icon_url) || '',
      cover_url: sanitizeUrl(cover_url) || '',
      bio: String(bio || '').trim().slice(0, 350),
      categories: Array.isArray(categories) ? categories.slice(0, 5).map(String) : [],
      admin_ids: [user.id, ...resolvedExtras].slice(0, 3),
      followers: [user.id],
      posts: [],
      is_blocked: false,
      created_at: new Date().toISOString(),
    };
    db.channels.push(channel);
    saveDb();
    res.status(201).json({ channel: hydrateChannel(channel, user.id) });
  });

  app.patch('/api/channels/:id', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const ch = db.channels.find((c) => c.id === req.params.id);
    if (!ch || ch.is_blocked) return res.status(404).json({ error: 'Channel not found.' });
    if (!ch.admin_ids.includes(user.id) && user.role !== 'admin') {
      return res.status(403).json({ error: 'Only channel admins can edit this channel.' });
    }
    const { icon_url, cover_url, bio, name } = req.body || {};
    if (typeof icon_url === 'string') ch.icon_url = sanitizeUrl(icon_url) || '';
    if (typeof cover_url === 'string') ch.cover_url = sanitizeUrl(cover_url) || '';
    if (typeof bio === 'string') ch.bio = bio.trim().slice(0, 350);
    if (typeof name === 'string' && name.trim()) ch.name = name.trim().slice(0, 80);
    saveDb();
    res.json({ channel: hydrateChannel(ch, user.id) });
  });

  app.post('/api/channels/:id/toggle-follow', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const ch = db.channels.find((c) => c.id === req.params.id);
    if (!ch || ch.is_blocked) return res.status(404).json({ error: 'Channel not found.' });
    const idx = ch.followers.indexOf(user.id);
    if (idx >= 0 && ch.owner_id !== user.id) ch.followers.splice(idx, 1);
    else if (idx < 0) ch.followers.push(user.id);
    saveDb();
    res.json({ channel: hydrateChannel(ch, user.id) });
  });

  app.post('/api/channels/:id/posts', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const ch = db.channels.find((c) => c.id === req.params.id);
    if (!ch || ch.is_blocked) return res.status(404).json({ error: 'Channel not found.' });
    if (!ch.admin_ids.includes(user.id)) {
      return res.status(403).json({ error: 'Only channel admins can publish inside this channel.' });
    }
    const body = String(req.body?.body || '').trim();
    const safeMediaUrl = sanitizeUrl(req.body?.media_url);
    const mediaType: 'text' | 'photo' | 'video' | 'reel' =
      safeMediaUrl &&
      (req.body?.media_type === 'photo' ||
        req.body?.media_type === 'video' ||
        req.body?.media_type === 'reel')
        ? req.body.media_type
        : safeMediaUrl
        ? 'photo'
        : 'text';
    if (!body && !safeMediaUrl) return res.status(400).json({ error: 'Post cannot be empty.' });
    const nowIso = new Date().toISOString();
    const cpId = crypto.randomUUID();
    ch.posts.push({
      id: cpId,
      channel_id: ch.id,
      author_id: user.id,
      author_name: user.full_name,
      body: body.slice(0, 1500),
      media_type: mediaType,
      media_url: safeMediaUrl,
      created_at: nowIso,
    });
    // Mirror channel post to Home feed with full like, comment, share, and save support
    db.posts.push({
      id: crypto.randomUUID(),
      author_id: user.id,
      feed_type: 'home',
      media_type: mediaType === 'reel' ? 'video' : mediaType,
      visibility: 'public',
      caption: body.slice(0, 1500),
      media_url: safeMediaUrl,
      views_count: 0,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      is_public_broadcast: true,
      liked_by: [],
      saved_by: [],
      comments: [],
      source_type: 'channel',
      source_id: ch.id,
      source_post_id: cpId,
      created_at: nowIso,
    });
    saveDb();
    res.status(201).json({ channel: hydrateChannel(ch, user.id) });
  });

  function hydrateFriendship(f: StoredFriendship) {
    const reqUser = db.users.find((u) => u.id === f.requester_id);
    const addrUser = db.users.find((u) => u.id === f.addressee_id);
    return {
      ...f,
      requester_name: reqUser?.full_name || 'Hash3 Member',
      requester_username: reqUser?.username || 'member',
      requester_avatar: reqUser?.avatar_url || '',
      requester_followers: reqUser?.followers_count || 0,
      addressee_name: addrUser?.full_name || 'Hash3 Member',
      addressee_username: addrUser?.username || 'member',
      addressee_avatar: addrUser?.avatar_url || '',
      addressee_followers: addrUser?.followers_count || 0,
    };
  }

  // ---- FRIENDS, REFERRALS & CHAT ----
  app.get('/api/friends', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const others = db.users.filter((u) => u.id !== user.id && !u.is_blocked).map(publicProfile);
    const myFriendships = db.friendships
      .filter((f) => f.requester_id === user.id || f.addressee_id === user.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map(hydrateFriendship);
    const myReferrals = db.referrals
      .filter((r) => r.referrer_id === user.id)
      .map((r) => {
        const refUser = db.users.find((u) => u.id === r.referred_id);
        return {
          ...r,
          referred_name: refUser?.full_name || 'Member',
          referred_username: refUser?.username || 'member',
          referred_followers: refUser?.followers_count || 0,
          referred_verified: Boolean(refUser?.is_verified),
        };
      });
    res.json({ users: others, friendships: myFriendships, referrals: myReferrals });
  });

  app.post('/api/friends/request', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const targetId = String(req.body?.target_id || '');
    if (!targetId || targetId === user.id) return res.status(400).json({ error: 'Invalid user.' });
    const exists = db.friendships.find(
      (f) =>
        (f.requester_id === user.id && f.addressee_id === targetId) ||
        (f.requester_id === targetId && f.addressee_id === user.id)
    );
    if (exists) {
      if (exists.status === 'declined') {
        exists.requester_id = user.id;
        exists.addressee_id = targetId;
        exists.status = 'pending';
        exists.created_at = new Date().toISOString();
        saveDb();
        const hydrated = hydrateFriendship(exists);
        emitToUser(targetId, 'friend:updated', { friendship: hydrated });
        emitToUser(user.id, 'friend:updated', { friendship: hydrated });
        emitToUser(targetId, 'notification:new', {
          id: crypto.randomUUID(),
          recipient_id: targetId,
          sender_id: user.id,
          title: 'New Friend Request',
          body: `${user.full_name} sent you a friend request.`,
          is_broadcast: false,
          is_read: false,
          created_at: new Date().toISOString(),
        });
        return res.json({ friendship: hydrated });
      }
      return res.json({ friendship: hydrateFriendship(exists) });
    }
    const f: StoredFriendship = {
      id: crypto.randomUUID(),
      requester_id: user.id,
      addressee_id: targetId,
      status: 'pending',
      created_at: new Date().toISOString(),
    };
    db.friendships.push(f);
    saveDb();
    const hydrated = hydrateFriendship(f);
    emitToUser(targetId, 'friend:updated', { friendship: hydrated });
    emitToUser(user.id, 'friend:updated', { friendship: hydrated });
    emitToUser(targetId, 'notification:new', {
      id: crypto.randomUUID(),
      recipient_id: targetId,
      sender_id: user.id,
      title: 'New Friend Request',
      body: `${user.full_name} sent you a friend request.`,
      is_broadcast: false,
      is_read: false,
      created_at: new Date().toISOString(),
    });
    res.status(201).json({ friendship: hydrated });
  });

  app.post('/api/friends/:id/respond', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const f = db.friendships.find((x) => x.id === req.params.id && x.addressee_id === user.id);
    if (!f) return res.status(404).json({ error: 'Request not found.' });
    if (f.status !== 'pending') {
      return res.status(400).json({ error: 'This friend request has already been handled.' });
    }
    const accept = req.body?.action === 'accept';
    f.status = accept ? 'accepted' : 'declined';
    if (accept) {
      // Credit +1 follower specifically to the person who sent the request
      creditFollowers(f.requester_id, 1);
      user.following_count += 1;
      emitToUser(f.requester_id, 'notification:new', {
        id: crypto.randomUUID(),
        recipient_id: f.requester_id,
        sender_id: user.id,
        title: 'Friend Request Accepted',
        body: `${user.full_name} accepted your friend request! You gained +1 follower and can chat now.`,
        is_broadcast: false,
        is_read: false,
        created_at: new Date().toISOString(),
      });
    }
    saveDb();
    const hydrated = hydrateFriendship(f);
    emitToUser(f.requester_id, 'friend:updated', { friendship: hydrated });
    emitToUser(f.addressee_id, 'friend:updated', { friendship: hydrated });
    res.json({ friendship: hydrated });
  });

  app.post('/api/friends/:id/cancel', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const idx = db.friendships.findIndex(
      (x) => x.id === req.params.id && x.requester_id === user.id && x.status === 'pending'
    );
    if (idx < 0) return res.status(404).json({ error: 'Pending request not found.' });
    const [removed] = db.friendships.splice(idx, 1);
    saveDb();
    emitToUser(removed.requester_id, 'friend:updated', { deleted_id: removed.id });
    emitToUser(removed.addressee_id, 'friend:updated', { deleted_id: removed.id });
    res.json({ cancelled: true, id: removed.id });
  });

  app.get('/api/messages/:peerId', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const peerId = req.params.peerId;
    const thread = db.messages
      .filter(
        (m) =>
          (m.sender_id === user.id && m.receiver_id === peerId) ||
          (m.sender_id === peerId && m.receiver_id === user.id)
      )
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    res.json({ messages: thread });
  });

  app.post('/api/messages', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { receiver_id, body, media_type, media_url, media_name } = req.body || {};
    const cleanBody = String(body || '').trim();
    const validMediaUrl =
      typeof media_url === 'string' && isAllowedUploadedMediaUrl(media_url)
        ? media_url.trim()
        : null;
    const validMediaType: 'text' | 'image' | 'video' | 'audio' =
      validMediaUrl && (media_type === 'image' || media_type === 'video' || media_type === 'audio')
        ? media_type
        : 'text';
    if (!receiver_id || (!cleanBody && !validMediaUrl)) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }

    const friendship = db.friendships.find(
      (f) =>
        (f.requester_id === user.id && f.addressee_id === receiver_id) ||
        (f.requester_id === receiver_id && f.addressee_id === user.id)
    );
    if (!friendship || friendship.status === 'declined') {
      return res.status(403).json({ error: 'Add this person as a friend first to send a message.' });
    }
    if (friendship.status === 'pending' && friendship.addressee_id === user.id) {
      return res.status(403).json({ error: 'Accept this friend request before replying.' });
    }
    const msg: StoredMessage = {
      id: crypto.randomUUID(),
      sender_id: user.id,
      receiver_id,
      body: cleanBody.slice(0, 1500),
      media_type: validMediaType,
      media_url: validMediaUrl,
      media_name:
        typeof media_name === 'string' && media_name.trim()
          ? media_name.trim().slice(0, 120)
          : null,
      is_read: false,
      created_at: new Date().toISOString(),
    };
    db.messages.push(msg);
    saveDb();
    emitToUser(receiver_id, 'message:new', msg);
    emitToUser(user.id, 'message:new', msg);
    res.status(201).json({ message: msg });
  });

  // ---- WHATSAPP-STYLE GROUP CHATS ----
  app.get('/api/chat-groups', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const groups = db.chat_groups
      .filter((g) => g.member_ids.includes(user.id))
      .map(hydrateChatGroup)
      .sort((a, b) => {
        const tsA = Date.parse(a.last_message?.created_at || a.created_at) || 0;
        const tsB = Date.parse(b.last_message?.created_at || b.created_at) || 0;
        return tsB - tsA;
      });
    res.json({ groups });
  });

  app.post('/api/chat-groups', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) {
      return res.status(400).json({ error: 'Please enter a group name.' });
    }
    const rawAvatar = typeof req.body?.avatar_url === 'string' ? req.body.avatar_url.trim() : '';
    const avatarUrl =
      rawAvatar && (isAllowedUploadedMediaUrl(rawAvatar) || sanitizeUrl(rawAvatar))
        ? rawAvatar
        : '';
    const rawMembers = Array.isArray(req.body?.member_ids) ? req.body.member_ids : [];
    const validIds = new Set<string>([user.id]);
    for (const id of rawMembers) {
      const cleanId = String(id || '').trim();
      if (cleanId && db.users.some((u) => u.id === cleanId && !u.is_blocked)) {
        validIds.add(cleanId);
      }
    }
    if (validIds.size < 2) {
      return res.status(400).json({ error: 'Select at least one friend to create a group chat.' });
    }
    const grp = {
      id: crypto.randomUUID(),
      name,
      avatar_url: avatarUrl,
      creator_id: user.id,
      member_ids: Array.from(validIds),
      created_at: new Date().toISOString(),
    };
    db.chat_groups.push(grp);
    saveDb();
    const hydrated = hydrateChatGroup(grp);
    broadcastToChatGroup(grp.id, 'chat_group:created', { group: hydrated });
    res.status(201).json({ group: hydrated });
  });

  app.get('/api/chat-groups/:id/messages', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grp = db.chat_groups.find((g) => g.id === req.params.id);
    if (!grp || !grp.member_ids.includes(user.id)) {
      return res.status(404).json({ error: 'Group chat not found.' });
    }
    const messages = db.chat_group_messages
      .filter((m) => m.group_id === grp.id)
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    res.json({ messages, active_call: serializeGroupCall(grp.id) });
  });

  app.post('/api/chat-groups/:id/messages', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grp = db.chat_groups.find((g) => g.id === req.params.id);
    if (!grp || !grp.member_ids.includes(user.id)) {
      return res.status(404).json({ error: 'Group chat not found.' });
    }
    const { body, media_type, media_url, media_name } = req.body || {};
    const cleanBody = String(body || '').trim();
    const validMediaUrl =
      typeof media_url === 'string' && isAllowedUploadedMediaUrl(media_url)
        ? media_url.trim()
        : null;
    const validMediaType: 'text' | 'image' | 'video' | 'audio' =
      validMediaUrl && (media_type === 'image' || media_type === 'video' || media_type === 'audio')
        ? media_type
        : 'text';
    if (!cleanBody && !validMediaUrl) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }
    const msg = {
      id: crypto.randomUUID(),
      group_id: grp.id,
      sender_id: user.id,
      sender_name: user.full_name,
      sender_avatar: user.avatar_url || '',
      body: cleanBody.slice(0, 1500),
      media_type: validMediaType,
      media_url: validMediaUrl,
      media_name:
        typeof media_name === 'string' && media_name.trim()
          ? media_name.trim().slice(0, 120)
          : null,
      created_at: new Date().toISOString(),
    };
    db.chat_group_messages.push(msg);
    saveDb();
    broadcastToChatGroup(grp.id, 'group_message:new', msg);
    res.status(201).json({ message: msg });
  });

  app.post('/api/chat-groups/:id/members', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grp = db.chat_groups.find((g) => g.id === req.params.id);
    if (!grp || !grp.member_ids.includes(user.id)) {
      return res.status(404).json({ error: 'Group chat not found.' });
    }
    const incoming = Array.isArray(req.body?.member_ids) ? req.body.member_ids : [];
    const existing = new Set(grp.member_ids);
    for (const id of incoming) {
      const cleanId = String(id || '').trim();
      if (cleanId && db.users.some((u) => u.id === cleanId && !u.is_blocked)) {
        existing.add(cleanId);
      }
    }
    grp.member_ids = Array.from(existing);
    saveDb();
    const hydrated = hydrateChatGroup(grp);
    broadcastToChatGroup(grp.id, 'chat_group:updated', { group: hydrated });
    res.json({ group: hydrated });
  });

  app.post('/api/chat-groups/:id/leave', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grpIdx = db.chat_groups.findIndex((g) => g.id === req.params.id);
    if (grpIdx === -1) return res.status(404).json({ error: 'Group chat not found.' });
    const grp = db.chat_groups[grpIdx];
    if (!grp.member_ids.includes(user.id)) {
      return res.status(403).json({ error: 'You are not in this group.' });
    }
    removeUserFromGroupCall(grp.id, user.id);
    grp.member_ids = grp.member_ids.filter((id) => id !== user.id);
    if (grp.member_ids.length === 0) {
      db.chat_groups.splice(grpIdx, 1);
      db.chat_group_messages = db.chat_group_messages.filter((m) => m.group_id !== grp.id);
    } else {
      if (grp.creator_id === user.id) {
        grp.creator_id = grp.member_ids[0];
      }
      const hydrated = hydrateChatGroup(grp);
      broadcastToChatGroup(grp.id, 'chat_group:updated', { group: hydrated });
    }
    saveDb();
    res.json({ ok: true });
  });

  // Update group name / group icon (creator or super admin)
  app.patch('/api/chat-groups/:id', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grp = db.chat_groups.find((g) => g.id === req.params.id);
    if (!grp || !grp.member_ids.includes(user.id)) {
      return res.status(404).json({ error: 'Group chat not found.' });
    }
    const isAllowed = grp.creator_id === user.id || (user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone));
    if (!isAllowed) {
      return res.status(403).json({ error: 'Only the group creator can edit group settings.' });
    }
    if (req.body?.name !== undefined) {
      const nextName = String(req.body.name || '').trim().slice(0, 80);
      if (!nextName) return res.status(400).json({ error: 'Group name cannot be empty.' });
      grp.name = nextName;
    }
    if (req.body?.avatar_url !== undefined) {
      const rawAvatar = String(req.body.avatar_url || '').trim();
      if (!rawAvatar) {
        grp.avatar_url = '';
      } else if (isAllowedUploadedMediaUrl(rawAvatar) || sanitizeUrl(rawAvatar)) {
        grp.avatar_url = rawAvatar;
      } else {
        return res.status(400).json({ error: 'Invalid group icon URL.' });
      }
    }
    saveDb();
    const hydrated = hydrateChatGroup(grp);
    broadcastToChatGroup(grp.id, 'chat_group:updated', { group: hydrated });
    res.json({ group: hydrated });
  });

  // Remove a member from group chat (creator or super admin)
  app.delete('/api/chat-groups/:id/members/:memberId', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grp = db.chat_groups.find((g) => g.id === req.params.id);
    if (!grp || !grp.member_ids.includes(user.id)) {
      return res.status(404).json({ error: 'Group chat not found.' });
    }
    const isAllowed = grp.creator_id === user.id || (user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone));
    if (!isAllowed) {
      return res.status(403).json({ error: 'Only the group creator can remove members.' });
    }
    const memberId = String(req.params.memberId || '').trim();
    if (!memberId || memberId === user.id) {
      return res.status(400).json({ error: 'Use Leave Group to remove yourself.' });
    }
    if (!grp.member_ids.includes(memberId)) {
      return res.status(404).json({ error: 'Member not found in this group.' });
    }
    removeUserFromGroupCall(grp.id, memberId);
    grp.member_ids = grp.member_ids.filter((id) => id !== memberId);
    saveDb();
    emitToUser(memberId, 'chat_group:removed', { group_id: grp.id, group_name: grp.name });
    const hydrated = hydrateChatGroup(grp);
    broadcastToChatGroup(grp.id, 'chat_group:updated', { group: hydrated });
    res.json({ group: hydrated });
  });

  // Delete entire group chat (creator or super admin)
  app.delete('/api/chat-groups/:id', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const grpIdx = db.chat_groups.findIndex((g) => g.id === req.params.id);
    if (grpIdx === -1) return res.status(404).json({ error: 'Group chat not found.' });
    const grp = db.chat_groups[grpIdx];
    const isAllowed = grp.creator_id === user.id || (user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone));
    if (!isAllowed) {
      return res.status(403).json({ error: 'Only the group creator can delete this group.' });
    }
    const formerMembers = [...grp.member_ids];
    for (const mid of formerMembers) {
      removeUserFromGroupCall(grp.id, mid);
    }
    activeGroupCalls.delete(grp.id);
    db.chat_groups.splice(grpIdx, 1);
    db.chat_group_messages = db.chat_group_messages.filter((m) => m.group_id !== grp.id);
    saveDb();
    for (const mid of formerMembers) {
      emitToUser(mid, 'chat_group:removed', { group_id: grp.id, group_name: grp.name });
    }
    res.json({ ok: true });
  });

  // REST fallback for WebRTC call & group call signaling (works even while WS reconnects)
  app.post('/api/calls/signal', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const event = String(req.body?.event || '').trim();
    const payload = (req.body?.payload || {}) as Record<string, unknown>;
    if (!event) return res.status(400).json({ error: 'Missing signaling event.' });
    const result = handleCallSignal(user.id, event, payload);
    res.json(result);
  });

  // ---- MONETIZATION, PAYOUT METHODS, WITHDRAWALS, REPORTS, INBOX ----
  app.get('/api/monetization', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const availability = paymentAvailabilityPayload();
    if (!availability.monetization_enabled) {
      return res.json({
        available: false,
        payment_availability: availability,
        earnings: null,
        ledger: [],
        payout_methods: [],
        withdrawals: [],
      });
    }
    const earnings = calculateUserEarnings(user, req.query.native === '1');
    const ledger = db.ledger.filter((l) => l.user_id === user.id).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const payoutMethods = db.payout_methods.filter((p) => p.user_id === user.id);
    const withdrawals = db.withdrawals.filter((w) => w.user_id === user.id).sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    res.json({
      available: true,
      payment_availability: availability,
      earnings,
      ledger,
      payout_methods: payoutMethods,
      withdrawals,
    });
  });

  // ---- GLOBAL VERIFICATION CHECKOUT (PayPal / Flutterwave / Paystack / Crypto) ----
  async function getPayPalAccessToken(): Promise<string | null> {
    const clientId = db.admin_settings.paypal_client_id || process.env.PAYPAL_CLIENT_ID || '';
    const secret = db.admin_settings.paypal_secret || process.env.PAYPAL_SECRET || '';
    if (!clientId || !secret) return null;
    const base = db.admin_settings.paypal_mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
    const auth = Buffer.from(`${clientId}:${secret}`).toString('base64');
    const resp = await fetch(`${base}/v1/oauth2/token`, {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials',
    });
    if (!resp.ok) return null;
    const json = (await resp.json()) as { access_token?: string };
    return json.access_token || null;
  }

  app.post('/api/payments/verification/initiate', requireAuth, async (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { provider, currency = 'USD' } = req.body || {};
    const availability = paymentAvailabilityPayload();
    if (!availability.monetization_enabled || !availability.engagement_verification_enabled) {
      return res.status(403).json({ error: 'Verification payments are currently unavailable.' });
    }
    const appBase = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
    const txRef = `h3_${provider}_${user.id.slice(0, 6)}_${Date.now()}`;

    try {
      if (provider === 'paypal') {
        if (!availability.paypal_enabled) return res.status(403).json({ error: 'PayPal is currently disabled.' });
        const token = await getPayPalAccessToken();
        if (!token) return res.status(502).json({ error: 'PayPal API credentials could not authenticate.' });
        const base = db.admin_settings.paypal_mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
        const orderResp = await fetch(`${base}/v2/checkout/orders`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            intent: 'CAPTURE',
            purchase_units: [{ reference_id: txRef, amount: { currency_code: 'USD', value: '1.00' }, description: 'Hash3 Media Account Verification' }],
            application_context: {
              return_url: `${appBase}/?payment=paypal&status=success`,
              cancel_url: `${appBase}/?payment=paypal&status=cancelled`,
              user_action: 'PAY_NOW',
            },
          }),
        });
        const order = (await orderResp.json()) as { id?: string; links?: Array<{ rel: string; href: string }> };
        const approveLink = order.links?.find((l) => l.rel === 'approve')?.href;
        if (!orderResp.ok || !approveLink) return res.status(502).json({ error: 'Could not start PayPal checkout.' });
        user.verification_status = 'pending';
        saveDb();
        return res.json({ redirect_url: approveLink, reference: order.id || txRef, provider: 'paypal' });
      }

      if (provider === 'paystack') {
        if (!availability.paystack_enabled) return res.status(403).json({ error: 'Paystack is currently disabled.' });
        const secret = db.admin_settings.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY || '';
        const isUsd = currency === 'USD';
        const resp = await fetch('https://api.paystack.co/transaction/initialize', {
          method: 'POST',
          headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: user.email || `${user.username}@hash3media.app`,
            amount: isUsd ? 100 : db.admin_settings.verification_fee_ngn * 100,
            currency: isUsd ? 'USD' : 'NGN',
            reference: txRef,
            callback_url: `${appBase}/?payment=paystack&status=success&reference=${encodeURIComponent(txRef)}`,
          }),
        });
        const json = (await resp.json()) as { status?: boolean; data?: { authorization_url?: string; reference?: string }; message?: string };
        if (!resp.ok || !json.status || !json.data?.authorization_url) {
          return res.status(502).json({ error: json.message || 'Could not initialize Paystack checkout.' });
        }
        user.verification_status = 'pending';
        saveDb();
        return res.json({ redirect_url: json.data.authorization_url, reference: json.data.reference || txRef, provider: 'paystack' });
      }

      if (provider === 'flutterwave') {
        if (!availability.flutterwave_enabled) return res.status(403).json({ error: 'Flutterwave is currently disabled.' });
        const secret = db.admin_settings.flutterwave_secret_key || process.env.FLUTTERWAVE_SECRET_KEY || '';
        const isUsd = currency === 'USD';
        const resp = await fetch('https://api.flutterwave.com/v3/payments', {
          method: 'POST',
          headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tx_ref: txRef,
            amount: isUsd ? '1' : String(db.admin_settings.verification_fee_ngn),
            currency: isUsd ? 'USD' : 'NGN',
            payment_options: 'card,banktransfer,ussd,mobilemoneyghana,mpesa',
            redirect_url: `${appBase}/?payment=flutterwave&status=success&reference=${encodeURIComponent(txRef)}`,
            customer: { email: user.email || `${user.username}@hash3media.app`, name: user.full_name, phonenumber: user.phone || '' },
            customizations: { title: 'Hash3 Media Verification', description: 'One-time creator verification ($1 USD / ₦1,550)' },
          }),
        });
        const json = (await resp.json()) as { status?: string; data?: { link?: string }; message?: string };
        if (!resp.ok || json.status !== 'success' || !json.data?.link) {
          return res.status(502).json({ error: json.message || 'Could not initialize Flutterwave checkout.' });
        }
        user.verification_status = 'pending';
        saveDb();
        return res.json({ redirect_url: json.data.link, reference: txRef, provider: 'flutterwave' });
      }

      if (provider === 'crypto') {
        if (!availability.crypto_enabled || !availability.crypto_wallet_address) {
          return res.status(403).json({ error: 'Crypto payments are currently disabled.' });
        }
        return res.json({
          provider: 'crypto',
          wallet_address: availability.crypto_wallet_address,
          network: availability.crypto_network || 'solana',
          amount_usd: 1.0,
          reference: txRef,
        });
      }

      return res.status(400).json({ error: 'Unsupported payment provider.' });
    } catch {
      return res.status(502).json({ error: 'Payment gateway error. Please try again.' });
    }
  });

  app.post('/api/payments/verification/confirm', requireAuth, async (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { provider, status, reference, token: paypalOrderId, transaction_id } = req.body || {};

    if (status === 'cancelled' || status === 'failed') {
      user.verification_status = 'rejected';
      saveDb();
      emitToUser(user.id, 'notification:new', {
        id: crypto.randomUUID(),
        recipient_id: user.id,
        sender_id: null,
        title: 'Verification Declined',
        body: 'Your verification transaction was cancelled or failed.',
        is_broadcast: false,
        is_read: false,
        created_at: new Date().toISOString(),
      });
      return res.json({ approved: false, user: publicProfile(user) });
    }

    try {
      let approved = false;
      if (provider === 'paypal' && paypalOrderId) {
        const access = await getPayPalAccessToken();
        if (access) {
          const base = db.admin_settings.paypal_mode === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';
          const cap = await fetch(`${base}/v2/checkout/orders/${encodeURIComponent(String(paypalOrderId))}/capture`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${access}`, 'Content-Type': 'application/json' },
          });
          const data = (await cap.json()) as { status?: string };
          approved = cap.ok && data.status === 'COMPLETED';
        }
      } else if (provider === 'paystack' && reference) {
        const secret = db.admin_settings.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY || '';
        const vr = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(String(reference))}`, {
          headers: { Authorization: `Bearer ${secret}` },
        });
        const data = (await vr.json()) as { status?: boolean; data?: { status?: string } };
        approved = vr.ok && Boolean(data.status) && data.data?.status === 'success';
      } else if (provider === 'flutterwave' && transaction_id) {
        const secret = db.admin_settings.flutterwave_secret_key || process.env.FLUTTERWAVE_SECRET_KEY || '';
        const vr = await fetch(`https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(transaction_id))}/verify`, {
          headers: { Authorization: `Bearer ${secret}` },
        });
        const data = (await vr.json()) as { status?: string; data?: { status?: string } };
        approved = vr.ok && data.status === 'success' && data.data?.status === 'successful';
      }

      if (approved) {
        user.is_verified = true;
        user.verification_status = 'verified';
        user.verification_paid_at = new Date().toISOString();
      } else {
        user.verification_status = 'rejected';
      }
      saveDb();
      emitToUser(user.id, 'notification:new', {
        id: crypto.randomUUID(),
        recipient_id: user.id,
        sender_id: null,
        title: approved ? 'Verification Approved' : 'Verification Declined',
        body: approved
          ? 'Your payment was confirmed and your account is now verified.'
          : 'Your payment could not be verified and was declined.',
        is_broadcast: false,
        is_read: false,
        created_at: new Date().toISOString(),
      });
      return res.json({ approved, user: publicProfile(user) });
    } catch {
      user.verification_status = 'rejected';
      saveDb();
      return res.status(502).json({ approved: false, error: 'Could not verify transaction status.', user: publicProfile(user) });
    }
  });

  app.post('/api/payout-methods', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { method_type, label, details } = req.body || {};
    if (!['bank_card', 'paypal', 'solana'].includes(method_type) || !label?.trim()) {
      return res.status(400).json({ error: 'Choose a valid payout method and label.' });
    }
    const pm: StoredPayoutMethod = {
      id: crypto.randomUUID(),
      user_id: user.id,
      method_type,
      label: String(label).trim().slice(0, 80),
      details: details && typeof details === 'object' ? details : {},
      is_default: true,
      created_at: new Date().toISOString(),
    };
    db.payout_methods.forEach((p) => { if (p.user_id === user.id) p.is_default = false; });
    db.payout_methods.push(pm);
    saveDb();
    res.status(201).json({ payout_method: pm });
  });

  app.post('/api/withdrawals', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { method_type, destination, amount_usd } = req.body || {};
    const amount = Number(amount_usd);
    if (!['bank_card', 'paypal', 'solana'].includes(method_type) || !String(destination || '').trim()) {
      return res.status(400).json({ error: 'Select a payout method and destination.' });
    }
    if (isNaN(amount) || amount < db.admin_settings.min_withdrawal_usd) {
      return res.status(400).json({ error: `Minimum withdrawal is $${db.admin_settings.min_withdrawal_usd.toFixed(2)}.` });
    }
    if (amount > user.monetization_balance_usd) {
      return res.status(400).json({ error: 'Amount exceeds available balance.' });
    }
    user.monetization_balance_usd = Number((user.monetization_balance_usd - amount).toFixed(2));
    const w: StoredWithdrawal = {
      id: crypto.randomUUID(),
      user_id: user.id,
      method_type,
      destination: String(destination).trim().slice(0, 140),
      amount_usd: amount,
      status: 'pending',
      admin_note: '',
      created_at: new Date().toISOString(),
      processed_at: null,
    };
    db.withdrawals.push(w);
    db.ledger.push({
      id: crypto.randomUUID(),
      user_id: user.id,
      source_type: 'withdrawal',
      post_id: null,
      amount_usd: -amount,
      description: `Withdrawal request via ${method_type.replace('_', ' ')}`,
      created_at: w.created_at,
    });
    saveDb();
    res.status(201).json({ withdrawal: w, user: publicProfile(user) });
  });

  app.post('/api/reports', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const { target_type = 'general', target_id = '', subject, details } = req.body || {};
    if (!String(subject || '').trim() || !String(details || '').trim()) {
      return res.status(400).json({ error: 'Subject and details are required.' });
    }
    const r: StoredReport = {
      id: crypto.randomUUID(),
      reporter_id: user.id,
      target_type: ['general', 'user', 'post', 'page', 'group', 'channel', 'payment'].includes(target_type) ? target_type : 'general',
      target_id: String(target_id).slice(0, 80),
      subject: String(subject).trim().slice(0, 120),
      details: String(details).trim().slice(0, 1500),
      status: 'open',
      created_at: new Date().toISOString(),
    };
    db.reports.push(r);
    saveDb();
    res.status(201).json({ report: r });
  });

  app.get('/api/inbox', requireAuth, (req, res) => {
    const user = (req as express.Request & { authUser: StoredUser }).authUser;
    const announcements = db.announcements.slice().sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const notifications = db.notifications
      .filter((n) => n.is_broadcast || n.recipient_id === user.id)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .map((n) => ({
        id: n.id,
        recipient_id: n.recipient_id,
        sender_id: n.sender_id,
        title: n.title,
        body: n.body,
        is_broadcast: n.is_broadcast,
        is_read: n.read_by.includes(user.id),
        created_at: n.created_at,
      }));
    res.json({ announcements, notifications });
  });

  // ---- ADMIN PANEL (LOCKED TO kecoruzejeb66@gmail.com OR 08062410733) ----
  app.get('/api/admin/overview', requireAdmin, (_req, res) => {
    const totalSharedMb = db.users.reduce((acc, u) => acc + u.wifi_shared_mb, 0);
    const totalUsers = db.users.length;
    const otpBrevoToday = db.otp_email_logs.filter((l) => l.sent_date === todayKey() && l.provider === 'brevo').length;
    res.json({
      users: db.users.map(publicProfile),
      posts: db.posts.map((p) => hydratePost(p, null)),
      ads: db.video_ads,
      pages: db.pages.map((p) => ({ ...p, owner_name: db.users.find((u) => u.id === p.owner_id)?.full_name || 'Creator' })),
      groups: db.groups.map((g) => hydrateGroup(g, '')),
      channels: db.channels.map((c) => hydrateChannel(c, '')),
      reports: db.reports.map((r) => ({ ...r, reporter_name: db.users.find((u) => u.id === r.reporter_id)?.full_name || 'Member' })),
      withdrawals: db.withdrawals.map((w) => {
        const u = db.users.find((x) => x.id === w.user_id);
        return { ...w, user_name: u?.full_name || 'Member', user_username: u?.username || 'member' };
      }),
      announcements: db.announcements,
      site_config: db.site_config,
      bandwidth: {
        total_shared_mb: totalSharedMb,
        total_shared_gb: Number((totalSharedMb / 1024).toFixed(2)),
        total_users: totalUsers,
        proxy_threshold: db.admin_settings.proxy_threshold,
        threshold_reached: totalUsers >= db.admin_settings.proxy_threshold,
      },
      settings: {
        proxy_threshold: db.admin_settings.proxy_threshold,
        proxy_enabled: db.admin_settings.proxy_enabled,
        proxy_provider: db.admin_settings.proxy_provider,
        proxy_endpoint: db.admin_settings.proxy_endpoint,
        apk_download_url: db.admin_settings.apk_download_url,
        verification_fee_ngn: db.admin_settings.verification_fee_ngn,
        min_withdrawal_usd: db.admin_settings.min_withdrawal_usd,
        proxy_username_masked: (db.admin_settings.proxy_username || process.env.OXYLABS_USERNAME || process.env.BRIGHT_DATA_USERNAME || '').slice(0, 3)
          ? `${(db.admin_settings.proxy_username || process.env.OXYLABS_USERNAME || process.env.BRIGHT_DATA_USERNAME || '').slice(0, 3)}***`
          : '',
        proxy_credentials_configured: Boolean(
          (db.admin_settings.proxy_username && db.admin_settings.proxy_password) ||
            (process.env.OXYLABS_USERNAME && process.env.OXYLABS_PASSWORD) ||
            (process.env.BRIGHT_DATA_USERNAME && process.env.BRIGHT_DATA_PASSWORD)
        ),
        monetization_enabled: Boolean(db.admin_settings.monetization_enabled),
        engagement_verification_enabled: Boolean(db.admin_settings.engagement_verification_enabled),
        paypal_enabled: Boolean(db.admin_settings.paypal_enabled),
        paypal_mode: db.admin_settings.paypal_mode || 'sandbox',
        paypal_configured: Boolean(
          (db.admin_settings.paypal_client_id && db.admin_settings.paypal_secret) ||
            (process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_SECRET)
        ),
        paystack_enabled: Boolean(db.admin_settings.paystack_enabled),
        paystack_configured: Boolean(db.admin_settings.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY),
        flutterwave_enabled: Boolean(db.admin_settings.flutterwave_enabled),
        flutterwave_configured: Boolean(db.admin_settings.flutterwave_secret_key || process.env.FLUTTERWAVE_SECRET_KEY),
        crypto_enabled: Boolean(db.admin_settings.crypto_enabled),
        crypto_wallet_address: db.admin_settings.crypto_wallet_address || '',
        crypto_network: db.admin_settings.crypto_network || 'solana',
        brevo_configured: Boolean(getBrevoConfig().apiKey && !getBrevoConfig().apiKey.startsWith('xsmtpsib-')),
        brevo_sender_email: getBrevoConfig().senderEmail,
        supabase_configured: getSupabaseServerConfig().valid && supabaseLiveStatus.configured,
        supabase_live_verified: supabaseLiveStatus.live_verified,
        supabase_error: supabaseLiveStatus.error,
        supabase_last_synced_at: supabaseLiveStatus.last_synced_at,
        posts_cleared_at: db.admin_settings.posts_cleared_at || null,
        firebase_configured: Boolean(firebaseProjectId),
        firebase_project_id: firebaseProjectId,
        otp_sent_today_brevo: otpBrevoToday,
        otp_daily_cap: BREVO_DAILY_CAP,
      },
    });
  });

  app.post('/api/admin/users/:id/block', requireAdmin, (req, res) => {
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    if (isSuperAdminIdentity(target.email, target.phone)) return res.status(400).json({ error: 'Super-admin cannot be blocked.' });
    target.is_blocked = Boolean(req.body?.blocked);
    saveDb();
    res.json({ user: publicProfile(target) });
  });

  app.post('/api/admin/users/:id/clear-vpn', requireAdmin, (req, res) => {
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    target.vpn_minutes_used = 0;
    target.restricted_until = null;
    saveDb();
    res.json({ user: publicProfile(target) });
  });

  app.post('/api/admin/users/:id/verify', requireAdmin, (req, res) => {
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const approved = Boolean(req.body?.approved);
    target.is_verified = approved;
    target.verification_status = approved ? 'verified' : 'rejected';
    target.verification_paid_at = approved ? new Date().toISOString() : null;
    saveDb();
    emitToUser(target.id, 'notification:new', {
      title: approved ? 'Verification Approved' : 'Verification Declined',
      body: approved ? 'Your ₦1,550 / $1 creator verification is approved.' : 'Verification declined.',
    });
    res.json({ user: publicProfile(target) });
  });

  app.post('/api/admin/users/:id/reward', requireAdmin, (req, res) => {
    const admin = (req as express.Request & { authUser: StoredUser }).authUser;
    const target = db.users.find((u) => u.id === req.params.id);
    if (!target) return res.status(404).json({ error: 'User not found.' });
    const amountUsd = Math.max(0, Number(req.body?.amount_usd || 0));
    const followersBonus = Math.max(0, Math.floor(Number(req.body?.followers_bonus || 0)));
    const reason = String(req.body?.reason || 'Admin creator reward').trim().slice(0, 160);
    if (amountUsd <= 0 && followersBonus <= 0) return res.status(400).json({ error: 'Enter cash or follower bonus.' });
    const now = new Date().toISOString();
    if (amountUsd > 0) {
      const rounded = Number(amountUsd.toFixed(2));
      target.monetization_balance_usd = Number((target.monetization_balance_usd + rounded).toFixed(2));
      target.lifetime_earnings_usd = Number((target.lifetime_earnings_usd + rounded).toFixed(2));
      db.ledger.push({ id: crypto.randomUUID(), user_id: target.id, source_type: 'adjustment', post_id: null, amount_usd: rounded, description: `Reward from Admin: ${reason}`, created_at: now });
      if (target.referred_by && target.is_verified) {
        const refUser = db.users.find((u) => u.id === target.referred_by);
        const refRec = db.referrals.find((r) => r.referred_id === target.id);
        if (refUser && refRec) {
          const comm = Number((rounded * 0.3).toFixed(2));
          refUser.monetization_balance_usd = Number((refUser.monetization_balance_usd + comm).toFixed(2));
          refUser.lifetime_earnings_usd = Number((refUser.lifetime_earnings_usd + comm).toFixed(2));
          refRec.total_commission_usd = Number((refRec.total_commission_usd + comm).toFixed(2));
          db.ledger.push({ id: crypto.randomUUID(), user_id: refUser.id, source_type: 'referral_commission', post_id: null, amount_usd: comm, description: `30% referral commission from ${target.full_name}`, created_at: now });
        }
      }
    }
    if (followersBonus > 0) creditFollowers(target.id, followersBonus);
    db.notifications.push({
      id: crypto.randomUUID(),
      recipient_id: target.id,
      sender_id: admin.id,
      title: 'You received a reward!',
      body: `${amountUsd > 0 ? `$${amountUsd.toFixed(2)} ` : ''}${followersBonus > 0 ? `+${followersBonus} followers ` : ''}— ${reason}`,
      is_broadcast: false,
      read_by: [],
      created_at: now,
    });
    saveDb();
    res.json({ user: publicProfile(target) });
  });

  // Ads Manager
  app.post('/api/admin/ads', requireAdmin, (req, res) => {
    const { post_id, title, sponsor_name, click_url = '', cta_label = 'Learn More', cpm_usd = 2.0 } = req.body || {};
    const post = db.posts.find((p) => p.id === post_id);
    if (!post) return res.status(404).json({ error: 'Target post not found.' });
    if (!String(title || '').trim() || !String(sponsor_name || '').trim()) {
      return res.status(400).json({ error: 'Ad title and sponsor name are required.' });
    }
    const ad: StoredVideoAd = {
      id: crypto.randomUUID(),
      post_id: post.id,
      creator_id: post.author_id,
      title: String(title).trim().slice(0, 100),
      sponsor_name: String(sponsor_name).trim().slice(0, 80),
      click_url: sanitizeUrl(click_url) || '',
      cta_label: String(cta_label || 'Learn More').trim().slice(0, 40) || 'Learn More',
      cpm_usd: Math.max(0.1, Number(cpm_usd) || 2.0),
      impressions: 0,
      is_active: true,
      created_at: new Date().toISOString(),
    };
    db.video_ads.push(ad);
    saveDb();
    res.status(201).json({ ad });
  });

  app.delete('/api/admin/ads/:id', requireAdmin, (req, res) => {
    db.video_ads = db.video_ads.filter((a) => a.id !== req.params.id);
    saveDb();
    res.json({ success: true });
  });

  app.post('/api/admin/pages/:id/block', requireAdmin, (req, res) => {
    const p = db.pages.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: 'Page not found.' });
    p.is_blocked = Boolean(req.body?.blocked);
    saveDb();
    res.json({ page: p });
  });

  app.post('/api/admin/groups/:id/block', requireAdmin, (req, res) => {
    const g = db.groups.find((x) => x.id === req.params.id);
    if (!g) return res.status(404).json({ error: 'Group not found.' });
    g.is_blocked = Boolean(req.body?.blocked);
    saveDb();
    res.json({ group: g });
  });

  app.post('/api/admin/channels/:id/block', requireAdmin, (req, res) => {
    const c = db.channels.find((x) => x.id === req.params.id);
    if (!c) return res.status(404).json({ error: 'Channel not found.' });
    c.is_blocked = Boolean(req.body?.blocked);
    saveDb();
    res.json({ channel: c });
  });

  app.post('/api/admin/withdrawals/:id/process', requireAdmin, (req, res) => {
    const w = db.withdrawals.find((x) => x.id === req.params.id);
    if (!w) return res.status(404).json({ error: 'Withdrawal not found.' });
    const status = req.body?.status === 'approved' ? 'approved' : 'rejected';
    w.status = status;
    w.admin_note = String(req.body?.admin_note || '').slice(0, 200);
    w.processed_at = new Date().toISOString();
    if (status === 'rejected') {
      const u = db.users.find((x) => x.id === w.user_id);
      if (u) u.monetization_balance_usd = Number((u.monetization_balance_usd + w.amount_usd).toFixed(2));
    }
    saveDb();
    res.json({ withdrawal: w });
  });

  app.post('/api/admin/announcements', requireAdmin, (req, res) => {
    const admin = (req as express.Request & { authUser: StoredUser }).authUser;
    const { title, body } = req.body || {};
    if (!String(title || '').trim() || !String(body || '').trim()) return res.status(400).json({ error: 'Title and message required.' });
    const a: StoredAnnouncement = { id: crypto.randomUUID(), admin_id: admin.id, title: String(title).trim().slice(0, 120), body: String(body).trim().slice(0, 2000), created_at: new Date().toISOString() };
    db.announcements.push(a);
    saveDb();
    broadcastAll('announcement:new', a);
    res.status(201).json({ announcement: a });
  });

  app.post('/api/admin/notifications', requireAdmin, (req, res) => {
    const admin = (req as express.Request & { authUser: StoredUser }).authUser;
    const { recipient_id, title, body, is_broadcast } = req.body || {};
    if (!String(title || '').trim() || !String(body || '').trim()) return res.status(400).json({ error: 'Title and message required.' });
    const n: StoredNotification = { id: crypto.randomUUID(), recipient_id: is_broadcast ? null : String(recipient_id || ''), sender_id: admin.id, title: String(title).trim().slice(0, 120), body: String(body).trim().slice(0, 1500), is_broadcast: Boolean(is_broadcast), read_by: [], created_at: new Date().toISOString() };
    db.notifications.push(n);
    saveDb();
    if (n.is_broadcast) broadcastAll('notification:new', n);
    else if (n.recipient_id) emitToUser(n.recipient_id, 'notification:new', n);
    res.status(201).json({ notification: n });
  });

  // Admin Monetization & Global Payment Controls (all disabled until enabled by Admin)
  app.post('/api/admin/monetization/toggle', requireAdmin, (req, res) => {
    const { monetization_enabled, engagement_verification_enabled } = req.body || {};
    if (monetization_enabled !== undefined) {
      db.admin_settings.monetization_enabled = Boolean(monetization_enabled);
    }
    if (engagement_verification_enabled !== undefined) {
      db.admin_settings.engagement_verification_enabled = Boolean(engagement_verification_enabled);
    }
    saveDb();
    broadcastAll('payment_availability:updated', paymentAvailabilityPayload());
    res.json({
      monetization_enabled: db.admin_settings.monetization_enabled,
      engagement_verification_enabled: db.admin_settings.engagement_verification_enabled,
      payment_availability: paymentAvailabilityPayload(),
    });
  });

  app.post('/api/admin/payments/config', requireAdmin, (req, res) => {
    const {
      paypal_enabled,
      paypal_mode,
      paypal_client_id,
      paypal_secret,
      paystack_enabled,
      paystack_secret_key,
      paystack_public_key,
      flutterwave_enabled,
      flutterwave_secret_key,
      flutterwave_public_key,
      crypto_enabled,
      crypto_wallet_address,
      crypto_network,
    } = req.body || {};

    if (paypal_enabled !== undefined) db.admin_settings.paypal_enabled = Boolean(paypal_enabled);
    if (paypal_mode === 'live' || paypal_mode === 'sandbox') db.admin_settings.paypal_mode = paypal_mode;
    if (paypal_client_id?.trim()) db.admin_settings.paypal_client_id = String(paypal_client_id).trim();
    if (paypal_secret?.trim()) db.admin_settings.paypal_secret = String(paypal_secret).trim();

    if (paystack_enabled !== undefined) db.admin_settings.paystack_enabled = Boolean(paystack_enabled);
    if (paystack_secret_key?.trim()) db.admin_settings.paystack_secret_key = String(paystack_secret_key).trim();
    if (paystack_public_key?.trim()) db.admin_settings.paystack_public_key = String(paystack_public_key).trim();

    if (flutterwave_enabled !== undefined) db.admin_settings.flutterwave_enabled = Boolean(flutterwave_enabled);
    if (flutterwave_secret_key?.trim()) db.admin_settings.flutterwave_secret_key = String(flutterwave_secret_key).trim();
    if (flutterwave_public_key?.trim()) db.admin_settings.flutterwave_public_key = String(flutterwave_public_key).trim();

    if (crypto_enabled !== undefined) db.admin_settings.crypto_enabled = Boolean(crypto_enabled);
    if (crypto_wallet_address !== undefined) db.admin_settings.crypto_wallet_address = String(crypto_wallet_address).trim();
    if (['solana', 'usdt_trc20', 'ethereum'].includes(crypto_network)) {
      db.admin_settings.crypto_network = crypto_network;
    }

    saveDb();
    broadcastAll('payment_availability:updated', paymentAvailabilityPayload());
    res.json({
      payment_availability: paymentAvailabilityPayload(),
      paypal_configured: Boolean(db.admin_settings.paypal_client_id && db.admin_settings.paypal_secret),
      paystack_configured: Boolean(db.admin_settings.paystack_secret_key || process.env.PAYSTACK_SECRET_KEY),
      flutterwave_configured: Boolean(db.admin_settings.flutterwave_secret_key || process.env.FLUTTERWAVE_SECRET_KEY),
    });
  });

  app.post('/api/admin/brevo/test', requireAdmin, async (_req, res) => {
    const { apiKey, senderEmail } = getBrevoConfig();
    if (!apiKey) {
      return res.status(400).json({ ok: false, error: 'BREVO_API_KEY is missing from server Secrets.' });
    }
    if (apiKey.startsWith('xsmtpsib-')) {
      return res.status(400).json({
        ok: false,
        error: 'You pasted a Brevo SMTP key (xsmtpsib-...). Please use a Brevo API v3 key (xkeysib-...).',
      });
    }
    try {
      const [acctResp, sendersResp] = await Promise.all([
        fetch('https://api.brevo.com/v3/account', {
          headers: { 'api-key': apiKey, accept: 'application/json' },
        }),
        fetch('https://api.brevo.com/v3/senders', {
          headers: { 'api-key': apiKey, accept: 'application/json' },
        }),
      ]);
      if (!acctResp.ok) {
        const err = (await acctResp.json().catch(() => ({}))) as { message?: string };
        return res.status(400).json({
          ok: false,
          error: `Brevo rejected API key (${acctResp.status}): ${err.message || 'Unauthorized'}`,
        });
      }
      const acct = (await acctResp.json()) as { email?: string; companyName?: string };
      const sendersJson = sendersResp.ok
        ? ((await sendersResp.json()) as { senders?: Array<{ email: string; active: boolean }> })
        : { senders: [] };
      const activeSenders = (sendersJson.senders || []).filter((s) => s.active).map((s) => s.email);
      const senderVerified = activeSenders.some(
        (e) => e.toLowerCase() === senderEmail.toLowerCase()
      );
      return res.json({
        ok: true,
        account_email: acct.email || '',
        sender_email: senderEmail,
        sender_verified: senderVerified,
        active_senders: activeSenders,
      });
    } catch (err) {
      return res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Could not reach Brevo API.',
      });
    }
  });

  app.post('/api/admin/proxy/connect', requireAdmin, (req, res) => {
    const { provider, endpoint, username, password, enabled } = req.body || {};
    const validProvider = provider === 'bright_data' ? 'bright_data' : 'oxylabs';
    db.admin_settings.proxy_provider = validProvider;
    db.admin_settings.proxy_endpoint = String(endpoint || '').trim() || (validProvider === 'bright_data' ? 'brd.superproxy.io:22225' : 'pr.oxylabs.io:7777');
    if (username?.trim()) db.admin_settings.proxy_username = String(username).trim().slice(0, 120);
    if (password?.trim()) db.admin_settings.proxy_password = String(password).trim().slice(0, 200);
    const hasCreds = Boolean(
      (db.admin_settings.proxy_username && db.admin_settings.proxy_password) ||
        (process.env.OXYLABS_USERNAME && process.env.OXYLABS_PASSWORD) ||
        (process.env.BRIGHT_DATA_USERNAME && process.env.BRIGHT_DATA_PASSWORD)
    );
    if (enabled !== undefined) {
      if (enabled && !hasCreds) return res.status(400).json({ error: 'Enter proxy username and password first.' });
      db.admin_settings.proxy_enabled = Boolean(enabled);
    }
    saveDb();
    res.json({ connected: hasCreds, proxy_provider: db.admin_settings.proxy_provider, proxy_endpoint: db.admin_settings.proxy_endpoint, proxy_enabled: db.admin_settings.proxy_enabled });
  });

  app.patch('/api/admin/settings', requireAdmin, (req, res) => {
    const { apk_download_url } = req.body || {};
    if (apk_download_url !== undefined) {
      const safe = sanitizeUrl(apk_download_url);
      if (apk_download_url && !safe) return res.status(400).json({ error: 'Invalid APK URL.' });
      db.admin_settings.apk_download_url = safe || '';
    }
    saveDb();
    res.json({ apk_download_url: db.admin_settings.apk_download_url });
  });

  // ---- IN-APP AI WEB EDITOR (WEB ONLY, SERVER-SIDE GEMINI INTERACTIONS API) ----
  app.patch('/api/admin/site-config', requireAdmin, (req, res) => {
    const body = req.body || {};
    db.site_config = {
      ...db.site_config,
      primary_color: sanitizeHexColor(body.primary_color, db.site_config.primary_color),
      canvas_color: sanitizeHexColor(body.canvas_color, db.site_config.canvas_color),
      hero_kicker: body.hero_kicker !== undefined ? String(body.hero_kicker).slice(0, 80) : db.site_config.hero_kicker,
      hero_title: body.hero_title !== undefined ? String(body.hero_title).slice(0, 140) : db.site_config.hero_title,
      hero_subtitle: body.hero_subtitle !== undefined ? String(body.hero_subtitle).slice(0, 320) : db.site_config.hero_subtitle,
      banner_text: body.banner_text !== undefined ? String(body.banner_text).slice(0, 180) : db.site_config.banner_text,
      banner_enabled: body.banner_enabled !== undefined ? Boolean(body.banner_enabled) : db.site_config.banner_enabled,
      show_stories_bar: body.show_stories_bar !== undefined ? Boolean(body.show_stories_bar) : db.site_config.show_stories_bar,
      show_guest_feeds: body.show_guest_feeds !== undefined ? Boolean(body.show_guest_feeds) : db.site_config.show_guest_feeds,
      updated_at: new Date().toISOString(),
    };
    saveDb();
    broadcastAll('site_config:updated', db.site_config);
    res.json({ site_config: db.site_config });
  });

  app.post('/api/admin/site-config/ai-edit', requireAdmin, async (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) return res.status(400).json({ error: 'Describe the Web App change you want to apply.' });
    if (!aiClient) {
      return res.status(503).json({
        error: 'Gemini AI editor requires GEMINI_API_KEY in server Secrets. You can still edit the fields manually below.',
      });
    }
    try {
      const interaction = await aiClient.interactions.create({
        model: 'gemini-helium',
        store: false,
        system_instruction:
          'You update the dynamic site_config JSON for the Hash3 Media Web App. Return ONLY updated valid fields matching the schema. Keep hex colors readable with high contrast.',
        input: `Current config: ${JSON.stringify(db.site_config)}\nRequested change: ${prompt}`,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              primary_color: { type: 'string' },
              canvas_color: { type: 'string' },
              hero_kicker: { type: 'string' },
              hero_title: { type: 'string' },
              hero_subtitle: { type: 'string' },
              banner_text: { type: 'string' },
              banner_enabled: { type: 'boolean' },
              show_stories_bar: { type: 'boolean' },
              show_guest_feeds: { type: 'boolean' },
            },
          },
        },
      });

      const patch = JSON.parse(interaction.output_text?.trim() || '{}') as Partial<StoredSiteConfig>;
      db.site_config = {
        ...db.site_config,
        primary_color: sanitizeHexColor(patch.primary_color, db.site_config.primary_color),
        canvas_color: sanitizeHexColor(patch.canvas_color, db.site_config.canvas_color),
        hero_kicker: patch.hero_kicker ? String(patch.hero_kicker).slice(0, 80) : db.site_config.hero_kicker,
        hero_title: patch.hero_title ? String(patch.hero_title).slice(0, 140) : db.site_config.hero_title,
        hero_subtitle: patch.hero_subtitle ? String(patch.hero_subtitle).slice(0, 320) : db.site_config.hero_subtitle,
        banner_text: patch.banner_text !== undefined ? String(patch.banner_text).slice(0, 180) : db.site_config.banner_text,
        banner_enabled: patch.banner_enabled !== undefined ? Boolean(patch.banner_enabled) : db.site_config.banner_enabled,
        show_stories_bar: patch.show_stories_bar !== undefined ? Boolean(patch.show_stories_bar) : db.site_config.show_stories_bar,
        show_guest_feeds: patch.show_guest_feeds !== undefined ? Boolean(patch.show_guest_feeds) : db.site_config.show_guest_feeds,
        updated_at: new Date().toISOString(),
      };
      saveDb();
      broadcastAll('site_config:updated', db.site_config);
      res.json({ site_config: db.site_config });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'AI editor request failed.' });
    }
  });

  // ---- GITLAB OAUTH 2.0 & CI/CD APK BUILDER ----
  const GITLAB_AUTHORIZE_URL = 'https://gitlab.com/oauth/authorize';
  const GITLAB_DEVICE_AUTH_URL = 'https://gitlab.com/oauth/authorize_device';
  const GITLAB_TOKEN_URL = 'https://gitlab.com/oauth/token';
  const GITLAB_API_BASE = 'https://gitlab.com/api/v4';
  const GITLAB_SCOPE = 'api';
  const gitlabDeviceFlows = ((
    globalThis as typeof globalThis & {
      __gitlabDeviceFlows?: Map<
        string,
        { deviceCode: string; expiresAt: number; adminUserId: string }
      >;
    }
  ).__gitlabDeviceFlows ??= new Map());
  const GITLAB_STATE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };
  // ---- ADMIN 10 AUTO ACCOUNTS & BULK VIDEO PUBLISHING (UP TO 300 VIDEOS) ----
  app.get('/api/admin/auto-accounts', requireAdmin, (_req, res) => {
    const nowMs = Date.now();
    const accounts = getAutoAccountUsers().map((u) => ({
      ...publicProfile(u),
      posts_count: db.posts.filter((p) => p.author_id === u.id).length,
      statuses_count: db.statuses.filter((s) => s.author_id === u.id && new Date(s.expires_at).getTime() > nowMs).length,
      channels_count: db.channels.filter((c) => c.owner_id === u.id || c.admin_ids.includes(u.id)).length,
      groups_count: db.groups.filter((g) => g.owner_id === u.id || g.members.includes(u.id)).length,
    }));
    res.json({ accounts });
  });

  app.get('/api/admin/auto-accounts/communities', requireAdmin, (_req, res) => {
    res.json({
      channels: db.channels.filter((c) => !c.is_blocked).map((c) => ({
        id: c.id,
        name: c.name,
        owner_id: c.owner_id,
        followers_count: c.followers.length,
        posts_count: c.posts.length,
      })),
      groups: db.groups.filter((g) => !g.is_blocked).map((g) => ({
        id: g.id,
        name: g.name,
        owner_id: g.owner_id,
        privacy: g.privacy,
        members_count: g.members.length,
        posts_count: (g.posts || []).length,
      })),
    });
  });

  app.post('/api/admin/auto-accounts/login', requireAdmin, (req, res) => {
    const accountId = String(req.body?.account_id || '').trim();
    const target = getAutoAccountUsers().find((u) => u.id === accountId);
    if (!target) {
      return res.status(404).json({ error: 'Auto account not found.' });
    }
    const token = signToken(target);
    setSessionCookie(req, res, token);
    res.json({ token, user: publicProfile(target) });
  });

  app.patch('/api/admin/auto-accounts/:id/profile', requireAdmin, (req, res) => {
    const target = getAutoAccountUsers().find((u) => u.id === String(req.params.id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Auto account not found.' });
    }
    const { avatar_url, cover_url, bio, first_name, last_name } = req.body || {};
    if (first_name !== undefined && String(first_name).trim()) {
      target.first_name = String(first_name).trim().slice(0, 60);
    }
    if (last_name !== undefined) {
      target.last_name = String(last_name).trim().slice(0, 60);
    }
    target.full_name = `${target.first_name} ${target.last_name}`.trim();
    if (bio !== undefined) {
      target.bio = String(bio).trim().slice(0, 280);
    }
    if (avatar_url !== undefined) {
      const raw = String(avatar_url || '').trim();
      if (raw && !isAllowedUploadedMediaUrl(raw) && !sanitizeUrl(raw)) {
        return res.status(400).json({ error: 'Invalid profile picture URL.' });
      }
      target.avatar_url = raw;
    }
    if (cover_url !== undefined) {
      const raw = String(cover_url || '').trim();
      if (raw && !isAllowedUploadedMediaUrl(raw) && !sanitizeUrl(raw)) {
        return res.status(400).json({ error: 'Invalid cover picture URL.' });
      }
      target.cover_url = raw;
    }
    saveDb();
    res.json({ account: publicProfile(target) });
  });

  app.get('/api/admin/auto-accounts/:id/peers', requireAdmin, (req, res) => {
    const target = getAutoAccountUsers().find((u) => u.id === String(req.params.id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Auto account not found.' });
    }
    const peers = db.users
      .filter((u) => u.id !== target.id && !u.is_blocked)
      .map((u) => {
        const fsRow = db.friendships.find(
          (f) =>
            (f.requester_id === target.id && f.addressee_id === u.id) ||
            (f.requester_id === u.id && f.addressee_id === target.id)
        );
        return {
          ...publicProfile(u),
          friendship_status: fsRow?.status || 'none',
        };
      });
    res.json({ peers });
  });

  app.get('/api/admin/auto-accounts/:id/messages/:peerId', requireAdmin, (req, res) => {
    const target = getAutoAccountUsers().find((u) => u.id === String(req.params.id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Auto account not found.' });
    }
    const peerId = String(req.params.peerId || '').trim();
    const thread = db.messages
      .filter(
        (m) =>
          (m.sender_id === target.id && m.receiver_id === peerId) ||
          (m.sender_id === peerId && m.receiver_id === target.id)
      )
      .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    res.json({ messages: thread });
  });

  app.post('/api/admin/auto-accounts/:id/messages', requireAdmin, (req, res) => {
    const target = getAutoAccountUsers().find((u) => u.id === String(req.params.id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Auto account not found.' });
    }
    const { receiver_id, body, media_type, media_url, media_name } = req.body || {};
    const peerId = String(receiver_id || '').trim();
    const receiver = db.users.find((u) => u.id === peerId);
    if (!receiver || peerId === target.id) {
      return res.status(404).json({ error: 'Select a valid friend or user to message.' });
    }
    const cleanBody = String(body || '').trim();
    const validMediaUrl =
      typeof media_url === 'string' && isAllowedUploadedMediaUrl(media_url)
        ? media_url.trim()
        : null;
    const validMediaType: 'text' | 'image' | 'video' | 'audio' =
      validMediaUrl && (media_type === 'image' || media_type === 'video' || media_type === 'audio')
        ? media_type
        : 'text';
    if (!cleanBody && !validMediaUrl) {
      return res.status(400).json({ error: 'Message cannot be empty.' });
    }

    // Ensure a friendship record exists so the recipient sees the chat and can accept to reply
    let friendship = db.friendships.find(
      (f) =>
        (f.requester_id === target.id && f.addressee_id === peerId) ||
        (f.requester_id === peerId && f.addressee_id === target.id)
    );
    if (!friendship) {
      friendship = {
        id: crypto.randomUUID(),
        requester_id: target.id,
        addressee_id: peerId,
        status: 'pending',
        created_at: new Date().toISOString(),
      };
      db.friendships.push(friendship);
      emitToUser(peerId, 'friend:updated', { friendship });
    }

    const msg: StoredMessage = {
      id: crypto.randomUUID(),
      sender_id: target.id,
      receiver_id: peerId,
      body: cleanBody.slice(0, 1500),
      media_type: validMediaType,
      media_url: validMediaUrl,
      media_name:
        typeof media_name === 'string' && media_name.trim()
          ? media_name.trim().slice(0, 120)
          : null,
      is_read: false,
      created_at: new Date().toISOString(),
    };
    db.messages.push(msg);
    saveDb();
    emitToUser(peerId, 'message:new', msg);
    emitToUser(target.id, 'message:new', msg);
    res.status(201).json({ message: msg });
  });

  // ---- ADMIN FULL-STACK APK SOURCE CODE EXPORT (NO SECRETS / NO .ENV / NO .DATA) ----
  function getSafeBundleFiles() {
    const blockedNames = new Set(['bun.lock', 'package-lock.json', 'yarn.lock', 'session-secret', 'security_spec.md']);
    return collectWorkspaceFilesForGitLab()
      .filter((f) => {
        const lower = f.file_path.toLowerCase();
        const base = path.basename(lower);
        if (blockedNames.has(base)) return false;
        if (base.startsWith('.env') && base !== '.env.example') return false;
        if (lower.includes('.data/') || lower.includes('node_modules/') || lower.includes('dist/')) return false;
        return true;
      })
      .sort((a, b) => a.file_path.localeCompare(b.file_path));
  }

  function getSafeSourceCodeFiles() {
    return getSafeBundleFiles().filter((f) => f.encoding === 'text');
  }

  function resolveLiveApkBackendUrl(req: express.Request): string {
    const originHeader = String(req.headers.origin || '').trim().replace(/\/+$/, '');
    const appUrlEnv = cleanEnv(process.env.APP_URL).replace(/\/+$/, '');
    const candidate = originHeader || appUrlEnv;
    if (
      candidate.startsWith('https://') &&
      !candidate.includes('ais-dev-') &&
      !candidate.includes('localhost')
    ) {
      return candidate;
    }
    return 'https://hash3media.ai.studio';
  }

  app.get('/api/admin/source-code', requireAdmin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const liveBackendUrl = resolveLiveApkBackendUrl(req);
    const files = getSafeSourceCodeFiles().map((f) => ({
      path: f.file_path,
      size: Buffer.byteLength(f.content, 'utf8'),
      lines: f.content.split('\n').length,
    }));
    const buildGuide = [
      '# Hash3 Media — Build Android APK (Zero-Error Guide)',
      '',
      '## Option A — Fast 1-Command Extract & Local APK Build',
      '1. Click "Download Unpack Script (.mjs)" above and save it into an empty folder.',
      '2. Extract all updated files & image assets automatically:',
      '   node hash3-media-unpack.mjs',
      '3. Install dependencies cleanly:',
      '   npm install --legacy-peer-deps',
      '4. Build the web bundle for Android APK (connected to your live backend):',
      `   VITE_IS_APK=true VITE_API_BASE_URL=${liveBackendUrl} npm run build`,
      '5. Sync Capacitor Android & native Google/camera plugins:',
      '   npx cap add android   # only the first time',
      '   npx cap sync android',
      '   mkdir -p android/app/src/main/java/com/hash3media/app',
      '   cp native-android/MainActivity.java android/app/src/main/java/com/hash3media/app/',
      '   cp native-android/NativeGoogleAuthPlugin.java android/app/src/main/java/com/hash3media/app/',
      '6. Build the APK with Gradle (or open android/ in Android Studio):',
      '   cd android && ./gradlew assembleDebug',
      '   APK Output: android/app/build/outputs/apk/debug/app-debug.apk',
      '',
      '## Option B — Automatic Cloud APK Build (No Android Studio Needed)',
      'Push the extracted folder to GitHub, GitLab, or Bitrise:',
      '- GitHub Actions uses .github/workflows/build-android-apk.yml automatically',
      '- GitLab CI uses .gitlab-ci.yml automatically (or push from Bandwidth & APK tab)',
      '- Bitrise uses bitrise.yml automatically',
      '',
      'Live Sync: After every edit you publish on the web, reopen this tab and click',
      'Refresh Files / Download Unpack Script / Copy All Code to get the newest code.',
      'Note: Live secrets (.env, API keys, .data/) are automatically excluded for safety.',
    ].join('\n');
    res.json({
      total_files: files.length,
      total_bytes: files.reduce((sum, f) => sum + f.size, 0),
      updated_at: new Date().toISOString(),
      files,
      build_guide: buildGuide,
    });
  });

  app.get('/api/admin/source-code/file', requireAdmin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const requestedPath = String(req.query.path || '').trim();
    if (!requestedPath || requestedPath.includes('..')) {
      return res.status(400).json({ error: 'Invalid file path.' });
    }
    const found = getSafeSourceCodeFiles().find((f) => f.file_path === requestedPath);
    if (!found) {
      return res.status(404).json({ error: 'Source file not found or excluded for security.' });
    }
    res.json({
      path: found.file_path,
      content: found.content,
      size: Buffer.byteLength(found.content, 'utf8'),
    });
  });

  app.get('/api/admin/source-code/bundle', requireAdmin, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    const format = String(req.query.format || 'txt').toLowerCase();
    const liveBackendUrl = resolveLiveApkBackendUrl(req);
    if (format === 'unpack') {
      const allFiles = getSafeBundleFiles();
      const payloadJson = JSON.stringify({
        app: 'Hash3 Media',
        exported_at: new Date().toISOString(),
        shared_api_base: liveBackendUrl,
        files: allFiles.map((f) => ({
          path: f.file_path,
          encoding: f.encoding,
          content: f.content,
        })),
      });
      const script = [
        '#!/usr/bin/env node',
        '// Hash3 Media — Self-Extracting Full-Stack & Android APK Source Bundle',
        `// Exported at: ${new Date().toISOString()}`,
        'import fs from "node:fs";',
        'import path from "node:path";',
        `const BUNDLE = ${payloadJson};`,
        'let count = 0;',
        'for (const f of BUNDLE.files) {',
        '  if (!f.path || f.path.includes("..")) continue;',
        '  const dest = path.resolve(process.cwd(), f.path);',
        '  if (!dest.startsWith(process.cwd() + path.sep)) continue;',
        '  fs.mkdirSync(path.dirname(dest), { recursive: true });',
        '  fs.writeFileSync(dest, f.encoding === "base64" ? Buffer.from(f.content, "base64") : f.content, f.encoding === "base64" ? undefined : "utf8");',
        '  count++;',
        '}',
        'console.log(`Extracted ${count} Hash3 Media files successfully!`);',
        'console.log("Next steps:");',
        'console.log("  npm install --legacy-peer-deps");',
        `console.log("  VITE_IS_APK=true VITE_API_BASE_URL=${liveBackendUrl} npm run build");`,
        'console.log("  npx cap add android && npx cap sync android");',
        'console.log("  cd android && ./gradlew assembleDebug");',
        '',
      ].join('\n');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="hash3-media-unpack.mjs"');
      return res.send(script);
    }
    if (format === 'json') {
      const allFiles = getSafeBundleFiles();
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="hash3-media-fullstack-source.json"');
      return res.send(
        JSON.stringify(
          {
            app: 'Hash3 Media',
            exported_at: new Date().toISOString(),
            shared_api_base: liveBackendUrl,
            files: allFiles.map((f) => ({
              path: f.file_path,
              file_path: f.file_path,
              encoding: f.encoding,
              content: f.content,
            })),
          },
          null,
          2
        )
      );
    }
    const files = getSafeSourceCodeFiles();
    const txt = files
      .map((f) => `\n\n==================== FILE: ${f.file_path} ====================\n${f.content}`)
      .join('')
      .trimStart();
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="hash3-media-fullstack-source.txt"');
    res.send(txt);
  });

  app.post('/api/admin/auto-accounts/status', requireAdmin, (req, res) => {
    const {
      account_id,
      media_type = 'photo',
      media_url,
      caption = '',
      visibility = 'public',
    } = req.body || {};
    const target = getAutoAccountUsers().find((u) => u.id === String(account_id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Selected auto account not found.' });
    }
    const cleanMediaUrl = typeof media_url === 'string' ? media_url.trim() : '';
    if (!cleanMediaUrl || !isAllowedUploadedMediaUrl(cleanMediaUrl)) {
      return res.status(400).json({ error: 'Please upload a photo or video from your device for the status.' });
    }
    const allowedMedia: 'photo' | 'video' = media_type === 'video' ? 'video' : 'photo';
    const finalVisibility: 'public' | 'followers' = visibility === 'followers' ? 'followers' : 'public';
    const now = new Date();
    const status: StoredStatus = {
      id: crypto.randomUUID(),
      author_id: target.id,
      media_type: allowedMedia,
      media_url: cleanMediaUrl,
      caption: String(caption || '').trim().slice(0, 500),
      visibility: finalVisibility,
      music_type: 'none',
      music_id: null,
      music_title: null,
      music_url: null,
      created_at: now.toISOString(),
      expires_at: new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString(),
    };
    const nowMs = now.getTime();
    db.statuses = db.statuses.filter((s) => new Date(s.expires_at).getTime() > nowMs);
    db.statuses.push(status);
    saveDb();
    const hydrated = hydrateStatus(status);
    if (finalVisibility === 'public') {
      broadcastAll('status:new', hydrated);
    }
    res.status(201).json({ status: hydrated });
  });

  app.post('/api/admin/auto-accounts/channels', requireAdmin, (req, res) => {
    const { account_id, name, bio = '', categories = [], icon_url = '', cover_url = '' } = req.body || {};
    const target = getAutoAccountUsers().find((u) => u.id === String(account_id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Selected auto account not found.' });
    }
    if (!String(name || '').trim()) {
      return res.status(400).json({ error: 'Channel name is required.' });
    }
    const channel: StoredChannel = {
      id: crypto.randomUUID(),
      owner_id: target.id,
      name: String(name).trim().slice(0, 80),
      icon_url: sanitizeUrl(icon_url) || '',
      cover_url: sanitizeUrl(cover_url) || '',
      bio: String(bio || '').trim().slice(0, 350),
      categories: Array.isArray(categories) ? categories.slice(0, 5).map(String) : ['Community'],
      admin_ids: [target.id],
      followers: [target.id],
      posts: [],
      is_blocked: false,
      created_at: new Date().toISOString(),
    };
    db.channels.push(channel);
    saveDb();
    res.status(201).json({ channel: hydrateChannel(channel, target.id) });
  });

  app.post('/api/admin/auto-accounts/channels/:id/post', requireAdmin, (req, res) => {
    const { account_id, body = '', media_url, media_type } = req.body || {};
    const target = getAutoAccountUsers().find((u) => u.id === String(account_id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Selected auto account not found.' });
    }
    const ch = db.channels.find((c) => c.id === req.params.id);
    if (!ch || ch.is_blocked) {
      return res.status(404).json({ error: 'Channel not found.' });
    }
    if (!ch.admin_ids.includes(target.id)) {
      ch.admin_ids.push(target.id);
    }
    if (!ch.followers.includes(target.id)) {
      ch.followers.push(target.id);
    }
    const cleanBody = String(body || '').trim();
    const safeMediaUrl = media_url && isAllowedUploadedMediaUrl(String(media_url)) ? String(media_url).trim() : null;
    if (!cleanBody && !safeMediaUrl) {
      return res.status(400).json({ error: 'Write something or attach a photo/video.' });
    }
    const resolvedType: 'text' | 'photo' | 'video' | 'reel' =
      safeMediaUrl && (media_type === 'photo' || media_type === 'video' || media_type === 'reel')
        ? media_type
        : safeMediaUrl
        ? 'photo'
        : 'text';
    const nowIso = new Date().toISOString();
    const cpId = crypto.randomUUID();
    ch.posts.push({
      id: cpId,
      channel_id: ch.id,
      author_id: target.id,
      author_name: target.full_name,
      body: cleanBody.slice(0, 1500),
      media_type: resolvedType,
      media_url: safeMediaUrl,
      created_at: nowIso,
    });
    db.posts.push({
      id: crypto.randomUUID(),
      author_id: target.id,
      feed_type: resolvedType === 'reel' ? 'reel' : resolvedType === 'video' ? 'video' : 'home',
      media_type: resolvedType,
      visibility: 'public',
      caption: cleanBody.slice(0, 1500),
      media_url: safeMediaUrl,
      views_count: 1,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      is_public_broadcast: true,
      liked_by: [],
      saved_by: [],
      viewed_by: [],
      comments: [],
      source_type: 'channel',
      source_id: ch.id,
      source_post_id: cpId,
      created_at: nowIso,
    });
    saveDb();
    res.status(201).json({ channel: hydrateChannel(ch, target.id) });
  });

  app.post('/api/admin/auto-accounts/groups', requireAdmin, (req, res) => {
    const { account_id, name, description = '', bio = '', privacy = 'public', icon_url = '', cover_url = '' } = req.body || {};
    const target = getAutoAccountUsers().find((u) => u.id === String(account_id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Selected auto account not found.' });
    }
    if (!String(name || '').trim()) {
      return res.status(400).json({ error: 'Group name is required.' });
    }
    const group: StoredGroup = {
      id: crypto.randomUUID(),
      owner_id: target.id,
      name: String(name).trim().slice(0, 80),
      icon_url: sanitizeUrl(icon_url) || '',
      cover_url: sanitizeUrl(cover_url) || '',
      description: String(description).trim().slice(0, 300),
      bio: String(bio).trim().slice(0, 200),
      privacy: privacy === 'private' ? 'private' : 'public',
      members: [target.id],
      posts: [],
      is_blocked: false,
      created_at: new Date().toISOString(),
    };
    db.groups.push(group);
    saveDb();
    res.status(201).json({ group: hydrateGroup(group, target.id) });
  });

  app.post('/api/admin/auto-accounts/groups/:id/post', requireAdmin, (req, res) => {
    const { account_id, body = '', media_url, media_type } = req.body || {};
    const target = getAutoAccountUsers().find((u) => u.id === String(account_id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Selected auto account not found.' });
    }
    const group = db.groups.find((g) => g.id === req.params.id);
    if (!group || group.is_blocked) {
      return res.status(404).json({ error: 'Group not found.' });
    }
    if (!group.members.includes(target.id)) {
      group.members.push(target.id);
    }
    const cleanBody = String(body || '').trim();
    const safeMediaUrl = media_url && isAllowedUploadedMediaUrl(String(media_url)) ? String(media_url).trim() : null;
    if (!cleanBody && !safeMediaUrl) {
      return res.status(400).json({ error: 'Write something or attach a photo/video.' });
    }
    const resolvedType: 'text' | 'photo' | 'video' =
      safeMediaUrl && (media_type === 'photo' || media_type === 'video')
        ? media_type
        : safeMediaUrl
        ? 'photo'
        : 'text';
    if (!group.posts) group.posts = [];
    const nowIso = new Date().toISOString();
    const gpId = crypto.randomUUID();
    group.posts.push({
      id: gpId,
      group_id: group.id,
      author_id: target.id,
      author_name: target.full_name,
      author_avatar: target.avatar_url || '',
      body: cleanBody.slice(0, 1000),
      media_type: resolvedType,
      media_url: safeMediaUrl,
      is_announcement: false,
      created_at: nowIso,
    });
    db.posts.push({
      id: crypto.randomUUID(),
      author_id: target.id,
      feed_type: 'home',
      media_type: resolvedType,
      visibility: 'public',
      caption: cleanBody.slice(0, 1000),
      media_url: safeMediaUrl,
      views_count: 1,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      is_public_broadcast: group.privacy === 'public',
      liked_by: [],
      saved_by: [],
      viewed_by: [],
      comments: [],
      source_type: 'group',
      source_id: group.id,
      source_post_id: gpId,
      created_at: nowIso,
    });
    saveDb();
    res.status(201).json({ group: hydrateGroup(group, target.id) });
  });

  app.post('/api/admin/auto-accounts/post', requireAdmin, (req, res) => {
    const {
      account_id,
      feed_type = 'home',
      media_type = 'text',
      caption = '',
      media_url,
    } = req.body || {};
    const target = getAutoAccountUsers().find((u) => u.id === String(account_id || '').trim());
    if (!target) {
      return res.status(404).json({ error: 'Selected auto account not found.' });
    }

    let cleanMediaUrl: string | null = null;
    if (media_url !== undefined && media_url !== null && String(media_url).trim() !== '') {
      const rawUrl = String(media_url).trim();
      if (!isAllowedUploadedMediaUrl(rawUrl)) {
        return res.status(400).json({ error: 'Only uploaded media files from device are allowed.' });
      }
      cleanMediaUrl = rawUrl;
    }
    if (!String(caption).trim() && !cleanMediaUrl) {
      return res.status(400).json({ error: 'Enter a caption or upload a photo/video.' });
    }

    const allowedFeeds = ['home', 'video', 'reel'];
    const allowedMedia = ['text', 'photo', 'video', 'reel'];
    const post: StoredPost = {
      id: crypto.randomUUID(),
      author_id: target.id,
      feed_type: allowedFeeds.includes(feed_type) ? feed_type : 'home',
      media_type: allowedMedia.includes(media_type) ? media_type : cleanMediaUrl ? 'video' : 'text',
      visibility: 'public',
      caption: String(caption).trim().slice(0, 2000),
      media_url: cleanMediaUrl,
      views_count: 1,
      likes_count: 0,
      comments_count: 0,
      shares_count: 0,
      is_public_broadcast: false,
      liked_by: [],
      saved_by: [],
      viewed_by: [],
      comments: [],
      created_at: new Date().toISOString(),
    };
    db.posts.push(post);
    saveDb();
    res.status(201).json({ post: hydratePost(post, target.id) });
  });

  app.post('/api/admin/auto-accounts/bulk-post', requireAdmin, (req, res) => {
    const rawItems = req.body?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      return res.status(400).json({ error: 'Provide at least 1 video post item.' });
    }
    if (rawItems.length > 300) {
      return res.status(400).json({ error: 'Maximum 300 videos allowed per bulk batch.' });
    }

    const autoMap = new Map(getAutoAccountUsers().map((u) => [u.id, u]));
    const allowedFeeds = new Set(['home', 'video', 'reel']);
    const allowedMedia = new Set(['video', 'reel', 'photo', 'text']);
    const createdPosts: ReturnType<typeof hydratePost>[] = [];
    const baseMs = Date.now();

    for (let i = 0; i < rawItems.length; i++) {
      const item = rawItems[i] as {
        account_id?: string;
        media_url?: string;
        caption?: string;
        feed_type?: string;
        media_type?: string;
      };
      const account = autoMap.get(String(item?.account_id || '').trim());
      if (!account) {
        return res.status(400).json({ error: `Invalid auto account on item #${i + 1}.` });
      }
      const mediaUrl = String(item?.media_url || '').trim();
      if (!isAllowedUploadedMediaUrl(mediaUrl)) {
        return res.status(400).json({ error: `Missing uploaded media file on item #${i + 1}.` });
      }
      const feedType = allowedFeeds.has(String(item?.feed_type))
        ? (item.feed_type as 'home' | 'video' | 'reel')
        : 'video';
      const mediaType = allowedMedia.has(String(item?.media_type))
        ? (item.media_type as 'video' | 'reel' | 'photo' | 'text')
        : feedType === 'reel'
        ? 'reel'
        : 'video';

      const post: StoredPost = {
        id: crypto.randomUUID(),
        author_id: account.id,
        feed_type: feedType,
        media_type: mediaType,
        visibility: 'public',
        caption: String(item?.caption || '').trim().slice(0, 2000),
        media_url: mediaUrl,
        views_count: 1,
        likes_count: 0,
        comments_count: 0,
        shares_count: 0,
        is_public_broadcast: false,
        liked_by: [],
        saved_by: [],
        viewed_by: [],
        comments: [],
        created_at: new Date(baseMs + i * 250).toISOString(),
      };
      db.posts.push(post);
      createdPosts.push(hydratePost(post, account.id));
    }

    saveDb();
    res.status(201).json({
      created_count: createdPosts.length,
      posts: createdPosts,
    });
  });

  const GITLAB_SESSION_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };

  async function gitlabApiFetch(token: string, apiPath: string, init: RequestInit = {}) {
    return fetch(`${GITLAB_API_BASE}${apiPath}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...((init.headers as Record<string, string>) || {}),
      },
    });
  }

  app.get('/api/gitlab/auth/url', requireAdmin, (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const clientId = process.env['GITLAB_CLIENT_ID']?.trim();
    const clientSecret = process.env['GITLAB_CLIENT_SECRET']?.trim();
    if (!clientId || !clientSecret) {
      return res.status(500).json({
        error: 'GITLAB_CLIENT_ID and GITLAB_CLIENT_SECRET must be set in Settings > Secrets first.',
      });
    }
    const { state, nonce } = createOAuthState(authUser.id);
    res.cookie(OAUTH_STATE_COOKIE_NAME, nonce, {
      ...GITLAB_STATE_COOKIE_OPTIONS,
      maxAge: 10 * 60 * 1000,
    });
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: getGitLabRedirectUri('/auth/callback'),
      response_type: 'code',
      scope: GITLAB_SCOPE,
      state,
    });
    res.json({ url: `${GITLAB_AUTHORIZE_URL}?${params.toString()}` });
  });

  app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
    const cookies = parseCookies(req);
    const stateNonce = cookies[OAUTH_STATE_COOKIE_NAME];
    res.clearCookie(OAUTH_STATE_COOKIE_NAME, GITLAB_STATE_COOKIE_OPTIONS);

    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    const errorDesc = typeof req.query.error_description === 'string' ? req.query.error_description : '';
    if (errorParam) {
      return res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, errorDesc || errorParam));
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    if (!code) {
      return res
        .status(400)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Missing authorization code from GitLab.'));
    }

    const stateCheck = consumeOAuthState(state, stateNonce);
    if (!stateCheck.valid) {
      return res
        .status(400)
        .type('html')
        .send(
          renderOAuthCallbackHtml(
            false,
            'OAuth verification cookie was missing or expired. Allow cookies for this site and click Connect GitLab again.'
          )
        );
    }

    const clientId = process.env['GITLAB_CLIENT_ID']?.trim();
    const clientSecret = process.env['GITLAB_CLIENT_SECRET']?.trim();
    if (!clientId || !clientSecret) {
      return res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'GitLab OAuth secrets are not configured on the server.'));
    }

    try {
      const tokenRes = await fetch(GITLAB_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          grant_type: 'authorization_code',
          redirect_uri: getGitLabRedirectUri('/auth/callback'),
        }),
      });
      const rawText = await tokenRes.text();
      let tokenData: {
        access_token?: string;
        refresh_token?: string;
        error?: string;
        error_description?: string;
      } = {};
      try {
        tokenData = JSON.parse(rawText);
      } catch {
        return res
          .status(500)
          .type('html')
          .send(renderOAuthCallbackHtml(false, 'Unexpected non-JSON response from GitLab token endpoint.'));
      }

      if (!tokenRes.ok || !tokenData.access_token) {
        return res
          .status(400)
          .type('html')
          .send(
            renderOAuthCallbackHtml(
              false,
              tokenData.error_description || tokenData.error || 'GitLab rejected the authorization code.'
            )
          );
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveGitLabSessionToken(
        sessionId,
        tokenData.access_token,
        tokenData.refresh_token,
        stateCheck.adminUserId
      );
      res.cookie(OAUTH_SESSION_COOKIE_NAME, sessionId, {
        ...GITLAB_SESSION_COOKIE_OPTIONS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
      return res.status(200).type('html').send(renderOAuthCallbackHtml(true));
    } catch {
      return res
        .status(500)
        .type('html')
        .send(renderOAuthCallbackHtml(false, 'Network error while completing GitLab authentication.'));
    }
  });

  app.get('/api/gitlab/auth/status', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const configured = Boolean(
      process.env['GITLAB_CLIENT_ID']?.trim() && process.env['GITLAB_CLIENT_SECRET']?.trim()
    );
    const callback_url = getGitLabRedirectUri('/auth/callback');
    const cookies = parseCookies(req);
    const sessionId = cookies[OAUTH_SESSION_COOKIE_NAME];
    const token = getGitLabSessionToken(sessionId, authUser.id);

    if (!token) {
      return res.json({ configured, connected: false, callback_url, user: null, projects: [] });
    }

    try {
      const userRes = await gitlabApiFetch(token, '/user');
      if (userRes.status === 401) {
        deleteGitLabSessionToken(sessionId, authUser.id);
        res.clearCookie(OAUTH_SESSION_COOKIE_NAME, GITLAB_SESSION_COOKIE_OPTIONS);
        return res.json({ configured, connected: false, callback_url, user: null, projects: [] });
      }
      if (!userRes.ok) {
        return res.json({ configured, connected: false, callback_url, user: null, projects: [] });
      }
      const userData = (await userRes.json()) as {
        id: number;
        username: string;
        name: string;
        avatar_url?: string;
        web_url?: string;
      };

      const projRes = await gitlabApiFetch(
        token,
        '/projects?membership=true&simple=true&per_page=50&order_by=last_activity_at'
      );
      const rawProjects = projRes.ok
        ? ((await projRes.json()) as Array<{
            id: number;
            name: string;
            path: string;
            path_with_namespace: string;
            default_branch?: string;
            web_url: string;
            empty_repo?: boolean;
          }>)
        : [];

      res.json({
        configured,
        connected: true,
        callback_url,
        user: {
          id: userData.id,
          username: userData.username,
          name: userData.name,
          avatar_url: userData.avatar_url || '',
          web_url: userData.web_url || '',
        },
        projects: rawProjects.map((p) => ({
          id: p.id,
          name: p.name,
          path: p.path,
          path_with_namespace: p.path_with_namespace,
          default_branch: p.default_branch || 'main',
          web_url: p.web_url,
          empty_repo: Boolean(p.empty_repo),
        })),
      });
    } catch {
      res.json({ configured, connected: false, callback_url, user: null, projects: [] });
    }
  });

  app.post('/api/gitlab/device/start', requireAdmin, async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const clientId = process.env['GITLAB_CLIENT_ID']?.trim();
    if (!clientId) {
      return res.status(500).json({
        error: 'GITLAB_CLIENT_ID must be set in Settings > Secrets first.',
      });
    }

    try {
      const devRes = await fetch(GITLAB_DEVICE_AUTH_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          client_id: clientId,
          scope: GITLAB_SCOPE,
        }),
      });
      const rawText = await devRes.text();
      let data: {
        device_code?: string;
        user_code?: string;
        verification_uri?: string;
        verification_uri_complete?: string;
        expires_in?: number;
        interval?: number;
        error?: string;
        error_description?: string;
      } = {};
      try {
        data = JSON.parse(rawText);
      } catch {
        return res.status(500).json({
          error: 'Unexpected non-JSON response from GitLab Device Authorization endpoint.',
        });
      }

      if (!devRes.ok || !data.device_code || !data.user_code) {
        const detail = data.error_description || data.error || `HTTP ${devRes.status}`;
        return res.status(400).json({
          error: `GitLab rejected Device Sign-In (${detail}). Open your GitLab OAuth Application, UNCHECK "Confidential", click Save, and try again — or use "Connect GitLab" from your Shared App URL after Publishing.`,
        });
      }

      const now = Date.now();
      for (const [k, entry] of gitlabDeviceFlows.entries()) {
        if (entry.expiresAt <= now) gitlabDeviceFlows.delete(k);
      }
      while (gitlabDeviceFlows.size >= 200) {
        const oldest = gitlabDeviceFlows.keys().next().value;
        if (!oldest) break;
        gitlabDeviceFlows.delete(oldest);
      }

      const flowId = crypto.randomBytes(24).toString('hex');
      const expiresIn = Math.max(60, Math.min(Number(data.expires_in || 600), 1800));
      gitlabDeviceFlows.set(flowId, {
        deviceCode: data.device_code,
        expiresAt: now + expiresIn * 1000,
        adminUserId: authUser.id,
      });

      const verificationUri = data.verification_uri || 'https://gitlab.com/oauth/device';
      const verificationUriComplete =
        data.verification_uri_complete ||
        `${verificationUri}?user_code=${encodeURIComponent(data.user_code)}`;

      return res.json({
        flowId,
        user_code: data.user_code,
        verification_uri: verificationUri,
        verification_uri_complete: verificationUriComplete,
        expires_in: expiresIn,
        interval: Math.max(5, Number(data.interval || 5)),
      });
    } catch {
      return res.status(500).json({
        error: 'Network error while contacting GitLab Device Authorization endpoint.',
      });
    }
  });

  app.post('/api/gitlab/device/poll', requireAdmin, async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const flowId = typeof req.body?.flowId === 'string' ? req.body.flowId.trim() : '';
    if (!flowId) {
      return res.status(400).json({ status: 'error', error: 'Missing Device Flow ID.' });
    }
    const entry = gitlabDeviceFlows.get(flowId);
    if (!entry || entry.adminUserId !== authUser.id) {
      return res.status(400).json({ status: 'error', error: 'Device sign-in session not found. Please start again.' });
    }
    if (entry.expiresAt <= Date.now()) {
      gitlabDeviceFlows.delete(flowId);
      return res.status(400).json({ status: 'error', error: 'Device sign-in code expired. Please start again.' });
    }

    const clientId = process.env['GITLAB_CLIENT_ID']?.trim();
    if (!clientId) {
      return res.status(500).json({ status: 'error', error: 'GITLAB_CLIENT_ID is not configured.' });
    }

    try {
      const tokenRes = await fetch(GITLAB_TOKEN_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          client_id: clientId,
          device_code: entry.deviceCode,
          grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        }),
      });
      const rawText = await tokenRes.text();
      let tokenData: {
        access_token?: string;
        refresh_token?: string;
        error?: string;
        error_description?: string;
      } = {};
      try {
        tokenData = JSON.parse(rawText);
      } catch {
        return res.status(500).json({ status: 'error', error: 'Unexpected response from GitLab token endpoint.' });
      }

      if (tokenRes.ok && tokenData.access_token) {
        gitlabDeviceFlows.delete(flowId);
        const sessionId = crypto.randomBytes(32).toString('hex');
        saveGitLabSessionToken(
          sessionId,
          tokenData.access_token,
          tokenData.refresh_token,
          authUser.id
        );
        res.cookie(OAUTH_SESSION_COOKIE_NAME, sessionId, {
          ...GITLAB_SESSION_COOKIE_OPTIONS,
          maxAge: 7 * 24 * 60 * 60 * 1000,
        });
        return res.json({ status: 'connected' });
      }

      if (tokenData.error === 'authorization_pending' || tokenData.error === 'slow_down') {
        return res.json({ status: 'pending', slow_down: tokenData.error === 'slow_down' });
      }

      gitlabDeviceFlows.delete(flowId);
      return res.status(400).json({
        status: 'error',
        error: tokenData.error_description || tokenData.error || 'GitLab device authorization failed.',
      });
    } catch {
      return res.status(500).json({
        status: 'error',
        error: 'Network error while checking GitLab authorization.',
      });
    }
  });

  app.post('/api/gitlab/auth/logout', requireAdmin, (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const sessionId = parseCookies(req)[OAUTH_SESSION_COOKIE_NAME];
    deleteGitLabSessionToken(sessionId, authUser.id);
    res.clearCookie(OAUTH_SESSION_COOKIE_NAME, GITLAB_SESSION_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  app.post('/api/gitlab/build', requireAdmin, async (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const sessionId = parseCookies(req)[OAUTH_SESSION_COOKIE_NAME];
    const token = getGitLabSessionToken(sessionId, authUser.id);
    if (!token) {
      return res.status(401).json({ error: 'Connect your GitLab account first.' });
    }

    const body = (req.body || {}) as {
      projectId?: number | string;
      projectName?: string;
      branch?: string;
    };

    try {
      type GitLabProject = {
        id: number;
        name: string;
        path: string;
        path_with_namespace: string;
        default_branch?: string;
        web_url: string;
      };
      let project: GitLabProject | null = null;

      if (body.projectId) {
        const pid = encodeURIComponent(String(body.projectId));
        const pRes = await gitlabApiFetch(token, `/projects/${pid}`);
        if (pRes.status === 401) {
          deleteGitLabSessionToken(sessionId);
          res.clearCookie(OAUTH_SESSION_COOKIE_NAME, GITLAB_SESSION_COOKIE_OPTIONS);
          return res.status(401).json({ error: 'GitLab session expired. Please reconnect.' });
        }
        if (!pRes.ok) {
          return res.status(400).json({ error: 'Selected GitLab project could not be accessed.' });
        }
        project = (await pRes.json()) as GitLabProject;
      } else {
        const rawName = String(body.projectName || 'hash3-media-apk').trim();
        const slug =
          rawName
            .toLowerCase()
            .replace(/[^a-z0-9._-]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 60) || 'hash3-media-apk';

        const searchRes = await gitlabApiFetch(
          token,
          `/projects?membership=true&search=${encodeURIComponent(slug)}&simple=true&per_page=20`
        );
        if (searchRes.status === 401) {
          deleteGitLabSessionToken(sessionId);
          res.clearCookie(OAUTH_SESSION_COOKIE_NAME, GITLAB_SESSION_COOKIE_OPTIONS);
          return res.status(401).json({ error: 'GitLab session expired. Please reconnect.' });
        }
        if (searchRes.ok) {
          const matches = (await searchRes.json()) as GitLabProject[];
          project = matches.find((m) => m.path === slug || m.name.toLowerCase() === slug) || null;
        }

        if (!project) {
          const createRes = await gitlabApiFetch(token, '/projects', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: slug,
              path: slug,
              visibility: 'private',
              initialize_with_readme: false,
              default_branch: 'main',
            }),
          });
          if (!createRes.ok) {
            const errData = (await createRes.json().catch(() => ({}))) as { message?: unknown };
            return res.status(400).json({
              error: `Could not create GitLab project: ${JSON.stringify(errData.message || createRes.status)}`,
            });
          }
          project = (await createRes.json()) as GitLabProject;
        }
      }

      const targetBranch = String(body.branch || project.default_branch || 'main').trim() || 'main';
      const existingPaths = new Set<string>();
      const branchCheck = await gitlabApiFetch(
        token,
        `/projects/${project.id}/repository/branches/${encodeURIComponent(targetBranch)}`
      );
      if (branchCheck.ok) {
        for (let page = 1; page <= 10; page++) {
          const treeRes = await gitlabApiFetch(
            token,
            `/projects/${project.id}/repository/tree?ref=${encodeURIComponent(targetBranch)}&recursive=true&per_page=100&page=${page}`
          );
          if (!treeRes.ok) break;
          const items = (await treeRes.json()) as Array<{ path: string; type: string }>;
          for (const item of items) {
            if (item.type === 'blob' && item.path) existingPaths.add(item.path);
          }
          if (items.length < 100) break;
        }
      }

      const allFiles = collectWorkspaceFilesForGitLab();
      allFiles.sort((a, b) => {
        if (a.file_path === '.gitlab-ci.yml') return 1;
        if (b.file_path === '.gitlab-ci.yml') return -1;
        return a.file_path.localeCompare(b.file_path);
      });

      const batches: GitLabCommitFile[][] = [];
      let currentBatch: GitLabCommitFile[] = [];
      let currentBytes = 0;
      for (const f of allFiles) {
        const approxBytes = f.content.length + f.file_path.length + 128;
        if (currentBatch.length >= 35 || (currentBatch.length > 0 && currentBytes + approxBytes > 3_200_000)) {
          batches.push(currentBatch);
          currentBatch = [];
          currentBytes = 0;
        }
        currentBatch.push(f);
        currentBytes += approxBytes;
      }
      if (currentBatch.length > 0) batches.push(currentBatch);

      let lastCommitId = '';
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        const isLast = i === batches.length - 1;
        const commitMsg = isLast
          ? 'Build Hash3 Media Android APK on GitLab CI'
          : `Sync Hash3 Media source (${i + 1}/${batches.length}) [ci skip]`;

        const commitRes = await gitlabApiFetch(token, `/projects/${project.id}/repository/commits`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            branch: targetBranch,
            commit_message: commitMsg,
            actions: batch.map((f) => ({
              action: existingPaths.has(f.file_path) ? 'update' : 'create',
              file_path: f.file_path,
              content: f.content,
              encoding: f.encoding,
            })),
          }),
        });

        if (!commitRes.ok) {
          const errJson = (await commitRes.json().catch(() => ({}))) as { message?: string };
          return res.status(400).json({
            error: errJson.message || `GitLab commit failed on batch ${i + 1}.`,
          });
        }

        const commitJson = (await commitRes.json()) as { id: string };
        lastCommitId = commitJson.id;
        for (const f of batch) existingPaths.add(f.file_path);
      }

      type GitLabPipeline = {
        id: number;
        status: string;
        sha: string;
        web_url: string;
      };
      let pipeline: GitLabPipeline | null = null;
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise((r) => setTimeout(r, 700));
        const pListRes = await gitlabApiFetch(
          token,
          `/projects/${project.id}/pipelines?ref=${encodeURIComponent(targetBranch)}&per_page=5`
        );
        if (pListRes.ok) {
          const list = (await pListRes.json()) as GitLabPipeline[];
          pipeline = list.find((p) => p.sha === lastCommitId) || list[0] || null;
          if (pipeline) break;
        }
      }

      if (!pipeline) {
        const triggerRes = await gitlabApiFetch(token, `/projects/${project.id}/pipeline`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ref: targetBranch }),
        });
        if (triggerRes.ok) {
          pipeline = (await triggerRes.json()) as GitLabPipeline;
        }
      }

      res.json({
        project: {
          id: project.id,
          name: project.name,
          path_with_namespace: project.path_with_namespace,
          web_url: project.web_url,
        },
        branch: targetBranch,
        commit_id: lastCommitId,
        pipeline,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'GitLab APK build setup failed.',
      });
    }
  });

  app.get('/api/gitlab/pipeline/:projectId/:pipelineId', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const sessionId = parseCookies(req)[OAUTH_SESSION_COOKIE_NAME];
    const token = getGitLabSessionToken(sessionId, authUser.id);
    if (!token) {
      return res.status(401).json({ error: 'GitLab session not connected.' });
    }
    const projectId = encodeURIComponent(String(req.params.projectId));
    const pipelineId = encodeURIComponent(String(req.params.pipelineId));

    try {
      const [pipeRes, jobsRes] = await Promise.all([
        gitlabApiFetch(token, `/projects/${projectId}/pipelines/${pipelineId}`),
        gitlabApiFetch(token, `/projects/${projectId}/pipelines/${pipelineId}/jobs`),
      ]);
      if (pipeRes.status === 401) {
        deleteGitLabSessionToken(sessionId, authUser.id);
        res.clearCookie(OAUTH_SESSION_COOKIE_NAME, GITLAB_SESSION_COOKIE_OPTIONS);
        return res.status(401).json({ error: 'GitLab session expired.' });
      }
      if (!pipeRes.ok) {
        return res.status(400).json({ error: 'Could not load GitLab pipeline status.' });
      }
      const pipeline = (await pipeRes.json()) as {
        id: number;
        status: string;
        web_url: string;
        updated_at?: string;
      };
      const jobs = jobsRes.ok
        ? ((await jobsRes.json()) as Array<{
            id: number;
            name: string;
            status: string;
            web_url: string;
            artifacts_file?: { filename?: string };
            artifacts?: Array<{ filename?: string; file_type?: string }>;
          }>)
        : [];
      const job = jobs.find((j) => j.name === 'build_android_apk') || jobs[0] || null;
      const hasArtifacts = Boolean(
        job &&
          (job.artifacts_file?.filename ||
            (Array.isArray(job.artifacts) && job.artifacts.some((a) => a.file_type === 'archive')))
      );

      res.json({
        pipeline: {
          id: pipeline.id,
          status: pipeline.status,
          web_url: pipeline.web_url,
          updated_at: pipeline.updated_at || '',
        },
        job: job
          ? {
              id: job.id,
              name: job.name,
              status: job.status,
              web_url: job.web_url,
              has_artifacts: hasArtifacts,
            }
          : null,
      });
    } catch {
      res.status(500).json({ error: 'Failed to poll GitLab pipeline.' });
    }
  });

  app.get('/api/gitlab/artifact/:projectId/:jobId', requireAdmin, async (req, res) => {
    const authUser = (req as express.Request & { authUser: StoredUser }).authUser;
    const sessionId = parseCookies(req)[OAUTH_SESSION_COOKIE_NAME];
    const token = getGitLabSessionToken(sessionId, authUser.id);
    if (!token) {
      return res.status(401).json({ error: 'GitLab session not connected.' });
    }
    const projectId = encodeURIComponent(String(req.params.projectId));
    const jobId = encodeURIComponent(String(req.params.jobId));

    try {
      const artRes = await fetch(
        `${GITLAB_API_BASE}/projects/${projectId}/jobs/${jobId}/artifacts/hash3-media.apk`,
        {
          headers: { Authorization: `Bearer ${token}` },
          redirect: 'follow',
        }
      );
      if (!artRes.ok) {
        return res.status(404).json({ error: 'APK artifact not ready or already expired on GitLab.' });
      }
      const apkBuffer = Buffer.from(await artRes.arrayBuffer());
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="hash3-media.apk"');
      res.send(apkBuffer);
    } catch {
      res.status(500).json({ error: 'Failed to download APK artifact from GitLab.' });
    }
  });

  // ---- BITRISE CI/CD APK BUILDER ----
  const BITRISE_API_BASE = 'https://api.bitrise.io/v0.1';
  const bitriseSourceBundles = ((
    globalThis as typeof globalThis & {
      __bitriseSourceBundles?: Map<string, { files: GitLabCommitFile[]; expiresAt: number }>;
    }
  ).__bitriseSourceBundles ??= new Map());

  async function bitriseApiFetch(token: string, apiPath: string, init: RequestInit = {}) {
    return fetch(`${BITRISE_API_BASE}${apiPath}`, {
      ...init,
      headers: {
        Authorization: token,
        Accept: 'application/json',
        ...((init.headers as Record<string, string>) || {}),
      },
    });
  }

  app.get('/api/bitrise/source-bundle/:bundleToken', (req, res) => {
    const bundleToken = String(req.params.bundleToken || '').trim();
    const entry = bitriseSourceBundles.get(bundleToken);
    if (!entry || entry.expiresAt <= Date.now()) {
      bitriseSourceBundles.delete(bundleToken);
      return res.status(404).json({ error: 'Bundle not found or expired.' });
    }
    bitriseSourceBundles.delete(bundleToken);
    res.json({ files: entry.files });
  });

  app.get('/api/bitrise/status', requireAdmin, async (_req, res) => {
    const token = process.env['BITRISE_API_TOKEN']?.trim();
    if (!token) {
      return res.json({
        configured: false,
        connected: false,
        user: null,
        apps: [],
        error: null,
      });
    }

    try {
      const [meRes, appsRes] = await Promise.all([
        bitriseApiFetch(token, '/me'),
        bitriseApiFetch(token, '/apps?sort_by=last_build_at&limit=50'),
      ]);

      if (meRes.status === 401 || meRes.status === 403) {
        return res.json({
          configured: true,
          connected: false,
          user: null,
          apps: [],
          error:
            'BITRISE_API_TOKEN was rejected by Bitrise. Generate a Personal Access Token in Bitrise Account Settings -> Security and save it in Settings > Secrets.',
        });
      }

      if (!meRes.ok) {
        return res.json({
          configured: true,
          connected: false,
          user: null,
          apps: [],
          error: `Bitrise API returned HTTP ${meRes.status}.`,
        });
      }

      const mePayload = (await meRes.json()) as {
        data?: {
          username?: string;
          email?: string;
          slug?: string;
          avatar_url?: string;
        };
      };
      const appsPayload = appsRes.ok
        ? ((await appsRes.json()) as {
            data?: Array<{
              slug: string;
              title: string;
              repo_url?: string;
              repo_owner?: string;
              repo_slug?: string;
              provider?: string;
              project_type?: string;
              is_disabled?: boolean;
              is_public?: boolean;
            }>;
          })
        : { data: [] };

      return res.json({
        configured: true,
        connected: true,
        user: mePayload.data
          ? {
              username: mePayload.data.username || '',
              email: mePayload.data.email || '',
              slug: mePayload.data.slug || '',
              avatar_url: mePayload.data.avatar_url || '',
            }
          : null,
        apps: (appsPayload.data || []).map((a) => ({
          slug: a.slug,
          title: a.title,
          repo_url: a.repo_url || '',
          repo_owner: a.repo_owner || '',
          repo_slug: a.repo_slug || '',
          provider: a.provider || '',
          project_type: a.project_type || '',
          is_disabled: Boolean(a.is_disabled),
          is_public: Boolean(a.is_public),
        })),
        error: null,
      });
    } catch {
      return res.json({
        configured: true,
        connected: false,
        user: null,
        apps: [],
        error: 'Network error while reaching Bitrise API.',
      });
    }
  });

  app.post('/api/bitrise/build', requireAdmin, async (req, res) => {
    const reqOrigin = req.headers.origin;
    const isBitriseOriginAllowed =
      isAllowedRequestOrigin(reqOrigin) || reqOrigin === 'https://hash3media.ai.studio';
    if (!isBitriseOriginAllowed) {
      return res.status(403).json({ error: 'Invalid request origin.' });
    }
    const token = process.env['BITRISE_API_TOKEN']?.trim();
    if (!token) {
      return res.status(500).json({
        error: 'BITRISE_API_TOKEN is not set. Add it in AI Studio Settings > Secrets first.',
      });
    }

    const body = (req.body || {}) as {
      appSlug?: string;
      branch?: string;
      workflowId?: string;
      syncYml?: boolean;
    };
    const appSlug = typeof body.appSlug === 'string' ? body.appSlug.trim() : '';
    if (!appSlug || !/^[A-Za-z0-9._-]+$/.test(appSlug)) {
      return res.status(400).json({ error: 'Select a valid Bitrise app first.' });
    }

    const targetBranch = (typeof body.branch === 'string' ? body.branch.trim() : '') || 'main';
    const targetWorkflow =
      (typeof body.workflowId === 'string' ? body.workflowId.trim() : '') || 'primary';
    const shouldSyncYml = body.syncYml !== false;
    const encodedAppSlug = encodeURIComponent(appSlug);

    try {
      let ymlSynced = false;
      let ymlNote = '';
      if (shouldSyncYml) {
        const bitriseYmlPath = path.resolve(process.cwd(), 'bitrise.yml');
        if (fs.existsSync(bitriseYmlPath)) {
          const ymlContent = fs.readFileSync(bitriseYmlPath, 'utf8');
          const ymlRes = await fetch(`${BITRISE_API_BASE}/apps/${encodedAppSlug}/bitrise.yml`, {
            method: 'POST',
            headers: {
              Authorization: token,
              'Content-Type': 'application/json',
              Accept: 'application/json',
            },
            body: JSON.stringify({
              app_config_datastore_yaml: ymlContent,
            }),
          });
          if (!ymlRes.ok) {
            const rawErr = await ymlRes.text();
            let errDetail = '';
            try {
              const parsed = JSON.parse(rawErr) as {
                message?: string;
                error_msg?: string;
                error?: string;
              };
              errDetail = parsed.error_msg || parsed.message || parsed.error || rawErr;
            } catch {
              errDetail = rawErr;
            }
            const storedInRepo = /repository|git|readonly|read-only|cannot modify/i.test(errDetail);
            if (!storedInRepo) {
              return res.status(400).json({
                error: `Bitrise could not update bitrise.yml (HTTP ${ymlRes.status}): ${errDetail.slice(0, 260) || 'Check permissions or uncheck Sync bitrise.yml.'}`,
              });
            }
            ymlNote = 'Using repository bitrise.yml.';
          } else {
            ymlSynced = true;
          }
        }
      }

      const appBase = (process.env['APP_URL'] || '').replace(/\/+$/, '');
      const bundleHost =
        reqOrigin === 'https://hash3media.ai.studio'
          ? 'https://hash3media.ai.studio'
          : appBase && appBase.startsWith('https://') && !appBase.includes('ais-dev-')
          ? appBase
          : '';
      const buildEnvironments: Array<{ mapped_to: string; value: string; is_expand: boolean }> = [
        { mapped_to: 'VITE_API_BASE_URL', value: 'https://hash3media.ai.studio', is_expand: false },
        { mapped_to: 'VITE_IS_APK', value: 'true', is_expand: false },
      ];

      if (bundleHost) {
        const now = Date.now();
        for (const [k, v] of bitriseSourceBundles.entries()) {
          if (v.expiresAt <= now) bitriseSourceBundles.delete(k);
        }
        while (bitriseSourceBundles.size >= 20) {
          const oldest = bitriseSourceBundles.keys().next().value;
          if (!oldest) break;
          bitriseSourceBundles.delete(oldest);
        }
        const bundleToken = crypto.randomBytes(24).toString('hex');
        bitriseSourceBundles.set(bundleToken, {
          files: collectWorkspaceFilesForGitLab(),
          expiresAt: now + 25 * 60 * 1000,
        });
        buildEnvironments.push({
          mapped_to: 'HASH3_SOURCE_BUNDLE_URL',
          value: `${bundleHost}/api/bitrise/source-bundle/${bundleToken}`,
          is_expand: false,
        });
      }

      const trigRes = await bitriseApiFetch(token, `/apps/${encodedAppSlug}/builds`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hook_info: { type: 'bitrise' },
          build_params: {
            branch: targetBranch,
            workflow_id: targetWorkflow,
            commit_message: 'Build Hash3 Media Android APK from Admin Panel',
            environments: buildEnvironments,
          },
        }),
      });
      const trigData = (await trigRes.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        error_msg?: string;
        build_slug?: string;
        build_number?: number;
        build_url?: string;
      };

      if (!trigRes.ok || !trigData.build_slug) {
        return res.status(400).json({
          error:
            trigData.error_msg ||
            trigData.message ||
            `Bitrise rejected the build trigger (HTTP ${trigRes.status}). Verify the branch name "${targetBranch}" and workflow "${targetWorkflow}" exist on this app.`,
        });
      }

      return res.json({
        app_slug: appSlug,
        build_slug: trigData.build_slug,
        build_number: trigData.build_number ?? null,
        build_url:
          trigData.build_url || `https://app.bitrise.io/build/${encodeURIComponent(trigData.build_slug)}`,
        branch: targetBranch,
        workflow_id: targetWorkflow,
        status: 0,
        status_text: 'in-progress',
        yml_synced: ymlSynced,
        note: ymlNote,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to trigger Android APK build on Bitrise.' });
    }
  });

  app.get('/api/bitrise/build/:appSlug/:buildSlug', requireAdmin, async (req, res) => {
    const token = process.env['BITRISE_API_TOKEN']?.trim();
    if (!token) {
      return res.status(500).json({ error: 'BITRISE_API_TOKEN is not configured.' });
    }
    const appSlug = encodeURIComponent(String(req.params.appSlug || '').trim());
    const buildSlug = encodeURIComponent(String(req.params.buildSlug || '').trim());

    try {
      const [buildRes, artifactsRes] = await Promise.all([
        bitriseApiFetch(token, `/apps/${appSlug}/builds/${buildSlug}`),
        bitriseApiFetch(token, `/apps/${appSlug}/builds/${buildSlug}/artifacts`),
      ]);
      if (!buildRes.ok) {
        return res.status(400).json({ error: 'Could not load Bitrise build status.' });
      }
      const buildJson = (await buildRes.json()) as {
        data?: {
          slug: string;
          build_number?: number;
          status: number;
          status_text?: string;
          branch?: string;
          triggered_workflow?: string;
          finished_at?: string | null;
          abort_reason?: string | null;
        };
      };
      const artifactsJson = artifactsRes.ok
        ? ((await artifactsRes.json()) as {
            data?: Array<{
              slug: string;
              title: string;
              artifact_type?: string;
              file_size_bytes?: number;
            }>;
          })
        : { data: [] };

      const artifacts = artifactsJson.data || [];
      const apkArtifact =
        artifacts.find((a) => a.title?.toLowerCase() === 'hash3-media.apk') ||
        artifacts.find((a) => a.title?.toLowerCase().endsWith('.apk')) ||
        artifacts.find((a) => a.artifact_type === 'android-apk') ||
        null;

      return res.json({
        build: {
          slug: buildJson.data?.slug || String(req.params.buildSlug),
          build_number: buildJson.data?.build_number ?? null,
          status: typeof buildJson.data?.status === 'number' ? buildJson.data.status : 0,
          status_text: buildJson.data?.status_text || 'in-progress',
          branch: buildJson.data?.branch || '',
          triggered_workflow: buildJson.data?.triggered_workflow || '',
          finished_at: buildJson.data?.finished_at || null,
          abort_reason: buildJson.data?.abort_reason || null,
        },
        artifact: apkArtifact
          ? {
              slug: apkArtifact.slug,
              title: apkArtifact.title || 'hash3-media.apk',
              file_size_bytes: apkArtifact.file_size_bytes || 0,
            }
          : null,
      });
    } catch {
      return res.status(500).json({ error: 'Failed to check Bitrise build status.' });
    }
  });

  app.get('/api/bitrise/artifact/:appSlug/:buildSlug/:artifactSlug', requireAdmin, async (req, res) => {
    const token = process.env['BITRISE_API_TOKEN']?.trim();
    if (!token) {
      return res.status(500).json({ error: 'BITRISE_API_TOKEN is not configured.' });
    }
    const appSlug = encodeURIComponent(String(req.params.appSlug || '').trim());
    const buildSlug = encodeURIComponent(String(req.params.buildSlug || '').trim());
    const artifactSlug = encodeURIComponent(String(req.params.artifactSlug || '').trim());

    try {
      const detailRes = await bitriseApiFetch(
        token,
        `/apps/${appSlug}/builds/${buildSlug}/artifacts/${artifactSlug}`
      );
      if (!detailRes.ok) {
        return res.status(404).json({ error: 'Bitrise artifact not found.' });
      }
      const detailJson = (await detailRes.json()) as {
        data?: { expiring_download_url?: string; title?: string };
      };
      const downloadUrl = detailJson.data?.expiring_download_url;
      if (!downloadUrl) {
        return res.status(404).json({ error: 'Bitrise download link not available yet.' });
      }
      const fileRes = await fetch(downloadUrl);
      if (!fileRes.ok) {
        return res.status(502).json({ error: 'Could not download APK file from Bitrise storage.' });
      }
      const apkBuffer = Buffer.from(await fileRes.arrayBuffer());
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', 'attachment; filename="hash3-media.apk"');
      res.send(apkBuffer);
    } catch {
      return res.status(500).json({ error: 'Failed to stream APK artifact from Bitrise.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Hash3 Media server listening on http://localhost:${PORT}`);
  });

  const handleShutdown = async () => {
    if (supabaseDbSyncTimer) {
      clearTimeout(supabaseDbSyncTimer);
      supabaseDbSyncTimer = null;
    }
    await syncDbToSupabaseNow().catch(() => false);
    process.exit(0);
  };
  process.once('SIGTERM', () => void handleShutdown());
  process.once('SIGINT', () => void handleShutdown());
}

startServer();
