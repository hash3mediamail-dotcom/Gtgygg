export type UserRole = 'user' | 'admin';
export type Gender = 'male' | 'female' | 'other';
export type FeedTab = 'home' | 'chat' | 'video' | 'friends' | 'notification';
export type PostFeedType = 'home' | 'video' | 'reel' | 'announcement';
export type MediaType = 'text' | 'photo' | 'video' | 'reel';
export type PostVisibility = 'public' | 'followers';
export type PayoutMethodType = 'bank_card' | 'paypal' | 'solana';
export type MonetizationMode = 'ads' | 'engagement';
export type AppView =
  | 'feed'
  | 'profile'
  | 'pages'
  | 'groups'
  | 'channels'
  | 'reels'
  | 'monetization'
  | 'settings'
  | 'admin'
  | 'notifications';

export interface Profile {
  id: string;
  email: string | null;
  phone: string | null;
  first_name: string;
  last_name: string;
  full_name: string;
  gender: Gender;
  username: string;
  avatar_url: string;
  cover_url?: string;
  bio: string;
  default_post_visibility?: PostVisibility | null;
  role: UserRole;
  email_verified?: boolean;
  totp_enabled?: boolean;
  referral_code: string;
  referred_by: string | null;
  followers_count: number;
  following_count: number;
  is_verified: boolean;
  verification_status: 'unverified' | 'pending' | 'verified' | 'rejected';
  verification_paid_at: string | null;
  professional_mode: boolean;
  monetization_mode?: MonetizationMode | null;
  is_blocked: boolean;
  vpn_minutes_used?: number;
  restricted_until?: string | null;
  share_wifi_enabled: boolean;
  share_wifi_enabled_since: string | null;
  share_wifi_last_disabled_at: string | null;
  wifi_shared_mb: number;
  monetization_balance_usd: number;
  lifetime_earnings_usd: number;
  created_at: string;
}

export interface PostComment {
  id: string;
  post_id: string;
  user_id: string;
  author_name: string;
  author_username: string;
  body: string;
  created_at: string;
}

export interface VideoAd {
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

export interface PostLiker {
  id: string;
  full_name: string;
  username: string;
  avatar_url: string;
}

export interface PostItem {
  id: string;
  author_id: string;
  author_name: string;
  author_username: string;
  author_avatar: string;
  author_verified: boolean;
  feed_type: PostFeedType;
  media_type: MediaType;
  visibility?: PostVisibility;
  caption: string;
  media_url: string | null;
  media_urls?: string[];
  views_count: number;
  likes_count: number;
  comments_count: number;
  shares_count: number;
  is_public_broadcast: boolean;
  liked_by_me?: boolean;
  saved_by_me?: boolean;
  viewed_by_me?: boolean;
  media_available?: boolean;
  likers?: PostLiker[];
  comments?: PostComment[];
  ads?: VideoAd[];
  source_type?: 'user' | 'channel' | 'group';
  source_id?: string;
  source_name?: string;
  source_avatar?: string;
  source_privacy?: 'public' | 'private';
  created_at: string;
}

export type StatusMusicType = 'none' | 'preset' | 'upload';

export interface StatusItem {
  id: string;
  author_id: string;
  author_name: string;
  author_username: string;
  author_avatar: string;
  media_type: 'photo' | 'video';
  media_url: string;
  caption: string;
  visibility: PostVisibility;
  music_type: StatusMusicType;
  music_id: string | null;
  music_title: string | null;
  music_url: string | null;
  created_at: string;
  expires_at: string;
}

export interface PageItem {
  id: string;
  owner_id: string;
  owner_name: string;
  name: string;
  category: string;
  description: string;
  followers_count: number;
  is_blocked: boolean;
  created_at: string;
}

export interface GroupPollOption {
  text: string;
  votes: string[];
}

export interface GroupMemberPreview {
  id: string;
  full_name: string;
  avatar_url: string;
}

export interface GroupPost {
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
  poll_options?: GroupPollOption[];
  created_at: string;
}

export interface GroupItem {
  id: string;
  owner_id: string;
  owner_name: string;
  name: string;
  icon_url?: string;
  cover_url?: string;
  description: string;
  bio?: string;
  privacy: 'public' | 'private';
  members_count: number;
  member_previews?: GroupMemberPreview[];
  joined_by_me?: boolean;
  is_blocked: boolean;
  posts?: GroupPost[];
  created_at: string;
}

export interface ChannelPost {
  id: string;
  channel_id: string;
  author_id: string;
  author_name: string;
  body: string;
  media_type?: 'text' | 'photo' | 'video' | 'reel';
  media_url: string | null;
  created_at: string;
}

export interface ChannelItem {
  id: string;
  owner_id: string;
  owner_name: string;
  owner_verified?: boolean;
  name: string;
  icon_url?: string;
  cover_url?: string;
  bio?: string;
  categories: string[];
  admin_ids: string[];
  admin_names: string[];
  followers_count: number;
  monthly_revenue_usd: number;
  is_following?: boolean;
  is_blocked: boolean;
  posts?: ChannelPost[];
  created_at: string;
}

export interface Friendship {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted' | 'declined';
  created_at: string;
  requester_name?: string;
  requester_username?: string;
  requester_avatar?: string;
  requester_followers?: number;
  addressee_name?: string;
  addressee_username?: string;
  addressee_avatar?: string;
  addressee_followers?: number;
}

export interface MessageItem {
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

export interface ChatGroupMember {
  id: string;
  full_name: string;
  username: string;
  avatar_url: string;
}

export interface ChatGroupMessage {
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
}

export interface ChatGroupCallParticipant {
  user_id: string;
  full_name: string;
  avatar_url: string;
}

export interface ChatGroupActiveCall {
  group_id: string;
  mode: 'audio' | 'video';
  started_by: string;
  started_at: string;
  participants: ChatGroupCallParticipant[];
}

export interface ChatGroupItem {
  id: string;
  name: string;
  avatar_url: string;
  creator_id: string;
  member_ids: string[];
  members: ChatGroupMember[];
  last_message?: ChatGroupMessage | null;
  active_call?: ChatGroupActiveCall | null;
  created_at: string;
}

export interface ReferralItem {
  id: string;
  referrer_id: string;
  referred_id: string;
  referred_name: string;
  referred_username: string;
  referred_followers: number;
  referred_verified: boolean;
  follower_credit_given: number;
  commission_rate: number;
  total_commission_usd: number;
  created_at: string;
}

export interface LedgerEntry {
  id: string;
  user_id: string;
  source_type: 'video_post' | 'photo_post' | 'comment_bonus' | 'referral_commission' | 'withdrawal' | 'adjustment' | 'ad_revenue';
  post_id: string | null;
  amount_usd: number;
  description: string;
  created_at: string;
}

export interface PayoutMethod {
  id: string;
  user_id: string;
  method_type: PayoutMethodType;
  label: string;
  details: Record<string, string>;
  is_default: boolean;
  created_at: string;
}

export interface WithdrawalRequest {
  id: string;
  user_id: string;
  user_name?: string;
  user_username?: string;
  method_type: PayoutMethodType;
  destination: string;
  amount_usd: number;
  status: 'pending' | 'approved' | 'rejected';
  admin_note: string;
  created_at: string;
  processed_at: string | null;
}

export interface AnnouncementItem {
  id: string;
  admin_id: string;
  title: string;
  body: string;
  created_at: string;
}

export interface NotificationItem {
  id: string;
  recipient_id: string | null;
  sender_id: string | null;
  title: string;
  body: string;
  is_broadcast: boolean;
  is_read: boolean;
  created_at: string;
}

export interface ReportItem {
  id: string;
  reporter_id: string;
  reporter_name: string;
  target_type: 'general' | 'user' | 'post' | 'page' | 'group' | 'channel' | 'payment';
  target_id: string;
  subject: string;
  details: string;
  status: 'open' | 'reviewed' | 'resolved';
  created_at: string;
}

export interface SiteConfig {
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
  updated_at?: string;
}

export interface PaymentAvailability {
  monetization_enabled: boolean;
  engagement_verification_enabled: boolean;
  paypal_enabled: boolean;
  paystack_enabled: boolean;
  flutterwave_enabled: boolean;
  crypto_enabled: boolean;
  crypto_wallet_address?: string;
  crypto_network?: 'solana' | 'usdt_trc20' | 'ethereum';
}

export interface AdminSettings {
  proxy_threshold: number;
  proxy_enabled: boolean;
  proxy_provider: string;
  proxy_endpoint: string;
  proxy_username_masked?: string;
  proxy_credentials_configured: boolean;
  monetization_enabled?: boolean;
  engagement_verification_enabled?: boolean;
  paypal_enabled?: boolean;
  paypal_configured?: boolean;
  paypal_mode?: 'sandbox' | 'live';
  paystack_enabled?: boolean;
  paystack_configured?: boolean;
  flutterwave_enabled?: boolean;
  flutterwave_configured?: boolean;
  crypto_enabled?: boolean;
  crypto_wallet_address?: string;
  crypto_network?: 'solana' | 'usdt_trc20' | 'ethereum';
  brevo_configured?: boolean;
  brevo_sender_email?: string;
  supabase_configured?: boolean;
  supabase_live_verified?: boolean;
  supabase_error?: string | null;
  supabase_last_synced_at?: string | null;
  posts_cleared_at?: string | null;
  firebase_configured?: boolean;
  firebase_project_id?: string;
  otp_sent_today_brevo?: number;
  otp_daily_cap?: number;
  apk_download_url: string;
  verification_fee_ngn: number;
  min_withdrawal_usd: number;
}

export interface SavedAccountHint {
  id: string;
  identifier: string;
  full_name: string;
  username: string;
  role: UserRole;
  avatar_url: string;
}

export interface MarketPoint {
  id: string;
  label: string;
  views: number;
  likes: number;
  comments: number;
  shares: number;
  open: number;
  close: number;
  high: number;
  low: number;
  direction: 'up' | 'down';
}

export interface EarningsCalculation {
  eligible: boolean;
  is_native_android: boolean;
  total_users: number;
  threshold: number;
  wifi_continuous_days: number;
  video_earnings_usd: number;
  photo_earnings_usd: number;
  comment_bonus_usd: number;
  projected_total_usd: number;
  total_likes: number;
  total_views: number;
  total_comments: number;
  posts_count?: number;
  trend_pct?: number;
  market_series?: MarketPoint[];
  meets_followers: boolean;
  meets_wifi_7_days: boolean;
  meets_user_threshold: boolean;
}
