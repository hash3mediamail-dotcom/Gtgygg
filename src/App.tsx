import { useEffect, useState, useCallback, useRef, type ChangeEvent } from 'react';
import {
  Home,
  MessageCircle,
  PlaySquare,
  UserPlus,
  Plus,
  MoreVertical,
  Users,
  Clapperboard,
  Wallet,
  Settings,
  LogOut,
  Shield,
  Bell,
  Radio,
  AlertTriangle,
  Image as ImageIcon,
  Video,
  Smile,
  Phone,
} from 'lucide-react';
import {
  API_BASE,
  ApiError,
  apiFetch,
  createRealtimeSocket,
  getAuthToken,
  isExplicitlyLoggedOut,
  readCachedUser,
  saveCachedUser,
  setAuthToken,
  setExplicitLoggedOut,
} from './lib/api';
import { getActiveFirebaseIdToken, signOutFirebase, testConnection } from './lib/firebase';
import {
  deleteAllFirestorePosts,
  fetchFirestoreAnnouncements,
  fetchPublicFirestorePosts,
  syncPostToFirestore,
} from './lib/firestoreSync';
import { startMediaByteObserver, syncServerDailyUsageBytes } from './lib/dataSaver';
import { isSuperAdminIdentity } from './lib/platform';
import type {
  AnnouncementItem,
  AppView,
  ChatGroupActiveCall,
  ChatGroupItem,
  ChatGroupMessage,
  FeedTab,
  Friendship,
  MessageItem,
  NotificationItem,
  PaymentAvailability,
  PostItem,
  Profile,
  ReferralItem,
  SiteConfig,
  StatusItem,
} from './types/hash3';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import { Avatar } from './components/Avatar';
import { CreatePostModal } from './components/CreatePostModal';
import { CreateStatusModal } from './components/CreateStatusModal';
import { StatusViewerModal } from './components/StatusViewerModal';
import { PostCard } from './components/PostCard';
import { ChatView } from './components/ChatView';
import { FriendsView } from './components/FriendsView';
import {
  VideoCallModal,
  type ActiveCallState,
  type CallSignalListener,
} from './components/VideoCallModal';
import { GroupCallModal, type ActiveGroupCallState } from './components/GroupCallModal';
import { ReelsView } from './components/ReelsView';
import { PagesGroupsView } from './components/PagesGroupsView';
import { ChannelsView } from './components/ChannelsView';
import { ProfileView } from './components/ProfileView';
import { MonetizationView } from './components/MonetizationView';
import { SettingsView } from './components/SettingsView';
import { AdminPanelView } from './components/AdminPanelView';
import { BrandLogo } from './components/BrandLogo';

const MAIN_TABS: Array<{ id: FeedTab; label: string; icon: typeof Home }> = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'chat', label: 'Chat', icon: MessageCircle },
  { id: 'video', label: 'Video', icon: PlaySquare },
  { id: 'friends', label: 'Add Friends', icon: UserPlus },
  { id: 'notification', label: 'Notification', icon: Bell },
];

export default function App() {
  const [token, setToken] = useState<string | null>(() =>
    isExplicitlyLoggedOut() ? null : getAuthToken()
  );
  const [user, setUser] = useState<Profile | null>(() =>
    !isExplicitlyLoggedOut() && getAuthToken() ? readCachedUser<Profile>() : null
  );
  const [restoringSession, setRestoringSession] = useState<boolean>(
    () => !isExplicitlyLoggedOut() && !readCachedUser<Profile>()
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [initialRefCode, setInitialRefCode] = useState('');

  const [totalUsers, setTotalUsers] = useState(0);
  const [proxyThreshold, setProxyThreshold] = useState(1500);
  const [apkUrlOverride, setApkUrlOverride] = useState('');
  const [siteConfig, setSiteConfig] = useState<SiteConfig | undefined>(undefined);
  const [paymentAvailability, setPaymentAvailability] = useState<PaymentAvailability | undefined>(
    undefined
  );
  const pendingPaymentRef = useRef<{
    provider: string;
    status: string;
    reference?: string;
    token?: string;
    transaction_id?: string;
  } | null>(null);
  const postsClearedAtRef = useRef<string | null>(null);
  const lastCleanedClearMarkerRef = useRef<string | null>(null);

  const [view, setView] = useState<AppView>('feed');
  const [viewedUserId, setViewedUserId] = useState<string | null>(null);
  const [targetChannelId, setTargetChannelId] = useState<string | null>(null);
  const [targetGroupId, setTargetGroupId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<FeedTab>('home');
  const [menuOpen, setMenuOpen] = useState(false);
  const [createPostOpen, setCreatePostOpen] = useState(false);

  const [posts, setPosts] = useState<PostItem[]>([]);
  const [videoNextCursor, setVideoNextCursor] = useState<string | null>(null);
  const [videoHasMore, setVideoHasMore] = useState(false);
  const [videoLoadingMore, setVideoLoadingMore] = useState(false);
  const [videoRefreshing, setVideoRefreshing] = useState(false);
  const [videoSessionKey, setVideoSessionKey] = useState(0);
  const [statuses, setStatuses] = useState<StatusItem[]>([]);
  const [statusModalOpen, setStatusModalOpen] = useState(false);
  const [pendingStatusFile, setPendingStatusFile] = useState<File | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerStatuses, setViewerStatuses] = useState<StatusItem[]>([]);
  const [viewerInitialIndex, setViewerInitialIndex] = useState(0);
  const [allUsers, setAllUsers] = useState<Profile[]>([]);
  const [friendships, setFriendships] = useState<Friendship[]>([]);
  const [referrals, setReferrals] = useState<ReferralItem[]>([]);
  const [announcements, setAnnouncements] = useState<AnnouncementItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [liveMessage, setLiveMessage] = useState<MessageItem | null>(null);
  const [liveGroupMessage, setLiveGroupMessage] = useState<ChatGroupMessage | null>(null);
  const [chatGroups, setChatGroups] = useState<ChatGroupItem[]>([]);
  const [chatPeerId, setChatPeerId] = useState<string | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallState | null>(null);
  const [activeGroupCall, setActiveGroupCall] = useState<ActiveGroupCallState | null>(null);
  const [incomingGroupRing, setIncomingGroupRing] = useState<{
    groupId: string;
    groupName: string;
    mode: 'audio' | 'video';
    callerName: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [vpnWarning, setVpnWarning] = useState<{
    message: string;
    minutes: number;
    restrictedUntil: string | null;
  } | null>(null);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const statusFileInputRef = useRef<HTMLInputElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const callListenersRef = useRef<Set<CallSignalListener>>(new Set());
  const groupCallListenersRef = useRef<Set<CallSignalListener>>(new Set());
  const pendingCallSignalsRef = useRef<Array<{ event: string; payload: Record<string, unknown> }>>([]);
  const pendingGroupSignalsRef = useRef<Array<{ event: string; payload: Record<string, unknown> }>>([]);
  const videoLoadingMoreRef = useRef(false);
  const userIdRef = useRef<string | null>(null);
  useEffect(() => {
    userIdRef.current = user?.id || null;
  }, [user?.id]);

  // Passive byte tracker enforcing 100 MB/day per-device limit while Oxylabs/Bright Data is disconnected
  useEffect(() => {
    startMediaByteObserver();
  }, []);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3200);
  }, []);

  // Apply dynamic site_config CSS variables cleanly
  useEffect(() => {
    if (!siteConfig) return;
    document.documentElement.style.setProperty('--h3-primary', siteConfig.primary_color || '#1877F2');
    document.documentElement.style.setProperty('--h3-canvas', siteConfig.canvas_color || '#F0F2F5');
  }, [siteConfig]);

  // Run VPN security check on mount and after authentication
  const checkVpnStatus = useCallback(async () => {
    try {
      const res = await apiFetch<{
        vpn_detected: boolean;
        warning_message: string;
        vpn_minutes_used: number;
        restricted_until: string | null;
      }>('/api/security/vpn-check', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      if (res.vpn_detected) {
        setVpnWarning({
          message: res.warning_message || 'Using a VPN is not legal on Hash3 Media.',
          minutes: res.vpn_minutes_used,
          restrictedUntil: res.restricted_until,
        });
      }
    } catch {
      // Ignore transient check failure
    }
  }, []);

  // Load public platform status, site_config & optional referral query parameter
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get('ref');
    if (ref) setInitialRefCode(ref);

    const paymentProvider = params.get('payment');
    if (paymentProvider && ['paypal', 'paystack', 'flutterwave'].includes(paymentProvider)) {
      pendingPaymentRef.current = {
        provider: paymentProvider,
        status: params.get('status') || 'success',
        reference: params.get('reference') || params.get('tx_ref') || undefined,
        token: params.get('token') || undefined,
        transaction_id: params.get('transaction_id') || undefined,
      };
      window.history.replaceState({}, '', window.location.pathname);
    }

    apiFetch<{
      total_users?: number;
      proxy_threshold?: number;
      apk_download_url: string;
      monetization_enabled?: boolean;
      site_config?: SiteConfig;
    }>('/api/status')
      .then((res) => {
        if (typeof res.total_users === 'number') setTotalUsers(res.total_users);
        if (typeof res.proxy_threshold === 'number') setProxyThreshold(res.proxy_threshold);
        setApkUrlOverride(res.apk_download_url || '');
        if (res.site_config) setSiteConfig(res.site_config);
      })
      .catch(() => {});

    checkVpnStatus();
    testConnection().catch(() => {});
  }, [checkVpnStatus]);

  // Close 3-dot menu on outside click
  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  // Auto-restore persistent login session on startup via HTTP cookie, client cookie,
  // localStorage, or silent Firebase Auth session (stays logged in for 1 year until Logout)
  useEffect(() => {
    if (isExplicitlyLoggedOut()) {
      setRestoringSession(false);
      return;
    }

    let cancelled = false;
    const applySession = (restoredUser: Profile, restoredToken: string) => {
      if (cancelled) return;
      setExplicitLoggedOut(false);
      setAuthToken(restoredToken);
      saveCachedUser(restoredUser);
      setToken(restoredToken);
      setUser(restoredUser);
    };

    (async () => {
      try {
        const res = await apiFetch<{
          token?: string;
          user: Profile;
          total_users: number;
          proxy_threshold: number;
          posts_cleared_at?: string | null;
          site_config?: SiteConfig;
          payment_availability?: PaymentAvailability;
        }>('/api/auth/me');
        if (cancelled) return;
        if (res.posts_cleared_at) {
          postsClearedAtRef.current = res.posts_cleared_at;
        }
        const activeToken = res.token || getAuthToken() || '';
        applySession(res.user, activeToken);
        setTotalUsers(res.total_users);
        setProxyThreshold(res.proxy_threshold);
        if (res.site_config) setSiteConfig(res.site_config);
        if (res.payment_availability) setPaymentAvailability(res.payment_availability);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          // Try silent Firebase Auth Google recovery before treating session as logged out
          const fbIdToken = await getActiveFirebaseIdToken(1600);
          if (fbIdToken && !cancelled) {
            try {
              const gRes = await apiFetch<{
                token?: string;
                user?: Profile;
                requires_2fa?: boolean;
              }>('/api/auth/google', {
                method: 'POST',
                body: JSON.stringify({ id_token: fbIdToken }),
              });
              if (gRes.token && gRes.user && !gRes.requires_2fa) {
                applySession(gRes.user, gRes.token);
                return;
              }
            } catch {
              // Fall through to clearing rejected session below
            }
          }
          if (!cancelled) {
            setAuthToken(null);
            saveCachedUser(null);
            setToken(null);
            setUser(null);
          }
        }
      } finally {
        if (!cancelled) setRestoringSession(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const readLocalViewedIds = useCallback((uid: string | null): Set<string> => {
    if (!uid || typeof window === 'undefined') return new Set();
    try {
      const raw = window.localStorage.getItem(`hash3_viewed_videos_${uid}`);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch {
      return new Set();
    }
  }, []);

  const persistLocalViewedId = useCallback(
    (uid: string | null, postId: string) => {
      if (!uid || typeof window === 'undefined') return;
      try {
        const current = Array.from(readLocalViewedIds(uid));
        if (!current.includes(postId)) {
          current.push(postId);
          const trimmed = current.slice(-1000);
          window.localStorage.setItem(`hash3_viewed_videos_${uid}`, JSON.stringify(trimmed));
        }
      } catch {
        // Ignore storage quota errors
      }
    },
    [readLocalViewedIds]
  );

  const loadAuthenticatedData = useCallback(
    async (tab: FeedTab, currentView: AppView = 'feed', targetAuthorId: string | null = null) => {
      const isFeedQuery = currentView !== 'profile';
      const isReelFeed = currentView === 'reels' || tab === 'video';
      if (isReelFeed) setVideoRefreshing(true);
      try {
        const postsQuery =
          currentView === 'profile' && targetAuthorId
            ? `/api/posts?feed=profile&author_id=${encodeURIComponent(targetAuthorId)}`
            : isReelFeed
            ? '/api/posts?feed=video&limit=12'
            : '/api/posts?feed=home';
        const [meRes, postsRes, statusesRes, friendsRes, inboxRes, fsAnnouncements, dataSaverRes] =
          await Promise.all([
            apiFetch<{
              user: Profile;
              total_users: number;
              proxy_threshold: number;
              posts_cleared_at?: string | null;
              site_config?: SiteConfig;
              payment_availability?: PaymentAvailability;
            }>('/api/auth/me'),
            apiFetch<{
              posts: PostItem[];
              next_cursor?: string | null;
              has_more?: boolean;
              total_count?: number;
            }>(postsQuery),
            apiFetch<{ statuses: StatusItem[] }>('/api/statuses'),
            apiFetch<{ users: Profile[]; friendships: Friendship[]; referrals: ReferralItem[] }>('/api/friends'),
            apiFetch<{ announcements: AnnouncementItem[]; notifications: NotificationItem[] }>('/api/inbox'),
            fetchFirestoreAnnouncements().catch(() => [] as AnnouncementItem[]),
            apiFetch<{ used_mb: number; proxy_connected: boolean }>('/api/data-saver/status').catch(() => null),
          ]);
        const effectiveClearedAt = meRes.posts_cleared_at ?? postsClearedAtRef.current;
        postsClearedAtRef.current = effectiveClearedAt || null;
        if (
          effectiveClearedAt &&
          isSuperAdminIdentity(meRes.user.email, meRes.user.phone) &&
          lastCleanedClearMarkerRef.current !== effectiveClearedAt
        ) {
          lastCleanedClearMarkerRef.current = effectiveClearedAt;
          deleteAllFirestorePosts(effectiveClearedAt).catch(() => {});
        }
        const fsPosts = isFeedQuery
          ? await fetchPublicFirestorePosts(effectiveClearedAt).catch(() => [] as PostItem[])
          : ([] as PostItem[]);
        if (dataSaverRes) {
          syncServerDailyUsageBytes(dataSaverRes.used_mb, dataSaverRes.proxy_connected);
        }
        setUser(meRes.user);
        saveCachedUser(meRes.user);
        setTotalUsers(meRes.total_users);
        setProxyThreshold(meRes.proxy_threshold);
        if (meRes.site_config) setSiteConfig(meRes.site_config);
        if (meRes.payment_availability) setPaymentAvailability(meRes.payment_availability);

        let mergedPosts = postsRes.posts;
        if (isFeedQuery && fsPosts.length > 0) {
          const publicFsPosts = fsPosts.filter((p) => p.visibility !== 'followers');
          const matchingFsPosts = publicFsPosts.filter((p) =>
            isReelFeed
              ? p.media_type === 'video' ||
                p.media_type === 'reel' ||
                p.feed_type === 'video' ||
                p.feed_type === 'reel'
              : (p.feed_type === 'home' ||
                  p.feed_type === 'video' ||
                  p.feed_type === 'announcement' ||
                  p.is_public_broadcast) &&
                p.media_type !== 'reel' &&
                p.feed_type !== 'reel'
          );
          const seenIds = new Set(mergedPosts.map((p) => p.id));
          const extraFsPosts = matchingFsPosts.filter((fsPost) => {
            if (seenIds.has(fsPost.id)) return false;
            const fsTs = Date.parse(fsPost.created_at) || 0;
            const duplicateContent = mergedPosts.some(
              (apiPost) =>
                apiPost.caption.trim() === fsPost.caption.trim() &&
                apiPost.author_username.toLowerCase() === fsPost.author_username.toLowerCase() &&
                Math.abs((Date.parse(apiPost.created_at) || 0) - fsTs) < 120_000
            );
            return !duplicateContent;
          });
          if (extraFsPosts.length > 0) {
            mergedPosts = [...mergedPosts, ...extraFsPosts];
          }
        }

        if (isReelFeed) {
          const localViewed = readLocalViewedIds(meRes.user.id);
          mergedPosts = [...mergedPosts].sort((a, b) => {
            const aViewed = Boolean(a.viewed_by_me || localViewed.has(a.id));
            const bViewed = Boolean(b.viewed_by_me || localViewed.has(b.id));
            if (aViewed !== bViewed) return aViewed ? 1 : -1;
            const tsDiff = (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0);
            if (tsDiff !== 0) return tsDiff;
            return b.id.localeCompare(a.id);
          });
          setVideoNextCursor(postsRes.next_cursor || null);
          setVideoHasMore(Boolean(postsRes.has_more && postsRes.next_cursor));
          setVideoSessionKey((k) => k + 1);
        } else {
          mergedPosts = [...mergedPosts].sort(
            (a, b) =>
              (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) ||
              b.id.localeCompare(a.id)
          );
          setVideoNextCursor(null);
          setVideoHasMore(false);
        }

        setPosts(mergedPosts);

        let mergedAnnouncements = inboxRes.announcements;
        if (fsAnnouncements.length > 0) {
          const seenAnnIds = new Set(mergedAnnouncements.map((a) => a.id));
          const extraAnns = fsAnnouncements.filter(
            (fa) =>
              !seenAnnIds.has(fa.id) &&
              !mergedAnnouncements.some(
                (aa) => aa.title.trim() === fa.title.trim() && aa.body.trim() === fa.body.trim()
              )
          );
          if (extraAnns.length > 0) {
            mergedAnnouncements = [...mergedAnnouncements, ...extraAnns].sort(
              (a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)
            );
          }
        }

        setStatuses(statusesRes.statuses || []);
        setAllUsers(friendsRes.users);
        setFriendships(friendsRes.friendships);
        setReferrals(friendsRes.referrals);
        setAnnouncements(mergedAnnouncements);
        setNotifications(inboxRes.notifications);
      } catch {
        // Ignore transient errors
      } finally {
        if (isReelFeed) setVideoRefreshing(false);
      }
    },
    [readLocalViewedIds]
  );

  const loadMoreVideos = useCallback(async () => {
    if (!videoHasMore || !videoNextCursor || videoLoadingMoreRef.current) return;
    videoLoadingMoreRef.current = true;
    setVideoLoadingMore(true);
    try {
      const res = await apiFetch<{
        posts: PostItem[];
        next_cursor?: string | null;
        has_more?: boolean;
        total_count?: number;
      }>(`/api/posts?feed=video&limit=12&cursor=${encodeURIComponent(videoNextCursor)}`);
      if (Array.isArray(res.posts) && res.posts.length > 0) {
        setPosts((prev) => {
          const seen = new Set(prev.map((p) => p.id));
          const additions = res.posts.filter((p) => !seen.has(p.id));
          return additions.length > 0 ? [...prev, ...additions] : prev;
        });
      }
      setVideoNextCursor(res.next_cursor || null);
      setVideoHasMore(Boolean(res.has_more && res.next_cursor));
    } catch {
      // Allow retrying on next scroll
    } finally {
      videoLoadingMoreRef.current = false;
      setVideoLoadingMore(false);
    }
  }, [videoHasMore, videoNextCursor]);

  const refreshVideos = useCallback(() => {
    loadAuthenticatedData('video', view === 'reels' ? 'reels' : 'feed', null);
  }, [loadAuthenticatedData, view]);

  const markPostViewed = useCallback(
    (postId: string) => {
      if (!postId) return;
      persistLocalViewedId(userIdRef.current, postId);
      apiFetch<{ ok: boolean; views_count?: number; viewed_by_me?: boolean }>(
        `/api/posts/${encodeURIComponent(postId)}/view`,
        { method: 'POST' }
      )
        .then((res) => {
          setPosts((prev) =>
            prev.map((p) =>
              p.id === postId
                ? {
                    ...p,
                    viewed_by_me: true,
                    views_count:
                      typeof res.views_count === 'number'
                        ? Math.max(p.views_count, res.views_count)
                        : p.views_count,
                  }
                : p
            )
          );
        })
        .catch(() => {
          // Local viewed state already saved; ignore transient errors (e.g., Firestore-only posts)
        });
    },
    [persistLocalViewedId]
  );

  useEffect(() => {
    if (user && token) {
      loadAuthenticatedData(activeTab, view, view === 'profile' ? viewedUserId || user.id : null);
    }
  }, [token, activeTab, view, viewedUserId, loadAuthenticatedData]);

  const loadChatGroups = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiFetch<{ groups: ChatGroupItem[] }>('/api/chat-groups');
      setChatGroups(res.groups || []);
    } catch {
      // Ignore transient group list fetch failures
    }
  }, [token]);

  useEffect(() => {
    if (token) loadChatGroups();
  }, [token, loadChatGroups]);

  // Connect WebSocket for real-time chat, friends, video calls, notifications & live config
  // Falls back automatically to POST /api/calls/signal whenever WS is temporarily reconnecting
  const sendCallSignal = useCallback((event: string, payload: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ event, payload }));
        return;
      } catch {
        // Fall through to HTTP REST signaling fallback
      }
    }
    const authToken = getAuthToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'Hash3MediaApp',
    };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const isLeaveOrHangup =
      event === 'group_call:leave' || event === 'call:hangup' || event === 'call:reject';
    fetch(`${API_BASE}/api/calls/signal`, {
      method: 'POST',
      credentials: 'include',
      keepalive: isLeaveOrHangup,
      headers,
      body: JSON.stringify({ event, payload }),
    }).catch(() => {});
  }, []);

  const dispatchCallSignal = useCallback((event: string, payload: Record<string, unknown>) => {
    if (callListenersRef.current.size === 0) {
      pendingCallSignalsRef.current.push({ event, payload });
      if (pendingCallSignalsRef.current.length > 40) pendingCallSignalsRef.current.shift();
      return;
    }
    for (const listener of callListenersRef.current) {
      listener(event, payload);
    }
  }, []);

  const dispatchGroupCallSignal = useCallback((event: string, payload: Record<string, unknown>) => {
    if (groupCallListenersRef.current.size === 0) {
      pendingGroupSignalsRef.current.push({ event, payload });
      if (pendingGroupSignalsRef.current.length > 80) pendingGroupSignalsRef.current.shift();
      return;
    }
    for (const listener of groupCallListenersRef.current) {
      listener(event, payload);
    }
  }, []);

  const subscribeCallSignal = useCallback((listener: CallSignalListener) => {
    callListenersRef.current.add(listener);
    const queued = pendingCallSignalsRef.current.splice(0);
    for (const item of queued) {
      listener(item.event, item.payload);
    }
    return () => {
      callListenersRef.current.delete(listener);
    };
  }, []);

  const subscribeGroupCallSignal = useCallback((listener: CallSignalListener) => {
    groupCallListenersRef.current.add(listener);
    const queued = pendingGroupSignalsRef.current.splice(0);
    for (const item of queued) {
      listener(item.event, item.payload);
    }
    return () => {
      groupCallListenersRef.current.delete(listener);
    };
  }, []);

  useEffect(() => {
    if (!token) return;
    let disposed = false;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let attempt = 0;

    function clearTimers() {
      if (pingTimer) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
      if (reconnectTimer) {
        window.clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }

    function connect() {
      if (disposed) return;
      const ws = createRealtimeSocket(token!);
      if (!ws) return;
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        if (pingTimer) window.clearInterval(pingTimer);
        pingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(JSON.stringify({ event: 'ping' }));
            } catch {
              // Ignore ping errors
            }
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data);
          if (parsed.event === 'pong') return;
          if (parsed.event === 'message:new' && parsed.payload) {
            setLiveMessage(parsed.payload as MessageItem);
          } else if (parsed.event === 'group_message:new' && parsed.payload) {
            const gm = parsed.payload as ChatGroupMessage;
            setLiveGroupMessage(gm);
            setChatGroups((prev) =>
              prev.map((g) => (g.id === gm.group_id ? { ...g, last_message: gm } : g))
            );
          } else if (
            (parsed.event === 'chat_group:created' || parsed.event === 'chat_group:updated') &&
            parsed.payload?.group
          ) {
            const incomingGroup = parsed.payload.group as ChatGroupItem;
            setChatGroups((prev) => {
              const exists = prev.some((g) => g.id === incomingGroup.id);
              return exists
                ? prev.map((g) => (g.id === incomingGroup.id ? incomingGroup : g))
                : [incomingGroup, ...prev];
            });
          } else if (parsed.event === 'chat_group:removed' && parsed.payload?.group_id) {
            const gid = String(parsed.payload.group_id);
            const gname = String(parsed.payload.group_name || 'Group');
            setChatGroups((prev) => prev.filter((g) => g.id !== gid));
            setActiveGroupCall((curr) => (curr && curr.groupId === gid ? null : curr));
            setIncomingGroupRing((curr) => (curr && curr.groupId === gid ? null : curr));
            notify(`You are no longer in "${gname}".`);
          } else if (parsed.event === 'group_call:updated' && parsed.payload?.group_id) {
            const gid = String(parsed.payload.group_id);
            const nextCall = (parsed.payload.active_call as ChatGroupActiveCall | null) || null;
            setChatGroups((prev) =>
              prev.map((g) => (g.id === gid ? { ...g, active_call: nextCall } : g))
            );
            if (!nextCall) {
              setIncomingGroupRing((curr) => (curr && curr.groupId === gid ? null : curr));
            }
          } else if (parsed.event === 'group_call:ring' && parsed.payload?.group_id) {
            const pl = parsed.payload as Record<string, unknown>;
            const gid = String(pl.group_id);
            setActiveGroupCall((curr) => {
              if (curr && curr.groupId === gid) return curr;
              setIncomingGroupRing({
                groupId: gid,
                groupName: String(pl.group_name || 'Group Call'),
                mode: pl.mode === 'video' ? 'video' : 'audio',
                callerName: String(pl.caller_name || 'Member'),
              });
              return curr;
            });
          } else if (
            (parsed.event === 'group_call:participants' ||
              parsed.event === 'group_call:offer' ||
              parsed.event === 'group_call:answer' ||
              parsed.event === 'group_call:ice' ||
              parsed.event === 'group_call:peer_left') &&
            parsed.payload
          ) {
            dispatchGroupCallSignal(
              String(parsed.event),
              parsed.payload as Record<string, unknown>
            );
          } else if (parsed.event === 'friend:updated' && parsed.payload) {
          const pl = parsed.payload as { friendship?: Friendship; deleted_id?: string };
          if (pl.deleted_id) {
            setFriendships((prev) => prev.filter((f) => f.id !== pl.deleted_id));
          } else if (pl.friendship) {
            const incoming = pl.friendship;
            setFriendships((prev) => {
              const exists = prev.some((f) => f.id === incoming.id);
              return exists
                ? prev.map((f) => (f.id === incoming.id ? incoming : f))
                : [incoming, ...prev];
            });
            if (incoming.status === 'accepted' && typeof incoming.requester_followers === 'number') {
              const updatedCount = incoming.requester_followers;
              setAllUsers((prev) =>
                prev.map((u) =>
                  u.id === incoming.requester_id ? { ...u, followers_count: updatedCount } : u
                )
              );
              setUser((curr) => {
                if (curr && curr.id === incoming.requester_id) {
                  const next = { ...curr, followers_count: updatedCount };
                  saveCachedUser(next);
                  return next;
                }
                return curr;
              });
            }
          }
        } else if (parsed.event === 'call:offer' && parsed.payload) {
          const pl = parsed.payload as Record<string, unknown>;
          const fromId = String(pl.from_id || '');
          const mode: 'audio' | 'video' = pl.mode === 'audio' ? 'audio' : 'video';
          setActiveCall((curr) => {
            if (curr && curr.peerId !== fromId) {
              // Busy on another call
              ws.send(JSON.stringify({ event: 'call:reject', payload: { to: fromId } }));
              return curr;
            }
            return {
              role: 'callee',
              mode,
              peerId: fromId,
              peerName: String(pl.from_name || 'Hash3 Friend'),
              peerAvatar: String(pl.from_avatar || ''),
              status: 'ringing',
              offer: pl.offer as RTCSessionDescriptionInit,
            };
          });
        } else if (
          (parsed.event === 'call:answer' ||
            parsed.event === 'call:ice' ||
            parsed.event === 'call:hangup' ||
            parsed.event === 'call:reject' ||
            parsed.event === 'call:offline') &&
          parsed.payload
        ) {
          dispatchCallSignal(
            String(parsed.event),
            parsed.payload as Record<string, unknown>
          );
        } else if (parsed.event === 'notification:new' && parsed.payload) {
          const n = parsed.payload as NotificationItem;
          setNotifications((prev) => [n, ...prev]);
          notify(`${n.title}: ${n.body}`);
        } else if (parsed.event === 'announcement:new' && parsed.payload) {
          const a = parsed.payload as AnnouncementItem;
          setAnnouncements((prev) => [a, ...prev]);
          notify(`Announcement: ${a.title}`);
        } else if (parsed.event === 'site_config:updated' && parsed.payload) {
          setSiteConfig(parsed.payload as SiteConfig);
        } else if (parsed.event === 'payment_availability:updated' && parsed.payload) {
          setPaymentAvailability(parsed.payload as PaymentAvailability);
        } else if (parsed.event === 'status:new' && parsed.payload) {
          const incoming = parsed.payload as StatusItem;
          setStatuses((prev) =>
            prev.some((s) => s.id === incoming.id) ? prev : [incoming, ...prev]
          );
        } else if (parsed.event === 'status:deleted' && parsed.payload?.id) {
          const deletedId = String(parsed.payload.id);
          setStatuses((prev) => prev.filter((s) => s.id !== deletedId));
          setViewerStatuses((prev) => prev.filter((s) => s.id !== deletedId));
        } else if (parsed.event === 'posts:cleared') {
          postsClearedAtRef.current =
            typeof parsed.payload?.cleared_at === 'string'
              ? parsed.payload.cleared_at
              : new Date().toISOString();
          setPosts([]);
          setStatuses([]);
          setViewerStatuses([]);
          setVideoNextCursor(null);
          setVideoHasMore(false);
        }
      } catch {
        // Ignore malformed packets
      }
      };
      ws.onclose = () => {
        if (pingTimer) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (wsRef.current === ws) wsRef.current = null;
        if (!disposed) {
          attempt = Math.min(attempt + 1, 6);
          const delay = Math.min(5000, 1000 * attempt);
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      };
    }

    connect();
    return () => {
      disposed = true;
      clearTimers();
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) {
        try {
          ws.close();
        } catch {
          // Ignore close errors
        }
      }
    };
  }, [token, notify]);

  // Confirm PayPal / Paystack / Flutterwave checkout after redirect return
  useEffect(() => {
    if (!token || !pendingPaymentRef.current) return;
    const payload = pendingPaymentRef.current;
    pendingPaymentRef.current = null;
    apiFetch<{ approved: boolean; user?: Profile }>('/api/payments/verification/confirm', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
      .then((res) => {
        if (res.user) setUser(res.user);
        notify(
          res.approved
            ? 'Payment confirmed. Your account is now verified!'
            : 'Payment was declined or cancelled.'
        );
        setView('monetization');
      })
      .catch(() => {
        notify('Could not verify payment status.');
      });
  }, [token, notify]);

  function handleAuthenticated(profile: Profile, newToken: string) {
    setExplicitLoggedOut(false);
    setUser(profile);
    saveCachedUser(profile);
    setToken(newToken);
    setAuthToken(newToken);
    setView('feed');
    setViewedUserId(null);
    setActiveTab('home');
    checkVpnStatus();
    notify(`Welcome, ${profile.first_name}!`);
  }

  function handleLogout() {
    setExplicitLoggedOut(true);
    apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    signOutFirebase().catch(() => {});
    setAuthToken(null);
    saveCachedUser(null);
    setToken(null);
    setUser(null);
    setMenuOpen(false);
    setViewedUserId(null);
    setView('feed');
    setAuthMode('login');
    setAuthModalOpen(false);
    notify('Signed out.');
  }

  const openMemberProfile = useCallback((userId: string) => {
    setViewedUserId(userId);
    setView('profile');
  }, []);

  const openChannelProfile = useCallback((channelId: string) => {
    setTargetChannelId(channelId);
    setView('channels');
  }, []);

  const openGroupProfile = useCallback((groupId: string) => {
    setTargetGroupId(groupId);
    setView('groups');
  }, []);

  function updateSinglePost(updated: PostItem) {
    setPosts((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
  }

  function handleUserUpdated(updated: Profile) {
    setUser((curr) => (curr && curr.id === updated.id ? updated : curr));
    setAllUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    setPosts((prev) =>
      prev.map((p) =>
        p.author_id === updated.id
          ? {
              ...p,
              author_avatar: updated.avatar_url,
              author_name: updated.full_name,
              author_username: updated.username,
            }
          : p
      )
    );
    setStatuses((prev) =>
      prev.map((s) =>
        s.author_id === updated.id
          ? {
              ...s,
              author_avatar: updated.avatar_url,
              author_name: updated.full_name,
              author_username: updated.username,
            }
          : s
      )
    );
  }

  const isSuperAdmin = Boolean(
    user && user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone)
  );
  const monetizationVisible = Boolean(paymentAvailability?.monetization_enabled);

  const primary = siteConfig?.primary_color || '#1877F2';
  const canvas = siteConfig?.canvas_color || '#F0F2F5';
  const showStoriesBar = siteConfig?.show_stories_bar !== false;

  // Show crisp loading frame while restoring saved login session
  if (restoringSession && !user) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F0F2F5] gap-3">
        <BrandLogo size={56} />
        <p className="text-sm font-bold text-[#0B1B3F]">Opening Hash3 Media...</p>
      </div>
    );
  }

  // Public Landing Page when logged out
  if (!user) {
    return (
      <>
        <LandingPage
          apkUrlOverride={apkUrlOverride}
          siteConfig={siteConfig}
          totalUsers={totalUsers}
          proxyThreshold={proxyThreshold}
          onOpenAuth={(mode) => {
            setAuthMode(mode);
            setAuthModalOpen(true);
          }}
        />
        <AuthModal
          open={authModalOpen}
          initialMode={authMode}
          initialReferralCode={initialRefCode}
          onClose={() => setAuthModalOpen(false)}
          onAuthenticated={handleAuthenticated}
        />
        {vpnWarning && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
            <div className="w-full max-w-md bg-white rounded-xl border border-[#E4E6EB] p-6 shadow-xl space-y-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-6 h-6 text-[#B45309] shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-bold text-[#050505]">VPN Detected</h3>
                  <p className="text-sm text-[#65676B] mt-1">{vpnWarning.message}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setVpnWarning(null)}
                className="w-full min-h-[42px] rounded-lg bg-[#1877F2] text-white text-sm font-semibold"
              >
                I Understand
              </button>
            </div>
          </div>
        )}
        {toast && (
          <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-[#050505] text-white text-xs font-medium shadow-lg">
            {toast}
          </div>
        )}
      </>
    );
  }

  const inspectedProfile =
    viewedUserId && viewedUserId !== user.id
      ? allUsers.find((u) => u.id === viewedUserId) || user
      : user;
  const isOwnViewedProfile = inspectedProfile.id === user.id;

  return (
    <div className="min-h-screen text-[#050505] flex flex-col" style={{ backgroundColor: canvas }}>
      {/* Optional Dynamic Top Banner */}
      {siteConfig?.banner_enabled && siteConfig.banner_text && (
        <div
          className="px-4 py-1.5 text-center text-xs font-semibold text-white"
          style={{ backgroundColor: primary }}
        >
          {siteConfig.banner_text}
        </div>
      )}

      {/* Authenticated Blue Gradient Top Header Bar (Mockup 1) */}
      <header className="sticky top-0 z-40 shadow-sm">
        <div
          className="text-white"
          style={{
            background: `linear-gradient(135deg, ${primary} 0%, #0D5BD9 55%, #0842A6 100%)`,
          }}
        >
          <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                setView('feed');
                setViewedUserId(null);
                setActiveTab('home');
              }}
              className="flex items-center gap-2.5 shrink-0 text-left"
            >
              <BrandLogo size={38} variant="inverted" />
              <div className="leading-tight">
                <span className="block text-[18px] font-extrabold tracking-tight text-white whitespace-nowrap">
                  Hash3 Media
                </span>
                <span className="block text-[10.5px] font-medium text-white/85 whitespace-nowrap">
                  Connect. Share. Inspire.
                </span>
              </div>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setCreatePostOpen(true)}
                aria-label="Create Post"
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
              >
                <Plus className="w-5 h-5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setViewedUserId(user.id);
                  setView('profile');
                }}
                aria-label="Your Profile"
                className="relative rounded-full ring-2 ring-white/90 shrink-0"
              >
                <Avatar name={user.full_name} src={user.avatar_url} size="sm" />
                <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#22C55E] ring-2 ring-[#0D5BD9]" />
              </button>

              {/* 3-Dot Menu */}
              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-label="Menu"
                  className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center transition-colors"
                >
                  <MoreVertical className="w-5 h-5" />
                </button>

                {menuOpen && (
                  <div className="absolute right-0 mt-2 w-60 bg-white rounded-2xl border border-[#E4E6EB] shadow-xl py-1.5 z-50 text-[#050505]">
                    {[
                      { label: 'Groups', icon: Users, action: () => setView('groups') },
                      { label: 'Channels', icon: Radio, action: () => setView('channels') },
                      { label: 'Reels', icon: Clapperboard, action: () => setView('reels') },
                      ...(monetizationVisible
                        ? [{ label: 'Monetization', icon: Wallet, action: () => setView('monetization') }]
                        : []),
                      {
                        label: 'Add Friends',
                        icon: UserPlus,
                        action: () => {
                          setView('feed');
                          setActiveTab('friends');
                        },
                      },
                      { label: 'Settings', icon: Settings, action: () => setView('settings') },
                      ...(isSuperAdmin
                        ? [{ label: 'Admin Panel', icon: Shield, action: () => setView('admin') }]
                        : []),
                      { label: 'Logout', icon: LogOut, action: handleLogout },
                    ].map(({ label, icon: Icon, action }) => (
                      <button
                        key={label}
                        type="button"
                        onClick={() => {
                          setMenuOpen(false);
                          action();
                        }}
                        className="w-full px-4 py-2.5 text-left text-sm font-medium text-[#050505] hover:bg-[#F0F2F5] flex items-center gap-3"
                      >
                        <Icon className="w-4 h-4 shrink-0" style={{ color: primary }} />
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* 5 Top Navigation Tabs (No Footer Menu) */}
        <nav
          aria-label="Primary navigation"
          className="max-w-7xl mx-auto px-1 sm:px-6 grid grid-cols-5 border-t border-[#E4E6EB] bg-white"
        >
          {MAIN_TABS.map(({ id, label, icon: Icon }) => {
            const active =
              (view === 'feed' && activeTab === id) ||
              (view === 'notifications' && id === 'notification');
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setView('feed');
                  setViewedUserId(null);
                  setActiveTab(id);
                }}
                className={`relative min-h-[48px] flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 text-[10px] sm:text-xs font-semibold transition-colors whitespace-nowrap px-1 ${
                  active ? '' : 'text-[#65676B] hover:bg-[#F0F2F5]'
                }`}
                style={active ? { color: primary } : undefined}
              >
                <span className="relative inline-flex">
                  <Icon className="w-4 h-4 sm:w-[18px] sm:h-[18px] shrink-0" />
                  {id === 'notification' && notifications.length + announcements.length > 0 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-[#E41E3F] text-white text-[9px] font-bold flex items-center justify-center tabular-nums">
                      {Math.min(9, notifications.length + announcements.length)}
                    </span>
                  )}
                </span>
                <span className="truncate max-w-full">{label}</span>
                {active && (
                  <span
                    className="absolute inset-x-2 bottom-0 h-[3px] rounded-t"
                    style={{ backgroundColor: primary }}
                  />
                )}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Responsive Workspace */}
      <main className="max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 flex-1 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Desktop Left Shortcuts Rail */}
        <aside className="hidden lg:flex lg:col-span-3 flex-col gap-1 sticky top-[116px]">
          <button
            type="button"
            onClick={() => {
              setViewedUserId(user.id);
              setView('profile');
            }}
            className="w-full px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB] flex items-center gap-3 text-left"
          >
            <Avatar name={user.full_name} src={user.avatar_url} size="sm" />
            <span className="text-sm font-semibold text-[#050505] truncate">{user.full_name}</span>
          </button>
          {[
            { label: 'Groups (max 100)', icon: Users, action: () => setView('groups') },
            { label: 'Channels', icon: Radio, action: () => setView('channels') },
            { label: 'Reels', icon: Clapperboard, action: () => setView('reels') },
            ...(monetizationVisible
              ? [{ label: 'Monetization', icon: Wallet, action: () => setView('monetization') }]
              : []),
            { label: 'Settings', icon: Settings, action: () => setView('settings') },
            ...(isSuperAdmin
              ? [{ label: 'Admin Panel', icon: Shield, action: () => setView('admin') }]
              : []),
          ].map(({ label, icon: Icon, action }) => (
            <button
              key={label}
              type="button"
              onClick={action}
              className="w-full px-3 py-2.5 rounded-lg hover:bg-[#E4E6EB] flex items-center gap-3 text-sm font-medium text-[#050505] text-left"
            >
              <Icon className="w-4 h-4 shrink-0" style={{ color: primary }} />
              {label}
            </button>
          ))}

        </aside>

        {/* Center Content Column */}
        <section className="lg:col-span-6 space-y-4 min-w-0 pb-8">
          {view === 'feed' && activeTab === 'home' && (
            <>
              {/* Story / Status Bar (Separate from Feed Posts — Click + to upload from device) */}
              {showStoriesBar && (() => {
                const nowMs = Date.now();
                const activeStatuses = statuses.filter(
                  (s) => new Date(s.expires_at).getTime() > nowMs
                );
                const myStatuses = activeStatuses.filter((s) => s.author_id === user.id);
                const openStatusPicker = () => {
                  statusFileInputRef.current?.click();
                };
                const openAuthorStatuses = (list: StatusItem[]) => {
                  if (list.length === 0) return;
                  setViewerStatuses(list);
                  setViewerInitialIndex(0);
                  setViewerOpen(true);
                };
                const sortedMembers = [...allUsers]
                  .filter((u) => u.id !== user.id)
                  .sort((a, b) => {
                    const aHas = activeStatuses.some((s) => s.author_id === a.id) ? 1 : 0;
                    const bHas = activeStatuses.some((s) => s.author_id === b.id) ? 1 : 0;
                    return bHas - aHas;
                  })
                  .slice(0, 10);

                return (
                  <div className="bg-white rounded-2xl border border-[#E4E6EB] shadow-[0_1px_3px_rgba(15,23,42,0.04)] px-3 py-3.5 flex items-center gap-3.5 overflow-x-auto no-scrollbar">
                    <input
                      ref={statusFileInputRef}
                      type="file"
                      accept="image/*,video/*"
                      onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        setPendingStatusFile(file);
                        setStatusModalOpen(true);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                    <div className="flex flex-col items-center gap-1.5 shrink-0 min-w-[66px]">
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => {
                            if (myStatuses.length > 0) openAuthorStatuses(myStatuses);
                            else openStatusPicker();
                          }}
                          aria-label={myStatuses.length > 0 ? 'View your status' : 'Add status'}
                          className={`block p-[2.5px] rounded-full ${
                            myStatuses.length > 0 ? 'h3-story-ring' : 'ring-2 ring-[#E2E8F0]'
                          }`}
                        >
                          <div className="bg-white p-0.5 rounded-full">
                            <Avatar name={user.full_name} src={user.avatar_url} size="md" />
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openStatusPicker();
                          }}
                          aria-label="Add new status from device"
                          title="Add status"
                          className="absolute bottom-0 right-0 w-6 h-6 rounded-full text-white flex items-center justify-center ring-2 ring-white hover:scale-105 transition-transform shadow-sm"
                          style={{ backgroundColor: primary }}
                        >
                          <Plus className="w-3.5 h-3.5 stroke-[2.8]" />
                        </button>
                      </div>
                      <span className="text-[11px] font-semibold text-[#0B1B3F] truncate max-w-[68px]">
                        Your Story
                      </span>
                    </div>

                    {sortedMembers.map((u) => {
                      const memberStatuses = activeStatuses.filter((s) => s.author_id === u.id);
                      const hasStatus = memberStatuses.length > 0;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            if (hasStatus) openAuthorStatuses(memberStatuses);
                            else openMemberProfile(u.id);
                          }}
                          className="flex flex-col items-center gap-1.5 shrink-0 min-w-[66px]"
                        >
                          <div
                            className={`p-[2.5px] rounded-full ${
                              hasStatus ? 'h3-story-ring' : 'ring-2 ring-[#E2E8F0]'
                            }`}
                          >
                            <div className="bg-white p-0.5 rounded-full">
                              <Avatar name={u.full_name} src={u.avatar_url} size="md" />
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-[#1E293B] truncate max-w-[68px]">
                            {u.first_name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                );
              })()}

              {/* Quick Composer Card with Photo / Video / Feeling (Mockup 1) */}
              <div className="bg-white rounded-2xl border border-[#E4E6EB] shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
                <button
                  type="button"
                  onClick={() => setCreatePostOpen(true)}
                  className="w-full p-3.5 flex items-center gap-3 text-left hover:bg-[#FAFAFA] transition-colors"
                >
                  <Avatar name={user.full_name} src={user.avatar_url} size="md" />
                  <span className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#F0F2F5] text-sm text-[#65676B] flex items-center">
                    What&apos;s on your mind?
                  </span>
                </button>
                <div className="grid grid-cols-3 border-t border-[#E4E6EB] divide-x divide-[#E4E6EB]">
                  <button
                    type="button"
                    onClick={() => setCreatePostOpen(true)}
                    className="min-h-[42px] flex items-center justify-center gap-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] transition-colors"
                  >
                    <ImageIcon className="w-4 h-4 text-[#22A559]" />
                    Photo
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatePostOpen(true)}
                    className="min-h-[42px] flex items-center justify-center gap-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] transition-colors"
                  >
                    <Video className="w-4 h-4 text-[#E41E3F]" />
                    Video
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreatePostOpen(true)}
                    className="min-h-[42px] flex items-center justify-center gap-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] transition-colors"
                  >
                    <Smile className="w-4 h-4 text-[#F59E0B]" />
                    Feeling
                  </button>
                </div>
              </div>

              {/* Feed Posts */}
              {posts.length === 0 ? (
                <div className="bg-white rounded-xl border border-[#E4E6EB] p-10 text-center">
                  <h3 className="text-base font-bold text-[#050505]">
                    No posts in {activeTab === 'home' ? 'Home' : 'Video'} feed yet
                  </h3>
                  <p className="mt-1 text-sm text-[#65676B]">
                    Publish the first post to start the conversation with your friends.
                  </p>
                  <button
                    type="button"
                    onClick={() => setCreatePostOpen(true)}
                    className="mt-4 min-h-[42px] px-5 rounded-lg text-white text-sm font-semibold"
                    style={{ backgroundColor: primary }}
                  >
                    Create First Post
                  </button>
                </div>
              ) : (
                posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    isAdmin={Boolean(user && user.role === 'admin' && isSuperAdminIdentity(user.email, user.phone))}
                    onUpdated={updateSinglePost}
                    onOpenProfile={openMemberProfile}
                    onOpenChannel={openChannelProfile}
                    onOpenGroup={openGroupProfile}
                    onNotify={notify}
                  />
                ))
              )}
            </>
          )}

          {view === 'feed' && activeTab === 'chat' && (
            <ChatView
              currentUser={user}
              users={allUsers}
              friendships={friendships}
              chatGroups={chatGroups}
              liveMessage={liveMessage}
              liveGroupMessage={liveGroupMessage}
              initialPeerId={chatPeerId}
              onGoFriends={() => setActiveTab('friends')}
              onRefreshFriends={() => loadAuthenticatedData('chat')}
              onRefreshGroups={loadChatGroups}
              onOpenProfile={openMemberProfile}
              onNotify={notify}
              onStartAudioCall={(peer) =>
                setActiveCall({
                  role: 'caller',
                  mode: 'audio',
                  peerId: peer.id,
                  peerName: peer.full_name,
                  peerAvatar: peer.avatar_url,
                  status: 'ringing',
                })
              }
              onStartVideoCall={(peer) =>
                setActiveCall({
                  role: 'caller',
                  mode: 'video',
                  peerId: peer.id,
                  peerName: peer.full_name,
                  peerAvatar: peer.avatar_url,
                  status: 'ringing',
                })
              }
              onStartGroupCall={(group, mode) =>
                setActiveGroupCall({
                  groupId: group.id,
                  groupName: group.name,
                  mode,
                })
              }
            />
          )}

          {view === 'feed' && activeTab === 'friends' && (
            <FriendsView
              currentUser={user}
              users={allUsers}
              friendships={friendships}
              referrals={referrals}
              onRefresh={() => loadAuthenticatedData('friends')}
              onNotify={notify}
              onOpenProfile={openMemberProfile}
              onOpenChat={(peerId) => {
                setChatPeerId(peerId);
                setView('feed');
                setActiveTab('chat');
              }}
            />
          )}

          {view === 'profile' && (
            <ProfileView
              user={inspectedProfile}
              isOwnProfile={isOwnViewedProfile}
              totalUsers={totalUsers}
              proxyThreshold={proxyThreshold}
              apkUrlOverride={apkUrlOverride}
              posts={posts}
              onBack={() => {
                setViewedUserId(null);
                setView('feed');
              }}
              onUserUpdated={handleUserUpdated}
              onPostUpdated={updateSinglePost}
              onOpenProfile={openMemberProfile}
              onNotify={notify}
            />
          )}

          {view === 'groups' && (
            <PagesGroupsView
              mode="groups"
              currentUser={user}
              friends={allUsers}
              initialGroupId={targetGroupId}
              onInitialGroupHandled={() => setTargetGroupId(null)}
              onOpenProfile={openMemberProfile}
              onNotify={notify}
            />
          )}
          {view === 'channels' && (
            <ChannelsView
              currentUser={user}
              friends={allUsers}
              initialChannelId={targetChannelId}
              onInitialChannelHandled={() => setTargetChannelId(null)}
              onOpenProfile={openMemberProfile}
              onNotify={notify}
            />
          )}

          {(view === 'reels' || (view === 'feed' && activeTab === 'video')) && (
            <ReelsView
              posts={posts}
              hasMore={videoHasMore}
              loadingMore={videoLoadingMore}
              refreshing={videoRefreshing}
              feedSessionKey={videoSessionKey}
              onLoadMore={loadMoreVideos}
              onRefresh={refreshVideos}
              onMarkViewed={markPostViewed}
              onUpdated={updateSinglePost}
              onOpenCreate={() => setCreatePostOpen(true)}
              onOpenProfile={openMemberProfile}
              onNotify={notify}
            />
          )}

          {view === 'monetization' && (
            <MonetizationView
              user={user}
              apkUrlOverride={apkUrlOverride}
              paymentAvailability={paymentAvailability}
              onUserUpdated={setUser}
              onNotify={notify}
            />
          )}

          {view === 'settings' && (
            <SettingsView
              user={user}
              monetizationEnabled={monetizationVisible}
              onUserUpdated={handleUserUpdated}
              onLogout={handleLogout}
              onNotify={notify}
            />
          )}

          {view === 'admin' && isSuperAdmin && (
            <AdminPanelView
              onSiteConfigUpdated={setSiteConfig}
              onSwitchAccount={(nextUser, nextToken) => {
                handleAuthenticated(nextUser, nextToken);
                notify(`Logged in as ${nextUser.full_name} (@${nextUser.username})`);
              }}
              onNotify={notify}
            />
          )}

          {(view === 'notifications' || (view === 'feed' && activeTab === 'notification')) && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-5 space-y-4">
              <div>
                <h2 className="text-lg font-bold text-[#050505]">Notifications &amp; Announcements</h2>
                <p className="text-xs text-[#65676B] mt-0.5">
                  Web App shows new posts and Admin Announcements. Android App notifies for every post.
                </p>
              </div>
              {announcements.length === 0 && notifications.length === 0 ? (
                <p className="text-sm text-[#65676B] py-6 text-center">You are all caught up.</p>
              ) : (
                <div className="divide-y divide-[#E4E6EB]">
                  {announcements.map((a) => (
                    <div key={a.id} className="py-3">
                      <p className="text-xs font-semibold" style={{ color: primary }}>Admin Announcement</p>
                      <p className="text-sm font-semibold text-[#050505] mt-0.5">{a.title}</p>
                      <p className="text-xs text-[#65676B] mt-1">{a.body}</p>
                    </div>
                  ))}
                  {notifications.map((n) => (
                    <div key={n.id} className="py-3">
                      <p className="text-sm font-semibold text-[#050505]">{n.title}</p>
                      <p className="text-xs text-[#65676B] mt-0.5">{n.body}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>

        {/* Desktop Right Community Rail */}
        <aside className="hidden lg:block lg:col-span-3 space-y-4 sticky top-[116px]">
          {isSuperAdmin && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
              <h3 className="text-sm font-bold text-[#050505]">Admin Milestone Monitor</h3>
              <p className="text-xs text-[#65676B] mt-1 tabular-nums">
                {totalUsers.toLocaleString()} / {proxyThreshold.toLocaleString()} registered users
              </p>
              <div className="mt-2.5 w-full h-2 rounded-full bg-[#E4E6EB] overflow-hidden">
                <div
                  className="h-full"
                  style={{
                    width: `${Math.min(100, (totalUsers / Math.max(1, proxyThreshold)) * 100)}%`,
                    backgroundColor: primary,
                  }}
                />
              </div>
              <p className="text-[11px] text-[#65676B] mt-2 leading-relaxed">
                {totalUsers >= proxyThreshold
                  ? 'Milestone reached. Enable Monetization in Admin Panel.'
                  : 'Only visible to Super Admin. Hidden from users.'}
              </p>
            </div>
          )}

          {announcements.length > 0 && (
            <div className="bg-white rounded-xl border border-[#E4E6EB] p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-[#050505]">Announcements</h3>
              {announcements.slice(0, 3).map((a) => (
                <div key={a.id} className="pt-2 border-t border-[#E4E6EB] first:border-t-0 first:pt-0">
                  <p className="text-xs font-semibold text-[#050505]">{a.title}</p>
                  <p className="text-xs text-[#65676B] mt-0.5 line-clamp-3">{a.body}</p>
                </div>
              ))}
            </div>
          )}
        </aside>
      </main>

      {/* Modals */}
      <CreatePostModal
        open={createPostOpen}
        currentUser={user}
        defaultFeed={
          activeTab === 'video'
            ? 'video'
            : view === 'reels'
            ? 'reel'
            : 'home'
        }
        isAdmin={isSuperAdmin}
        onClose={() => setCreatePostOpen(false)}
        onUserUpdated={handleUserUpdated}
        onCreated={(post) => {
          setPosts((prev) => [post, ...prev]);
          syncPostToFirestore(post).catch(() => {});
          notify('Post published.');
        }}
      />

      <CreateStatusModal
        open={statusModalOpen}
        initialFile={pendingStatusFile}
        onClose={() => {
          setStatusModalOpen(false);
          setPendingStatusFile(null);
        }}
        onCreated={(status) => {
          setStatuses((prev) =>
            prev.some((s) => s.id === status.id) ? prev : [status, ...prev]
          );
          notify('Status added for 24 hours.');
        }}
      />

      <StatusViewerModal
        open={viewerOpen}
        statuses={viewerStatuses}
        initialIndex={viewerInitialIndex}
        currentUserId={user.id}
        isAdmin={isSuperAdmin}
        onClose={() => setViewerOpen(false)}
        onDelete={async (statusId) => {
          try {
            await apiFetch<{ deleted: boolean }>(`/api/statuses/${statusId}`, {
              method: 'DELETE',
            });
            setStatuses((prev) => prev.filter((s) => s.id !== statusId));
            setViewerStatuses((prev) => prev.filter((s) => s.id !== statusId));
            notify('Status deleted.');
          } catch (err) {
            notify(err instanceof Error ? err.message : 'Could not delete status.');
          }
        }}
      />

      <AuthModal
        open={authModalOpen}
        initialMode={authMode}
        initialReferralCode={initialRefCode}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={handleAuthenticated}
      />

      {vpnWarning && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-xl border border-[#E4E6EB] p-6 shadow-xl space-y-3">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-[#B45309] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-base font-bold text-[#050505]">VPN Not Allowed</h3>
                <p className="text-sm text-[#65676B] mt-1">{vpnWarning.message}</p>
                <p className="text-xs text-[#65676B] mt-2 tabular-nums">
                  VPN time recorded: {vpnWarning.minutes} / 180 minutes before a 24-hour restriction.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setVpnWarning(null)}
              className="w-full min-h-[42px] rounded-lg bg-[#1877F2] text-white text-sm font-semibold"
            >
              I Understand
            </button>
          </div>
        </div>
      )}

      {activeCall && (
        <VideoCallModal
          call={activeCall}
          sendSignal={sendCallSignal}
          subscribeSignal={subscribeCallSignal}
          onClose={(reason) => {
            pendingCallSignalsRef.current = [];
            setActiveCall(null);
            if (reason) notify(reason);
          }}
        />
      )}

      {activeGroupCall && user && (
        <GroupCallModal
          call={activeGroupCall}
          currentUser={user}
          sendSignal={sendCallSignal}
          subscribeSignal={subscribeGroupCallSignal}
          onClose={(reason) => {
            pendingGroupSignalsRef.current = [];
            setActiveGroupCall(null);
            if (reason) notify(reason);
          }}
        />
      )}

      {incomingGroupRing && !activeGroupCall && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 w-[92vw] max-w-sm bg-[#0F172A] text-white rounded-2xl border border-white/15 shadow-2xl px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-[#4ADE80]">
              Incoming Group {incomingGroupRing.mode === 'video' ? 'Video' : 'Audio'} Call
            </p>
            <p className="text-sm font-bold truncate">{incomingGroupRing.groupName}</p>
            <p className="text-[11px] text-[#94A3B8] truncate">
              Started by {incomingGroupRing.callerName}
            </p>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setIncomingGroupRing(null)}
              className="px-2.5 py-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white text-xs font-semibold"
            >
              Dismiss
            </button>
            <button
              type="button"
              onClick={() => {
                const ring = incomingGroupRing;
                setIncomingGroupRing(null);
                setActiveGroupCall({
                  groupId: ring.groupId,
                  groupName: ring.groupName,
                  mode: ring.mode,
                });
              }}
              className="px-3 py-1.5 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold inline-flex items-center gap-1"
            >
              <Phone className="w-3.5 h-3.5" />
              Join
            </button>
          </div>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-lg bg-[#050505] text-white text-xs font-medium shadow-lg max-w-[90vw] truncate">
          {toast}
        </div>
      )}
    </div>
  );
}
