import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Shield,
  AlertTriangle,
  Megaphone,
  Bell,
  Wifi,
  Gift,
  X,
  Trash2,
  Sparkles,
  CreditCard,
  Mail,
  Tv,
  GitBranch,
  ExternalLink,
  Download,
  CheckCircle2,
  RefreshCw,
  LogOut,
  Smartphone,
  Upload,
  Video,
  Users,
  LogIn,
  Loader2,
  Copy,
  Code2,
  Image as ImageIcon,
  MessageCircle,
  Search,
} from 'lucide-react';
import { API_BASE, apiFetch, getAuthToken, resolveMediaUrl } from '../lib/api';
import { fastUploadFile, isVideoFile, VIDEO_ACCEPT_ATTR } from '../lib/fastUpload';
import { Avatar } from './Avatar';
import { deleteAllFirestorePosts, syncAnnouncementToFirestore } from '../lib/firestoreSync';
import type {
  AdminSettings,
  AnnouncementItem,
  ChannelItem,
  GroupItem,
  MessageItem,
  PageItem,
  PostItem,
  Profile,
  ReportItem,
  SiteConfig,
  VideoAd,
  WithdrawalRequest,
} from '../types/hash3';

interface AdminOverview {
  users: Profile[];
  posts: PostItem[];
  ads: VideoAd[];
  pages: PageItem[];
  groups: GroupItem[];
  channels: ChannelItem[];
  reports: ReportItem[];
  withdrawals: WithdrawalRequest[];
  announcements: AnnouncementItem[];
  site_config: SiteConfig;
  bandwidth: {
    total_shared_mb: number;
    total_shared_gb: number;
    total_users: number;
    proxy_threshold: number;
    threshold_reached: boolean;
  };
  settings: AdminSettings;
}

type AdminSection =
  | 'monetization'
  | 'auto_accounts'
  | 'bandwidth'
  | 'users'
  | 'ads'
  | 'pages'
  | 'groups'
  | 'channels'
  | 'reports'
  | 'withdrawals'
  | 'broadcast'
  | 'web_editor'
  | 'apk_code';

interface AutoAccountProfile extends Profile {
  posts_count: number;
  statuses_count?: number;
  channels_count?: number;
  groups_count?: number;
}

interface AutoPeerItem extends Profile {
  friendship_status: 'none' | 'pending' | 'accepted' | 'declined';
}

interface SourceFileMeta {
  path: string;
  size: number;
  lines: number;
}

interface SourceIndexResponse {
  total_files: number;
  total_bytes: number;
  updated_at?: string;
  files: SourceFileMeta[];
  build_guide: string;
}

interface AdminCommunitySummary {
  id: string;
  name: string;
  owner_id: string;
  privacy?: 'public' | 'private';
  followers_count?: number;
  members_count?: number;
  posts_count: number;
}

interface QueuedBulkVideo {
  id: string;
  file: File;
  name: string;
  caption: string;
  sizeMb: string;
}

interface AdminPanelViewProps {
  onSiteConfigUpdated?: (cfg: SiteConfig) => void;
  onSwitchAccount?: (user: Profile, token: string) => void;
  onNotify: (msg: string) => void;
}

export function AdminPanelView({ onSiteConfigUpdated, onSwitchAccount, onNotify }: AdminPanelViewProps) {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [section, setSection] = useState<AdminSection>('monetization');
  const [error, setError] = useState('');
  const [annTitle, setAnnTitle] = useState('');
  const [annBody, setAnnBody] = useState('');
  const [notifTitle, setNotifTitle] = useState('');
  const [notifBody, setNotifBody] = useState('');
  const [notifRecipient, setNotifRecipient] = useState('all');

  // Proxy provider (Oxylabs / Bright Data)
  const [apkUrl, setApkUrl] = useState('');
  const [proxyProvider, setProxyProvider] = useState<'oxylabs' | 'bright_data'>('oxylabs');
  const [proxyEndpoint, setProxyEndpoint] = useState('pr.oxylabs.io:7777');
  const [proxyUsername, setProxyUsername] = useState('');
  const [proxyPassword, setProxyPassword] = useState('');
  const [proxyError, setProxyError] = useState('');

  // Monetization & Global Payment Controls (all disabled by default)
  const [monetizationEnabled, setMonetizationEnabled] = useState(false);
  const [engagementEnabled, setEngagementEnabled] = useState(false);
  const [paypalEnabled, setPaypalEnabled] = useState(false);
  const [paypalMode, setPaypalMode] = useState<'sandbox' | 'live'>('sandbox');
  const [paypalClientId, setPaypalClientId] = useState('');
  const [paypalSecret, setPaypalSecret] = useState('');
  const [paystackEnabled, setPaystackEnabled] = useState(false);
  const [paystackPublic, setPaystackPublic] = useState('');
  const [paystackSecret, setPaystackSecret] = useState('');
  const [flutterwaveEnabled, setFlutterwaveEnabled] = useState(false);
  const [flwPublic, setFlwPublic] = useState('');
  const [flwSecret, setFlwSecret] = useState('');
  const [cryptoEnabled, setCryptoEnabled] = useState(false);
  const [cryptoNetwork, setCryptoNetwork] = useState<'solana' | 'usdt_trc20' | 'ethereum'>('solana');
  const [cryptoWalletAddress, setCryptoWalletAddress] = useState('');
  const [toggleBusy, setToggleBusy] = useState(false);
  const [brevoTesting, setBrevoTesting] = useState(false);
  const [brevoStatusMsg, setBrevoStatusMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [clearingAllPosts, setClearingAllPosts] = useState(false);
  const [confirmClearAllPosts, setConfirmClearAllPosts] = useState(false);

  // Reward User modal
  const [rewardTarget, setRewardTarget] = useState<Profile | null>(null);
  const [rewardUsd, setRewardUsd] = useState('');
  const [rewardFollowers, setRewardFollowers] = useState('');
  const [rewardReason, setRewardReason] = useState('Creator milestone reward');
  const [rewardError, setRewardError] = useState('');
  const [rewardBusy, setRewardBusy] = useState(false);

  // Ads Manager
  const [adPostId, setAdPostId] = useState('');
  const [adTitle, setAdTitle] = useState('');
  const [adSponsor, setAdSponsor] = useState('');
  const [adClickUrl, setAdClickUrl] = useState('');
  const [adCtaLabel, setAdCtaLabel] = useState('Learn More');
  const [adCpm, setAdCpm] = useState('2.00');

  // In-App AI Web Editor (Web Only)
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState('');
  const [cfgDraft, setCfgDraft] = useState<SiteConfig | null>(null);

  // GitLab OAuth & CI/CD APK Builder
  const [gitlabStatus, setGitlabStatus] = useState<{
    configured: boolean;
    connected: boolean;
    callback_url: string;
    user: { id: number; username: string; name: string; avatar_url: string; web_url: string } | null;
    projects: Array<{
      id: number;
      name: string;
      path: string;
      path_with_namespace: string;
      default_branch: string;
      web_url: string;
      empty_repo: boolean;
    }>;
  } | null>(null);
  const [gitlabConnecting, setGitlabConnecting] = useState(false);
  const [pendingAuthUrl, setPendingAuthUrl] = useState('');
  const [gitlabError, setGitlabError] = useState('');
  const [gitlabSelectedProjectId, setGitlabSelectedProjectId] = useState<string>('new');
  const [gitlabRepoName, setGitlabRepoName] = useState('hash3-media-apk');
  const [gitlabBuilding, setGitlabBuilding] = useState(false);
  const [gitlabDownloadBusy, setGitlabDownloadBusy] = useState(false);
  const [gitlabBuildResult, setGitlabBuildResult] = useState<{
    projectId: number;
    projectName: string;
    projectUrl: string;
    pipelineId: number | null;
    pipelineStatus: string;
    pipelineUrl: string;
    jobId: number | null;
    jobStatus: string | null;
    hasArtifacts: boolean;
  } | null>(null);
  const [deviceFlow, setDeviceFlow] = useState<{
    flowId: string;
    user_code: string;
    verification_uri: string;
    verification_uri_complete: string;
    interval: number;
  } | null>(null);
  const [deviceStarting, setDeviceStarting] = useState(false);
  const [bitriseStatus, setBitriseStatus] = useState<{
    configured: boolean;
    connected: boolean;
    user: { username: string; email: string; slug: string; avatar_url: string } | null;
    apps: Array<{
      slug: string;
      title: string;
      repo_url: string;
      repo_owner: string;
      repo_slug: string;
      provider: string;
      project_type: string;
      is_disabled: boolean;
      is_public: boolean;
    }>;
    error: string | null;
  } | null>(null);
  const [bitriseSelectedAppSlug, setBitriseSelectedAppSlug] = useState('');
  const [bitriseBranch, setBitriseBranch] = useState('main');
  const [bitriseWorkflow, setBitriseWorkflow] = useState('primary');
  const [bitriseSyncYml, setBitriseSyncYml] = useState(true);
  const [bitriseBuilding, setBitriseBuilding] = useState(false);
  const [bitriseDownloadBusy, setBitriseDownloadBusy] = useState(false);
  const [bitriseError, setBitriseError] = useState('');
  const [bitriseBuildResult, setBitriseBuildResult] = useState<{
    appSlug: string;
    appTitle: string;
    buildSlug: string;
    buildNumber: number | null;
    buildUrl: string;
    status: number;
    statusText: string;
    artifactSlug: string | null;
    artifactTitle: string | null;
  } | null>(null);
  const oauthPopupRef = useRef<Window | null>(null);
  const oauthPopupPollRef = useRef<number | null>(null);
  const devicePollTimerRef = useRef<number | null>(null);
  const pipelinePollRef = useRef<number | null>(null);
  const bitrisePollRef = useRef<number | null>(null);

  // 10 Auto Accounts & Bulk 300-Video Publishing
  const [autoAccounts, setAutoAccounts] = useState<AutoAccountProfile[]>([]);
  const [autoAccountsLoading, setAutoAccountsLoading] = useState(false);
  const [autoAccountsError, setAutoAccountsError] = useState('');
  const [selectedAutoIds, setSelectedAutoIds] = useState<string[]>([]);
  const [bulkVideos, setBulkVideos] = useState<QueuedBulkVideo[]>([]);
  const [bulkFeed, setBulkFeed] = useState<'video' | 'reel' | 'home'>('video');
  const [bulkCaptionPrefix, setBulkCaptionPrefix] = useState('');
  const [bulkUploading, setBulkUploading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number; stage: string } | null>(null);
  const [quickPostAccountId, setQuickPostAccountId] = useState<string | null>(null);
  const [quickPostFeed, setQuickPostFeed] = useState<'home' | 'video' | 'reel'>('home');
  const [quickPostMediaType, setQuickPostMediaType] = useState<'text' | 'photo' | 'video' | 'reel'>('video');
  const [quickPostCaption, setQuickPostCaption] = useState('');
  const [quickPostFile, setQuickPostFile] = useState<File | null>(null);
  const [quickPostBusy, setQuickPostBusy] = useState(false);
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);
  const [autoMode, setAutoMode] = useState<'post' | 'status' | 'channel' | 'group' | 'profile' | 'chat'>('post');
  const [autoChannels, setAutoChannels] = useState<AdminCommunitySummary[]>([]);
  const [autoGroups, setAutoGroups] = useState<AdminCommunitySummary[]>([]);
  const [dataSaverInfo, setDataSaverInfo] = useState<{
    proxy_connected: boolean;
    daily_limit_mb: number;
    used_mb: number;
  } | null>(null);

  // Status composer for auto account
  const [autoStatusCaption, setAutoStatusCaption] = useState('');
  const [autoStatusVisibility, setAutoStatusVisibility] = useState<'public' | 'followers'>('public');
  const [autoStatusFile, setAutoStatusFile] = useState<File | null>(null);

  // Channel create/post for auto account
  const [autoChannelAction, setAutoChannelAction] = useState<'post' | 'create'>('create');
  const [autoChannelId, setAutoChannelId] = useState('');
  const [autoChannelName, setAutoChannelName] = useState('');
  const [autoChannelBio, setAutoChannelBio] = useState('');
  const [autoChannelBody, setAutoChannelBody] = useState('');
  const [autoChannelFile, setAutoChannelFile] = useState<File | null>(null);

  // Group create/post for auto account
  const [autoGroupAction, setAutoGroupAction] = useState<'post' | 'create'>('create');
  const [autoGroupId, setAutoGroupId] = useState('');
  const [autoGroupName, setAutoGroupName] = useState('');
  const [autoGroupDesc, setAutoGroupDesc] = useState('');
  const [autoGroupPrivacy, setAutoGroupPrivacy] = useState<'public' | 'private'>('public');
  const [autoGroupBody, setAutoGroupBody] = useState('');
  const [autoGroupFile, setAutoGroupFile] = useState<File | null>(null);

  // Profile & Cover Picture editor for auto account
  const [autoProfileFirstName, setAutoProfileFirstName] = useState('');
  const [autoProfileLastName, setAutoProfileLastName] = useState('');
  const [autoProfileBio, setAutoProfileBio] = useState('');
  const [autoProfileAvatarFile, setAutoProfileAvatarFile] = useState<File | null>(null);
  const [autoProfileCoverFile, setAutoProfileCoverFile] = useState<File | null>(null);
  const [autoProfileAvatarPreview, setAutoProfileAvatarPreview] = useState<string | null>(null);
  const [autoProfileCoverPreview, setAutoProfileCoverPreview] = useState<string | null>(null);

  // Chat composer for auto account
  const [autoPeers, setAutoPeers] = useState<AutoPeerItem[]>([]);
  const [autoSelectedPeerId, setAutoSelectedPeerId] = useState('');
  const [autoMessages, setAutoMessages] = useState<MessageItem[]>([]);
  const [autoChatDraft, setAutoChatDraft] = useState('');
  const [autoChatFile, setAutoChatFile] = useState<File | null>(null);
  const [autoChatLoading, setAutoChatLoading] = useState(false);
  const [autoChatSending, setAutoChatSending] = useState(false);

  // Full-stack APK Source Code exporter
  const [sourceMeta, setSourceMeta] = useState<SourceIndexResponse | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const [sourceSearch, setSourceSearch] = useState('');
  const [selectedSourcePath, setSelectedSourcePath] = useState('');
  const [selectedSourceContent, setSelectedSourceContent] = useState('');
  const [sourceFileLoading, setSourceFileLoading] = useState(false);
  const [bundleBusy, setBundleBusy] = useState<string | null>(null);

  async function loadAutoAccounts() {
    setAutoAccountsLoading(true);
    try {
      const [res, commRes, dsRes] = await Promise.all([
        apiFetch<{ accounts: AutoAccountProfile[] }>('/api/admin/auto-accounts'),
        apiFetch<{ channels: AdminCommunitySummary[]; groups: AdminCommunitySummary[] }>(
          '/api/admin/auto-accounts/communities'
        ).catch(() => ({ channels: [] as AdminCommunitySummary[], groups: [] as AdminCommunitySummary[] })),
        apiFetch<{ proxy_connected: boolean; daily_limit_mb: number; used_mb: number }>(
          '/api/data-saver/status'
        ).catch(() => null),
      ]);
      setAutoAccounts(res.accounts);
      setAutoChannels(commRes.channels || []);
      setAutoGroups(commRes.groups || []);
      if (commRes.channels?.[0]?.id) {
        setAutoChannelId((prev) => prev || commRes.channels[0].id);
      }
      if (commRes.groups?.[0]?.id) {
        setAutoGroupId((prev) => prev || commRes.groups[0].id);
      }
      if (dsRes) setDataSaverInfo(dsRes);
      setSelectedAutoIds((prev) => (prev.length > 0 ? prev : res.accounts.map((a) => a.id)));
      setAutoAccountsError('');
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not load auto accounts.');
    } finally {
      setAutoAccountsLoading(false);
    }
  }

  function handleSelectBulkVideos(files: FileList | null) {
    if (!files || files.length === 0) return;
    const maxBytes = 100 * 1024 * 1024;
    const next: QueuedBulkVideo[] = [];
    let skippedTooLarge = 0;

    for (const file of Array.from(files)) {
      if (!isVideoFile(file)) continue;
      if (file.size > maxBytes) {
        skippedTooLarge++;
        continue;
      }
      const cleanName = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
      next.push({
        id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name,
        caption: cleanName,
        sizeMb: (file.size / (1024 * 1024)).toFixed(1),
      });
    }

    setBulkVideos((prev) => {
      const combined = [...prev, ...next];
      if (combined.length > 300) {
        onNotify('Queue capped at 300 videos maximum per batch.');
        return combined.slice(0, 300);
      }
      return combined;
    });

    if (skippedTooLarge > 0) {
      onNotify(`${skippedTooLarge} video(s) could not be queued and were skipped.`);
    }
  }

  async function handleBulkPublish() {
    if (bulkVideos.length === 0) {
      setAutoAccountsError('Select up to 300 videos to upload first.');
      return;
    }
    const activeAccounts = autoAccounts.filter((a) => selectedAutoIds.includes(a.id));
    if (activeAccounts.length === 0) {
      setAutoAccountsError('Select at least 1 auto account to publish with.');
      return;
    }

    setAutoAccountsError('');
    setBulkUploading(true);
    setBulkProgress({ done: 0, total: bulkVideos.length, stage: 'Uploading videos...' });

    try {
      const uploadedItems: Array<{
        account_id: string;
        media_url: string;
        caption: string;
        feed_type: 'home' | 'video' | 'reel';
        media_type: 'video' | 'reel';
      }> = new Array(bulkVideos.length);

      let completed = 0;
      let cursor = 0;
      const concurrency = Math.min(2, bulkVideos.length);

      async function worker() {
        while (cursor < bulkVideos.length) {
          const idx = cursor++;
          const vid = bulkVideos[idx];
          const url = await fastUploadFile(vid.file, 'video');
          const assignedAccount = activeAccounts[idx % activeAccounts.length];
          const rawCaption = bulkCaptionPrefix.trim()
            ? `${bulkCaptionPrefix.trim()} — ${vid.caption}`.trim()
            : vid.caption;
          uploadedItems[idx] = {
            account_id: assignedAccount.id,
            media_url: url,
            caption: rawCaption.slice(0, 2000),
            feed_type: bulkFeed,
            media_type: bulkFeed === 'reel' ? 'reel' : 'video',
          };
          completed++;
          setBulkProgress({
            done: completed,
            total: bulkVideos.length,
            stage: `Uploaded ${completed} of ${bulkVideos.length} videos...`,
          });
        }
      }

      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      setBulkProgress({
        done: bulkVideos.length,
        total: bulkVideos.length,
        stage: `Publishing ${uploadedItems.length} videos across ${activeAccounts.length} accounts...`,
      });

      const res = await apiFetch<{ created_count: number }>('/api/admin/auto-accounts/bulk-post', {
        method: 'POST',
        body: JSON.stringify({ items: uploadedItems }),
      });

      setBulkVideos([]);
      onNotify(`Published ${res.created_count} videos across ${activeAccounts.length} auto accounts!`);
      await Promise.all([loadAutoAccounts(), loadOverview()]);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Bulk video upload failed.');
    } finally {
      setBulkUploading(false);
      setBulkProgress(null);
    }
  }

  async function handleQuickPostSubmit(e: FormEvent, acc: AutoAccountProfile) {
    e.preventDefault();
    if (!quickPostCaption.trim() && !quickPostFile) {
      setAutoAccountsError('Enter a caption or choose a photo/video file.');
      return;
    }
    setAutoAccountsError('');
    setQuickPostBusy(true);
    try {
      let mediaUrl: string | undefined;
      let resolvedMediaType = quickPostMediaType;
      if (quickPostFile) {
        const isVideo =
          quickPostFile.type.startsWith('video/') ||
          /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(quickPostFile.name);
        mediaUrl = await fastUploadFile(quickPostFile, isVideo ? 'video' : 'photo');
        if (resolvedMediaType === 'text') {
          resolvedMediaType = isVideo ? 'video' : 'photo';
        }
      }

      await apiFetch('/api/admin/auto-accounts/post', {
        method: 'POST',
        body: JSON.stringify({
          account_id: acc.id,
          feed_type: quickPostFeed,
          media_type: resolvedMediaType,
          caption: quickPostCaption.trim(),
          media_url: mediaUrl,
        }),
      });

      setQuickPostCaption('');
      setQuickPostFile(null);
      setQuickPostAccountId(null);
      onNotify(`Posted publicly as @${acc.username}!`);
      await Promise.all([loadAutoAccounts(), loadOverview()]);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not publish post.');
    } finally {
      setQuickPostBusy(false);
    }
  }

  async function handleLoginAsAutoAccount(acc: AutoAccountProfile) {
    if (!onSwitchAccount) return;
    setSwitchingAccountId(acc.id);
    setAutoAccountsError('');
    try {
      const res = await apiFetch<{ token: string; user: Profile }>('/api/admin/auto-accounts/login', {
        method: 'POST',
        body: JSON.stringify({ account_id: acc.id }),
      });
      onSwitchAccount(res.user, res.token);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not switch to account.');
    } finally {
      setSwitchingAccountId(null);
    }
  }

  async function handleAutoStatusSubmit(e: FormEvent, acc: AutoAccountProfile) {
    e.preventDefault();
    if (!autoStatusFile) {
      setAutoAccountsError('Choose a photo or video for the 24-hour status.');
      return;
    }
    setAutoAccountsError('');
    setQuickPostBusy(true);
    try {
      const isVideo =
        autoStatusFile.type.startsWith('video/') ||
        /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(autoStatusFile.name);
      const url = await fastUploadFile(autoStatusFile, isVideo ? 'video' : 'photo');
      await apiFetch('/api/admin/auto-accounts/status', {
        method: 'POST',
        body: JSON.stringify({
          account_id: acc.id,
          media_type: isVideo ? 'video' : 'photo',
          media_url: url,
          caption: autoStatusCaption.trim(),
          visibility: autoStatusVisibility,
        }),
      });
      setAutoStatusCaption('');
      setAutoStatusFile(null);
      setQuickPostAccountId(null);
      onNotify(`Status posted as @${acc.username} (24h)!`);
      await loadAutoAccounts();
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not post status.');
    } finally {
      setQuickPostBusy(false);
    }
  }

  async function handleAutoChannelSubmit(e: FormEvent, acc: AutoAccountProfile) {
    e.preventDefault();
    setAutoAccountsError('');
    setQuickPostBusy(true);
    try {
      if (autoChannelAction === 'create') {
        if (!autoChannelName.trim()) {
          setAutoAccountsError('Enter a channel name.');
          setQuickPostBusy(false);
          return;
        }
        const res = await apiFetch<{ channel: ChannelItem }>('/api/admin/auto-accounts/channels', {
          method: 'POST',
          body: JSON.stringify({
            account_id: acc.id,
            name: autoChannelName.trim(),
            bio: autoChannelBio.trim(),
          }),
        });
        setAutoChannelName('');
        setAutoChannelBio('');
        setAutoChannelId(res.channel.id);
        setAutoChannelAction('post');
        onNotify(`Created channel "${res.channel.name}" as @${acc.username}!`);
      } else {
        if (!autoChannelId) {
          setAutoAccountsError('Select a channel to post in.');
          setQuickPostBusy(false);
          return;
        }
        if (!autoChannelBody.trim() && !autoChannelFile) {
          setAutoAccountsError('Write something or attach a photo/video.');
          setQuickPostBusy(false);
          return;
        }
        let mediaUrl: string | undefined;
        let mediaType: 'text' | 'photo' | 'video' = 'text';
        if (autoChannelFile) {
          const isVideo =
            autoChannelFile.type.startsWith('video/') ||
            /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(autoChannelFile.name);
          mediaUrl = await fastUploadFile(autoChannelFile, isVideo ? 'video' : 'photo');
          mediaType = isVideo ? 'video' : 'photo';
        }
        await apiFetch(`/api/admin/auto-accounts/channels/${encodeURIComponent(autoChannelId)}/post`, {
          method: 'POST',
          body: JSON.stringify({
            account_id: acc.id,
            body: autoChannelBody.trim(),
            media_url: mediaUrl,
            media_type: mediaType,
          }),
        });
        setAutoChannelBody('');
        setAutoChannelFile(null);
        setQuickPostAccountId(null);
        onNotify(`Posted to channel as @${acc.username}!`);
      }
      await Promise.all([loadAutoAccounts(), loadOverview()]);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Channel action failed.');
    } finally {
      setQuickPostBusy(false);
    }
  }

  async function handleAutoGroupSubmit(e: FormEvent, acc: AutoAccountProfile) {
    e.preventDefault();
    setAutoAccountsError('');
    setQuickPostBusy(true);
    try {
      if (autoGroupAction === 'create') {
        if (!autoGroupName.trim()) {
          setAutoAccountsError('Enter a group name.');
          setQuickPostBusy(false);
          return;
        }
        const res = await apiFetch<{ group: GroupItem }>('/api/admin/auto-accounts/groups', {
          method: 'POST',
          body: JSON.stringify({
            account_id: acc.id,
            name: autoGroupName.trim(),
            description: autoGroupDesc.trim(),
            privacy: autoGroupPrivacy,
          }),
        });
        setAutoGroupName('');
        setAutoGroupDesc('');
        setAutoGroupId(res.group.id);
        setAutoGroupAction('post');
        onNotify(`Created group "${res.group.name}" as @${acc.username}!`);
      } else {
        if (!autoGroupId) {
          setAutoAccountsError('Select a group to post in.');
          setQuickPostBusy(false);
          return;
        }
        if (!autoGroupBody.trim() && !autoGroupFile) {
          setAutoAccountsError('Write something or attach a photo/video.');
          setQuickPostBusy(false);
          return;
        }
        let mediaUrl: string | undefined;
        let mediaType: 'text' | 'photo' | 'video' = 'text';
        if (autoGroupFile) {
          const isVideo =
            autoGroupFile.type.startsWith('video/') ||
            /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(autoGroupFile.name);
          mediaUrl = await fastUploadFile(autoGroupFile, isVideo ? 'video' : 'photo');
          mediaType = isVideo ? 'video' : 'photo';
        }
        await apiFetch(`/api/admin/auto-accounts/groups/${encodeURIComponent(autoGroupId)}/post`, {
          method: 'POST',
          body: JSON.stringify({
            account_id: acc.id,
            body: autoGroupBody.trim(),
            media_url: mediaUrl,
            media_type: mediaType,
          }),
        });
        setAutoGroupBody('');
        setAutoGroupFile(null);
        setQuickPostAccountId(null);
        onNotify(`Posted to group as @${acc.username}!`);
      }
      await Promise.all([loadAutoAccounts(), loadOverview()]);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Group action failed.');
    } finally {
      setQuickPostBusy(false);
    }
  }

  function openAutoProfileEditor(acc: AutoAccountProfile) {
    if (quickPostAccountId === acc.id && autoMode === 'profile') {
      setQuickPostAccountId(null);
      return;
    }
    setQuickPostAccountId(acc.id);
    setAutoMode('profile');
    setAutoAccountsError('');
    setAutoProfileFirstName(acc.first_name || '');
    setAutoProfileLastName(acc.last_name || '');
    setAutoProfileBio(acc.bio || '');
    setAutoProfileAvatarFile(null);
    setAutoProfileCoverFile(null);
    if (autoProfileAvatarPreview) URL.revokeObjectURL(autoProfileAvatarPreview);
    if (autoProfileCoverPreview) URL.revokeObjectURL(autoProfileCoverPreview);
    setAutoProfileAvatarPreview(null);
    setAutoProfileCoverPreview(null);
  }

  async function handleAutoProfileSubmit(e: FormEvent, acc: AutoAccountProfile) {
    e.preventDefault();
    setQuickPostBusy(true);
    setAutoAccountsError('');
    try {
      const payload: Record<string, string> = {
        first_name: autoProfileFirstName.trim() || acc.first_name,
        last_name: autoProfileLastName.trim(),
        bio: autoProfileBio.trim(),
      };
      if (autoProfileAvatarFile) {
        payload.avatar_url = await fastUploadFile(autoProfileAvatarFile, 'photo');
      }
      if (autoProfileCoverFile) {
        payload.cover_url = await fastUploadFile(autoProfileCoverFile, 'photo');
      }
      await apiFetch(`/api/admin/auto-accounts/${encodeURIComponent(acc.id)}/profile`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      setAutoProfileAvatarFile(null);
      setAutoProfileCoverFile(null);
      if (autoProfileAvatarPreview) URL.revokeObjectURL(autoProfileAvatarPreview);
      if (autoProfileCoverPreview) URL.revokeObjectURL(autoProfileCoverPreview);
      setAutoProfileAvatarPreview(null);
      setAutoProfileCoverPreview(null);
      onNotify(`Updated profile & cover for @${acc.username}!`);
      await Promise.all([loadAutoAccounts(), loadOverview()]);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setQuickPostBusy(false);
    }
  }

  async function loadAutoChatThread(accountId: string, peerId: string) {
    if (!peerId) {
      setAutoMessages([]);
      return;
    }
    setAutoChatLoading(true);
    try {
      const res = await apiFetch<{ messages: MessageItem[] }>(
        `/api/admin/auto-accounts/${encodeURIComponent(accountId)}/messages/${encodeURIComponent(peerId)}`
      );
      setAutoMessages(res.messages || []);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not load chat messages.');
    } finally {
      setAutoChatLoading(false);
    }
  }

  async function openAutoChat(acc: AutoAccountProfile) {
    if (quickPostAccountId === acc.id && autoMode === 'chat') {
      setQuickPostAccountId(null);
      return;
    }
    setQuickPostAccountId(acc.id);
    setAutoMode('chat');
    setAutoAccountsError('');
    setAutoChatDraft('');
    setAutoChatFile(null);
    setAutoMessages([]);
    setAutoChatLoading(true);
    try {
      const res = await apiFetch<{ peers: AutoPeerItem[] }>(
        `/api/admin/auto-accounts/${encodeURIComponent(acc.id)}/peers`
      );
      const list = res.peers || [];
      setAutoPeers(list);
      const firstPeer = list[0]?.id || '';
      setAutoSelectedPeerId(firstPeer);
      if (firstPeer) {
        await loadAutoChatThread(acc.id, firstPeer);
      }
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not load users to chat with.');
    } finally {
      setAutoChatLoading(false);
    }
  }

  async function handleAutoChatSend(e: FormEvent, acc: AutoAccountProfile) {
    e.preventDefault();
    if (!autoSelectedPeerId) {
      setAutoAccountsError('Select a friend or user to chat with.');
      return;
    }
    if (!autoChatDraft.trim() && !autoChatFile) {
      setAutoAccountsError('Type a message or attach a photo, video, or audio.');
      return;
    }
    setAutoChatSending(true);
    setAutoAccountsError('');
    try {
      let mediaUrl: string | undefined;
      let mediaType: 'text' | 'image' | 'video' | 'audio' = 'text';
      let mediaName: string | undefined;
      if (autoChatFile) {
        const isVideo =
          autoChatFile.type.startsWith('video/') ||
          /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(autoChatFile.name);
        const isAudio =
          autoChatFile.type.startsWith('audio/') ||
          /\.(mp3|m4a|wav|ogg|aac)$/i.test(autoChatFile.name);
        const uploadKind: 'photo' | 'video' | 'audio' = isVideo
          ? 'video'
          : isAudio
          ? 'audio'
          : 'photo';
        mediaUrl = await fastUploadFile(autoChatFile, uploadKind);
        mediaType = isVideo ? 'video' : isAudio ? 'audio' : 'image';
        mediaName = autoChatFile.name;
      }
      const res = await apiFetch<{ message: MessageItem }>(
        `/api/admin/auto-accounts/${encodeURIComponent(acc.id)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            receiver_id: autoSelectedPeerId,
            body: autoChatDraft.trim(),
            media_type: mediaType,
            media_url: mediaUrl,
            media_name: mediaName,
          }),
        }
      );
      setAutoMessages((prev) => [...prev, res.message]);
      setAutoChatDraft('');
      setAutoChatFile(null);
      setAutoPeers((prev) =>
        prev.map((p) =>
          p.id === autoSelectedPeerId && p.friendship_status === 'none'
            ? { ...p, friendship_status: 'pending' }
            : p
        )
      );
      onNotify(`Message sent as @${acc.username}!`);
    } catch (err) {
      setAutoAccountsError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setAutoChatSending(false);
    }
  }

  async function openSourceFile(filePath: string) {
    setSelectedSourcePath(filePath);
    setSourceFileLoading(true);
    setSourceError('');
    try {
      const res = await apiFetch<{ path: string; content: string; size: number }>(
        `/api/admin/source-code/file?path=${encodeURIComponent(filePath)}`
      );
      setSelectedSourceContent(res.content);
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Could not load source file.');
      setSelectedSourceContent('');
    } finally {
      setSourceFileLoading(false);
    }
  }

  async function loadSourceIndex() {
    setSourceLoading(true);
    setSourceError('');
    try {
      const res = await apiFetch<SourceIndexResponse>('/api/admin/source-code');
      setSourceMeta(res);
      if (res.files.length > 0 && !selectedSourcePath) {
        const preferred =
          res.files.find((f) => f.path === 'package.json') ||
          res.files.find((f) => f.path === 'capacitor.config.ts') ||
          res.files[0];
        await openSourceFile(preferred.path);
      }
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Could not load APK source code.');
    } finally {
      setSourceLoading(false);
    }
  }

  async function copyTextToClipboard(text: string, label: string) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      onNotify(`Copied ${label} to clipboard!`);
    } catch {
      onNotify(`Could not copy ${label}. Try using Download instead.`);
    }
  }

  async function handleCopyAllSource() {
    setBundleBusy('copy');
    setSourceError('');
    try {
      const token = getAuthToken();
      const resp = await fetch(`${API_BASE}/api/admin/source-code/bundle?format=txt`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        throw new Error(`Could not fetch source bundle (HTTP ${resp.status}).`);
      }
      const txt = await resp.text();
      await copyTextToClipboard(txt, 'all full-stack source code');
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Could not copy all source code.');
    } finally {
      setBundleBusy(null);
    }
  }

  async function downloadSourceBundle(format: 'txt' | 'json' | 'unpack') {
    setBundleBusy(format);
    setSourceError('');
    try {
      const token = getAuthToken();
      const resp = await fetch(`${API_BASE}/api/admin/source-code/bundle?format=${format}`, {
        credentials: 'include',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!resp.ok) {
        throw new Error(`Could not download bundle (HTTP ${resp.status}).`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const filename =
        format === 'unpack'
          ? 'hash3-media-unpack.mjs'
          : `hash3-media-fullstack-source.${format}`;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      onNotify(`Downloaded ${filename}`);
    } catch (err) {
      setSourceError(err instanceof Error ? err.message : 'Download failed.');
    } finally {
      setBundleBusy(null);
    }
  }

  async function loadOverview() {
    try {
      const res = await apiFetch<AdminOverview>('/api/admin/overview');
      setData(res);
      setCfgDraft(res.site_config);
      setApkUrl(res.settings.apk_download_url || '');
      const prov = res.settings.proxy_provider === 'bright_data' ? 'bright_data' : 'oxylabs';
      setProxyProvider(prov);
      setProxyEndpoint(
        res.settings.proxy_endpoint ||
          (prov === 'bright_data' ? 'brd.superproxy.io:22225' : 'pr.oxylabs.io:7777')
      );
      setMonetizationEnabled(Boolean(res.settings.monetization_enabled));
      setEngagementEnabled(Boolean(res.settings.engagement_verification_enabled));
      setPaypalEnabled(Boolean(res.settings.paypal_enabled));
      setPaypalMode(res.settings.paypal_mode === 'live' ? 'live' : 'sandbox');
      setPaystackEnabled(Boolean(res.settings.paystack_enabled));
      setFlutterwaveEnabled(Boolean(res.settings.flutterwave_enabled));
      setCryptoEnabled(Boolean(res.settings.crypto_enabled));
      setCryptoWalletAddress(res.settings.crypto_wallet_address || '');
      if (
        res.settings.crypto_network === 'solana' ||
        res.settings.crypto_network === 'usdt_trc20' ||
        res.settings.crypto_network === 'ethereum'
      ) {
        setCryptoNetwork(res.settings.crypto_network);
      }
      if (!adPostId && res.posts[0]) setAdPostId(res.posts[0].id);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Admin access denied.');
    }
  }

  async function loadGitLabStatus(): Promise<boolean> {
    try {
      const status = await apiFetch<NonNullable<typeof gitlabStatus>>('/api/gitlab/auth/status');
      setGitlabStatus(status);
      if (status.connected) {
        setGitlabConnecting(false);
        setPendingAuthUrl('');
        setDeviceFlow(null);
        if (oauthPopupPollRef.current) {
          window.clearInterval(oauthPopupPollRef.current);
          oauthPopupPollRef.current = null;
        }
        if (devicePollTimerRef.current) {
          window.clearTimeout(devicePollTimerRef.current);
          devicePollTimerRef.current = null;
        }
        if (status.projects.length > 0) {
          const existing = status.projects.find(
            (p) => p.path === 'hash3-media-apk' || p.name.toLowerCase() === 'hash3-media-apk'
          );
          if (existing) {
            setGitlabSelectedProjectId(String(existing.id));
          }
        }
      }
      return status.connected;
    } catch {
      return false;
    }
  }

  async function loadBitriseStatus(): Promise<boolean> {
    try {
      const status = await apiFetch<NonNullable<typeof bitriseStatus>>('/api/bitrise/status');
      setBitriseStatus(status);
      if (status.error) {
        setBitriseError(status.error);
      } else {
        setBitriseError('');
      }
      if (status.connected && status.apps.length > 0 && !bitriseSelectedAppSlug) {
        const preferred =
          status.apps.find((a) => /hash3/i.test(a.title) || /hash3/i.test(a.repo_slug)) ||
          status.apps[0];
        if (preferred) {
          setBitriseSelectedAppSlug(preferred.slug);
        }
      }
      return status.connected;
    } catch {
      return false;
    }
  }

  useEffect(() => {
    if (section === 'apk_code' && !sourceMeta && !sourceLoading) {
      loadSourceIndex();
    }
  }, [section]);

  useEffect(() => {
    loadOverview();
    loadAutoAccounts();
    loadGitLabStatus();
    loadBitriseStatus();

    const handleOAuthOutcome = (msg: { type?: string; error?: string } | null) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'OAUTH_AUTH_SUCCESS') {
        if (oauthPopupPollRef.current) {
          window.clearInterval(oauthPopupPollRef.current);
          oauthPopupPollRef.current = null;
        }
        try {
          oauthPopupRef.current?.close();
        } catch {
          // Ignore close error
        }
        oauthPopupRef.current = null;
        setGitlabConnecting(false);
        setPendingAuthUrl('');
        setGitlabError('');
        loadGitLabStatus();
        onNotify('GitLab account connected.');
      } else if (msg.type === 'OAUTH_AUTH_ERROR') {
        if (oauthPopupPollRef.current) {
          window.clearInterval(oauthPopupPollRef.current);
          oauthPopupPollRef.current = null;
        }
        try {
          oauthPopupRef.current?.close();
        } catch {
          // Ignore close error
        }
        oauthPopupRef.current = null;
        setGitlabConnecting(false);
        setPendingAuthUrl('');
        setGitlabError(msg.error || 'GitLab OAuth authorization failed.');
      }
    };

    const onOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (oauthPopupRef.current && event.source && event.source !== oauthPopupRef.current) return;
      handleOAuthOutcome(event.data as { type?: string; error?: string } | null);
    };

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('hash3_gitlab_oauth');
        channel.onmessage = (ev: MessageEvent) => {
          handleOAuthOutcome(ev.data as { type?: string; error?: string } | null);
        };
      }
    } catch {
      channel = null;
    }

    const onReturnToTab = () => {
      if (document.visibilityState === 'visible') {
        loadGitLabStatus();
      }
    };

    window.addEventListener('message', onOAuthMessage);
    window.addEventListener('focus', onReturnToTab);
    document.addEventListener('visibilitychange', onReturnToTab);
    return () => {
      window.removeEventListener('message', onOAuthMessage);
      window.removeEventListener('focus', onReturnToTab);
      document.removeEventListener('visibilitychange', onReturnToTab);
      if (channel) {
        try {
          channel.close();
        } catch {
          // Ignore
        }
      }
      if (oauthPopupPollRef.current) window.clearInterval(oauthPopupPollRef.current);
      if (devicePollTimerRef.current) window.clearTimeout(devicePollTimerRef.current);
      if (pipelinePollRef.current) window.clearInterval(pipelinePollRef.current);
      if (bitrisePollRef.current) window.clearInterval(bitrisePollRef.current);
    };
  }, []);

  if (error) {
    return (
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center">
        <Shield className="w-8 h-8 text-[#E41E3F] mx-auto mb-2" />
        <h3 className="text-base font-bold text-[#050505]">Admin Panel Locked</h3>
        <p className="text-sm text-[#65676B] mt-1">{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center text-sm text-[#65676B]">
        Loading admin dashboard...
      </div>
    );
  }

  const verifiedCount = data.users.filter((u) => u.is_verified).length;
  const openReports = data.reports.filter((r) => r.status === 'open').length;
  const pendingWithdrawals = data.withdrawals.filter((w) => w.status === 'pending').length;

  async function toggleUserBlock(u: Profile) {
    await apiFetch(`/api/admin/users/${u.id}/block`, {
      method: 'POST',
      body: JSON.stringify({ blocked: !u.is_blocked }),
    });
    onNotify(u.is_blocked ? 'User unblocked.' : 'User blocked.');
    loadOverview();
  }

  async function clearVpnRestriction(u: Profile) {
    await apiFetch(`/api/admin/users/${u.id}/clear-vpn`, { method: 'POST' });
    onNotify(`VPN restriction cleared for ${u.full_name}.`);
    loadOverview();
  }

  async function setVerification(u: Profile, approved: boolean) {
    await apiFetch(`/api/admin/users/${u.id}/verify`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    });
    onNotify(approved ? 'Verification approved.' : 'Verification rejected.');
    loadOverview();
  }

  async function submitReward(e: FormEvent) {
    e.preventDefault();
    if (!rewardTarget) return;
    setRewardError('');
    setRewardBusy(true);
    try {
      await apiFetch(`/api/admin/users/${rewardTarget.id}/reward`, {
        method: 'POST',
        body: JSON.stringify({
          amount_usd: Number(rewardUsd || 0),
          followers_bonus: Number(rewardFollowers || 0),
          reason: rewardReason.trim() || 'Admin creator reward',
        }),
      });
      onNotify(`Reward sent to ${rewardTarget.full_name}.`);
      setRewardTarget(null);
      setRewardUsd('');
      setRewardFollowers('');
      setRewardReason('Creator milestone reward');
      await loadOverview();
    } catch (err) {
      setRewardError(err instanceof Error ? err.message : 'Could not send reward.');
    } finally {
      setRewardBusy(false);
    }
  }

  async function createAd(e: FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/ads', {
        method: 'POST',
        body: JSON.stringify({
          post_id: adPostId,
          title: adTitle,
          sponsor_name: adSponsor,
          click_url: adClickUrl,
          cta_label: adCtaLabel.trim() || 'Learn More',
          cpm_usd: Number(adCpm || 2),
        }),
      });
      setAdTitle('');
      setAdSponsor('');
      setAdClickUrl('');
      setAdCtaLabel('Learn More');
      onNotify('Sponsored ad assigned.');
      loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create ad.');
    }
  }

  async function removeAd(id: string) {
    try {
      await apiFetch(`/api/admin/ads/${encodeURIComponent(id)}`, { method: 'DELETE' });
      onNotify('Ad removed.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove ad.');
    }
  }

  async function togglePageBlock(p: PageItem) {
    await apiFetch(`/api/admin/pages/${p.id}/block`, {
      method: 'POST',
      body: JSON.stringify({ blocked: !p.is_blocked }),
    });
    loadOverview();
  }

  async function toggleGroupBlock(g: GroupItem) {
    await apiFetch(`/api/admin/groups/${g.id}/block`, {
      method: 'POST',
      body: JSON.stringify({ blocked: !g.is_blocked }),
    });
    loadOverview();
  }

  async function toggleChannelBlock(c: ChannelItem) {
    await apiFetch(`/api/admin/channels/${c.id}/block`, {
      method: 'POST',
      body: JSON.stringify({ blocked: !c.is_blocked }),
    });
    loadOverview();
  }

  async function processWithdrawal(w: WithdrawalRequest, status: 'approved' | 'rejected') {
    await apiFetch(`/api/admin/withdrawals/${w.id}/process`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    });
    onNotify(`Withdrawal ${status}.`);
    loadOverview();
  }

  async function postAnnouncement(e: FormEvent) {
    e.preventDefault();
    const res = await apiFetch<{ announcement: AnnouncementItem }>('/api/admin/announcements', {
      method: 'POST',
      body: JSON.stringify({ title: annTitle, body: annBody }),
    });
    if (res?.announcement) {
      syncAnnouncementToFirestore(res.announcement).catch(() => {});
    }
    setAnnTitle('');
    setAnnBody('');
    onNotify('Announcement published to everyone.');
    loadOverview();
  }

  async function sendNotification(e: FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/notifications', {
      method: 'POST',
      body: JSON.stringify({
        is_broadcast: notifRecipient === 'all',
        recipient_id: notifRecipient === 'all' ? undefined : notifRecipient,
        title: notifTitle,
        body: notifBody,
      }),
    });
    setNotifTitle('');
    setNotifBody('');
    onNotify('Notification sent.');
  }

  async function connectProxyProvider(e: FormEvent) {
    e.preventDefault();
    setProxyError('');
    try {
      await apiFetch('/api/admin/proxy/connect', {
        method: 'POST',
        body: JSON.stringify({
          provider: proxyProvider,
          endpoint: proxyEndpoint,
          username: proxyUsername || undefined,
          password: proxyPassword || undefined,
          enabled: true,
        }),
      });
      setProxyUsername('');
      setProxyPassword('');
      onNotify(`${proxyProvider === 'bright_data' ? 'Bright Data' : 'Oxylabs'} connected & sharing enabled.`);
      await loadOverview();
    } catch (err) {
      setProxyError(err instanceof Error ? err.message : 'Could not connect proxy provider.');
    }
  }

  async function toggleProxySharing() {
    if (!data) return;
    setProxyError('');
    try {
      await apiFetch('/api/admin/proxy/connect', {
        method: 'POST',
        body: JSON.stringify({
          provider: proxyProvider,
          endpoint: proxyEndpoint,
          enabled: !data.settings.proxy_enabled,
        }),
      });
      onNotify(!data.settings.proxy_enabled ? 'WiFi bandwidth sharing started.' : 'WiFi bandwidth sharing paused.');
      await loadOverview();
    } catch (err) {
      setProxyError(err instanceof Error ? err.message : 'Could not update sharing status.');
    }
  }

  async function updateMonetizationToggles(patch: {
    monetization_enabled?: boolean;
    engagement_verification_enabled?: boolean;
  }) {
    setToggleBusy(true);
    try {
      const res = await apiFetch<{
        monetization_enabled: boolean;
        engagement_verification_enabled: boolean;
      }>('/api/admin/monetization/toggle', {
        method: 'POST',
        body: JSON.stringify(patch),
      });
      setMonetizationEnabled(res.monetization_enabled);
      setEngagementEnabled(res.engagement_verification_enabled);
      onNotify('Monetization & verification settings updated live.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update toggle.');
    } finally {
      setToggleBusy(false);
    }
  }

  async function savePaymentKeys(e: FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/payments/config', {
        method: 'POST',
        body: JSON.stringify({
          paypal_enabled: paypalEnabled,
          paypal_mode: paypalMode,
          paypal_client_id: paypalClientId || undefined,
          paypal_secret: paypalSecret || undefined,
          paystack_enabled: paystackEnabled,
          paystack_public_key: paystackPublic || undefined,
          paystack_secret_key: paystackSecret || undefined,
          flutterwave_enabled: flutterwaveEnabled,
          flutterwave_public_key: flwPublic || undefined,
          flutterwave_secret_key: flwSecret || undefined,
          crypto_enabled: cryptoEnabled,
          crypto_network: cryptoNetwork,
          crypto_wallet_address: cryptoWalletAddress,
        }),
      });
      setPaypalClientId('');
      setPaypalSecret('');
      setPaystackPublic('');
      setPaystackSecret('');
      setFlwPublic('');
      setFlwSecret('');
      onNotify('Global payment settings saved securely on the server.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save payment settings.');
    }
  }

  async function testBrevoConnection() {
    setBrevoTesting(true);
    setBrevoStatusMsg(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        account_email?: string;
        sender_email?: string;
        sender_verified?: boolean;
        active_senders?: string[];
        error?: string;
      }>('/api/admin/brevo/test', { method: 'POST' });
      if (res.sender_verified) {
        setBrevoStatusMsg({
          ok: true,
          text: `Brevo connected! Verified sender: ${res.sender_email}.`,
        });
      } else {
        const list = res.active_senders?.length ? res.active_senders.join(', ') : 'none yet';
        setBrevoStatusMsg({
          ok: false,
          text: `API key works, but ${res.sender_email} is not a verified sender in Brevo. Active senders: ${list}.`,
        });
      }
    } catch (err) {
      setBrevoStatusMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Brevo test failed.',
      });
    } finally {
      setBrevoTesting(false);
    }
  }

  async function saveApkUrl(e: FormEvent) {
    e.preventDefault();
    await apiFetch('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({ apk_download_url: apkUrl }),
    });
    onNotify('APK download URL updated for Landing Page and Profile.');
    loadOverview();
  }

  async function handleClearAllPosts() {
    setClearingAllPosts(true);
    try {
      await apiFetch<{ ok: boolean; cleared_at: string }>('/api/admin/posts/clear-all', {
        method: 'POST',
      });
      await deleteAllFirestorePosts().catch(() => 0);
      setConfirmClearAllPosts(false);
      onNotify('All videos, photos, statuses, and posts cleared across the app.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not clear posts.');
    } finally {
      setClearingAllPosts(false);
    }
  }

  async function connectGitLab() {
    setGitlabError('');
    setPendingAuthUrl('');
    setGitlabConnecting(true);
    const authWindow = window.open('about:blank', 'oauth_popup', 'width=600,height=700');
    oauthPopupRef.current = authWindow;

    try {
      const res = await apiFetch<{ url: string }>('/api/gitlab/auth/url');
      if (!res.url) throw new Error('Could not build GitLab OAuth URL.');
      setPendingAuthUrl(res.url);

      if (authWindow) {
        authWindow.location.href = res.url;
      } else {
        setGitlabError(
          'Your browser blocked the automatic popup. Tap "Open GitLab Authorization" below to connect.'
        );
      }

      if (oauthPopupPollRef.current) window.clearInterval(oauthPopupPollRef.current);
      let ticks = 0;
      oauthPopupPollRef.current = window.setInterval(() => {
        ticks += 1;
        if (authWindow && authWindow.closed) {
          if (oauthPopupPollRef.current) {
            window.clearInterval(oauthPopupPollRef.current);
            oauthPopupPollRef.current = null;
          }
          oauthPopupRef.current = null;
          setGitlabConnecting(false);
          loadGitLabStatus();
          return;
        }
        if (ticks % 4 === 0) {
          loadGitLabStatus();
        }
      }, 500);
    } catch (err) {
      if (authWindow) {
        try {
          authWindow.close();
        } catch {
          // Ignore
        }
      }
      oauthPopupRef.current = null;
      setGitlabConnecting(false);
      setPendingAuthUrl('');
      setGitlabError(err instanceof Error ? err.message : 'Failed to start GitLab OAuth.');
    }
  }

  function cancelGitLabConnect() {
    if (oauthPopupPollRef.current) {
      window.clearInterval(oauthPopupPollRef.current);
      oauthPopupPollRef.current = null;
    }
    try {
      oauthPopupRef.current?.close();
    } catch {
      // Ignore
    }
    oauthPopupRef.current = null;
    setGitlabConnecting(false);
    setPendingAuthUrl('');
    loadGitLabStatus();
  }

  function cancelDeviceFlow() {
    if (devicePollTimerRef.current) {
      window.clearTimeout(devicePollTimerRef.current);
      devicePollTimerRef.current = null;
    }
    setDeviceFlow(null);
    setDeviceStarting(false);
  }

  async function startDeviceFlow() {
    setGitlabError('');
    setPendingAuthUrl('');
    setGitlabConnecting(false);
    if (oauthPopupPollRef.current) {
      window.clearInterval(oauthPopupPollRef.current);
      oauthPopupPollRef.current = null;
    }
    if (devicePollTimerRef.current) {
      window.clearTimeout(devicePollTimerRef.current);
      devicePollTimerRef.current = null;
    }
    setDeviceStarting(true);

    try {
      const res = await apiFetch<{
        flowId: string;
        user_code: string;
        verification_uri: string;
        verification_uri_complete: string;
        expires_in: number;
        interval: number;
      }>('/api/gitlab/device/start', { method: 'POST' });

      setDeviceFlow({
        flowId: res.flowId,
        user_code: res.user_code,
        verification_uri: res.verification_uri,
        verification_uri_complete: res.verification_uri_complete,
        interval: res.interval || 5,
      });

      try {
        window.open(res.verification_uri_complete, '_blank', 'noopener,noreferrer');
      } catch {
        // User can tap the button in the card directly
      }

      let currentDelayMs = Math.max(5, Number(res.interval || 5)) * 1000;
      const pollOnce = async () => {
        try {
          const pollRes = await apiFetch<{
            status: 'pending' | 'connected' | 'error';
            slow_down?: boolean;
            error?: string;
          }>('/api/gitlab/device/poll', {
            method: 'POST',
            body: JSON.stringify({ flowId: res.flowId }),
          });

          if (pollRes.status === 'connected') {
            devicePollTimerRef.current = null;
            setDeviceFlow(null);
            await loadGitLabStatus();
            onNotify('GitLab account connected!');
            return;
          }
          if (pollRes.status === 'error') {
            devicePollTimerRef.current = null;
            setDeviceFlow(null);
            setGitlabError(pollRes.error || 'GitLab Device Sign-In failed.');
            return;
          }
          if (pollRes.slow_down) {
            currentDelayMs += 5000;
          }
          devicePollTimerRef.current = window.setTimeout(pollOnce, currentDelayMs);
        } catch (err) {
          devicePollTimerRef.current = null;
          setDeviceFlow(null);
          setGitlabError(err instanceof Error ? err.message : 'GitLab Device Sign-In failed.');
        }
      };

      devicePollTimerRef.current = window.setTimeout(pollOnce, currentDelayMs);
    } catch (err) {
      setDeviceFlow(null);
      setGitlabError(err instanceof Error ? err.message : 'Could not start GitLab Device Sign-In.');
    } finally {
      setDeviceStarting(false);
    }
  }

  async function disconnectGitLab() {
    setGitlabError('');
    try {
      await apiFetch('/api/gitlab/auth/logout', { method: 'POST' });
      if (pipelinePollRef.current) {
        window.clearInterval(pipelinePollRef.current);
        pipelinePollRef.current = null;
      }
      setGitlabBuildResult(null);
      await loadGitLabStatus();
      onNotify('Disconnected GitLab account.');
    } catch (err) {
      setGitlabError(err instanceof Error ? err.message : 'Could not disconnect GitLab.');
    }
  }

  async function refreshPipelineStatus(projectId: number, pipelineId: number) {
    try {
      const res = await apiFetch<{
        pipeline: { id: number; status: string; web_url: string };
        job: { id: number; status: string; web_url: string; has_artifacts: boolean } | null;
      }>(`/api/gitlab/pipeline/${projectId}/${pipelineId}`);
      setGitlabBuildResult((prev) =>
        prev
          ? {
              ...prev,
              pipelineStatus: res.pipeline.status,
              pipelineUrl: res.pipeline.web_url || prev.pipelineUrl,
              jobId: res.job?.id ?? prev.jobId,
              jobStatus: res.job?.status ?? prev.jobStatus,
              hasArtifacts: Boolean(res.job?.has_artifacts),
            }
          : prev
      );
      if (['success', 'failed', 'canceled', 'skipped'].includes(res.pipeline.status)) {
        if (pipelinePollRef.current) {
          window.clearInterval(pipelinePollRef.current);
          pipelinePollRef.current = null;
        }
        if (res.pipeline.status === 'success') {
          onNotify('GitLab Android APK build finished cleanly!');
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }

  async function startGitLabBuild(e: FormEvent) {
    e.preventDefault();
    setGitlabError('');
    setGitlabBuilding(true);
    try {
      const res = await apiFetch<{
        project: { id: number; name: string; path_with_namespace: string; web_url: string };
        pipeline: { id: number; status: string; web_url: string } | null;
      }>('/api/gitlab/build', {
        method: 'POST',
        body: JSON.stringify({
          projectId: gitlabSelectedProjectId !== 'new' ? Number(gitlabSelectedProjectId) : undefined,
          projectName: gitlabRepoName.trim() || 'hash3-media-apk',
          branch: 'main',
        }),
      });

      const pipeId = res.pipeline?.id ?? null;
      setGitlabBuildResult({
        projectId: res.project.id,
        projectName: res.project.path_with_namespace || res.project.name,
        projectUrl: res.project.web_url,
        pipelineId: pipeId,
        pipelineStatus: res.pipeline?.status || 'pending',
        pipelineUrl: res.pipeline?.web_url || `${res.project.web_url}/-/pipelines`,
        jobId: null,
        jobStatus: null,
        hasArtifacts: false,
      });

      onNotify('Source code pushed to GitLab and Android APK pipeline started!');
      await loadGitLabStatus();

      if (pipeId) {
        if (pipelinePollRef.current) window.clearInterval(pipelinePollRef.current);
        refreshPipelineStatus(res.project.id, pipeId);
        pipelinePollRef.current = window.setInterval(() => {
          refreshPipelineStatus(res.project.id, pipeId);
        }, 6000);
      }
    } catch (err) {
      setGitlabError(err instanceof Error ? err.message : 'Could not push and build on GitLab.');
    } finally {
      setGitlabBuilding(false);
    }
  }

  async function downloadGitLabApk() {
    if (!gitlabBuildResult?.jobId) return;
    setGitlabDownloadBusy(true);
    setGitlabError('');
    try {
      const token = getAuthToken();
      const res = await fetch(
        `${API_BASE}/api/gitlab/artifact/${gitlabBuildResult.projectId}/${gitlabBuildResult.jobId}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        }
      );
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'hash3-media.apk';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Downloading hash3-media.apk...');
    } catch (err) {
      setGitlabError(err instanceof Error ? err.message : 'Failed to download APK from GitLab.');
    } finally {
      setGitlabDownloadBusy(false);
    }
  }

  async function refreshBitriseBuild(appSlug: string, buildSlug: string) {
    try {
      const res = await apiFetch<{
        build: {
          slug: string;
          build_number: number | null;
          status: number;
          status_text: string;
          abort_reason: string | null;
        };
        artifact: { slug: string; title: string; file_size_bytes: number } | null;
      }>(`/api/bitrise/build/${encodeURIComponent(appSlug)}/${encodeURIComponent(buildSlug)}`);

      setBitriseBuildResult((prev) =>
        prev
          ? {
              ...prev,
              buildNumber: res.build.build_number ?? prev.buildNumber,
              status: res.build.status,
              statusText: res.build.status_text || prev.statusText,
              artifactSlug: res.artifact?.slug ?? prev.artifactSlug,
              artifactTitle: res.artifact?.title ?? prev.artifactTitle,
            }
          : prev
      );

      if (res.build.status !== 0) {
        if (bitrisePollRef.current) {
          window.clearInterval(bitrisePollRef.current);
          bitrisePollRef.current = null;
        }
        if (res.build.status === 1) {
          onNotify('Bitrise Android APK build finished cleanly!');
        } else if (res.build.abort_reason) {
          setBitriseError(`Bitrise build ${res.build.status_text}: ${res.build.abort_reason}`);
        }
      }
    } catch {
      // Ignore transient poll errors
    }
  }

  async function startBitriseBuild(e: FormEvent) {
    e.preventDefault();
    if (!bitriseSelectedAppSlug) {
      setBitriseError('Select a Bitrise app first.');
      return;
    }
    setBitriseError('');
    setBitriseBuilding(true);
    try {
      const selectedApp = bitriseStatus?.apps.find((a) => a.slug === bitriseSelectedAppSlug);
      const res = await apiFetch<{
        app_slug: string;
        build_slug: string;
        build_number: number | null;
        build_url: string;
        status: number;
        status_text: string;
      }>('/api/bitrise/build', {
        method: 'POST',
        body: JSON.stringify({
          appSlug: bitriseSelectedAppSlug,
          branch: bitriseBranch.trim() || 'main',
          workflowId: bitriseWorkflow.trim() || 'primary',
          syncYml: bitriseSyncYml,
        }),
      });

      setBitriseBuildResult({
        appSlug: res.app_slug,
        appTitle: selectedApp?.title || res.app_slug,
        buildSlug: res.build_slug,
        buildNumber: res.build_number,
        buildUrl: res.build_url,
        status: res.status,
        statusText: res.status_text || 'in-progress',
        artifactSlug: null,
        artifactTitle: null,
      });

      onNotify('Bitrise Android APK build started!');
      if (bitrisePollRef.current) window.clearInterval(bitrisePollRef.current);
      refreshBitriseBuild(res.app_slug, res.build_slug);
      bitrisePollRef.current = window.setInterval(() => {
        refreshBitriseBuild(res.app_slug, res.build_slug);
      }, 6000);
    } catch (err) {
      setBitriseError(err instanceof Error ? err.message : 'Could not trigger Bitrise APK build.');
    } finally {
      setBitriseBuilding(false);
    }
  }

  async function downloadBitriseApk() {
    if (!bitriseBuildResult?.artifactSlug) return;
    setBitriseDownloadBusy(true);
    setBitriseError('');
    try {
      const token = getAuthToken();
      const res = await fetch(
        `${API_BASE}/api/bitrise/artifact/${encodeURIComponent(bitriseBuildResult.appSlug)}/${encodeURIComponent(bitriseBuildResult.buildSlug)}/${encodeURIComponent(bitriseBuildResult.artifactSlug)}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: 'include',
        }
      );
      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = bitriseBuildResult.artifactTitle || 'hash3-media.apk';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      onNotify('Downloading hash3-media.apk from Bitrise...');
    } catch (err) {
      setBitriseError(err instanceof Error ? err.message : 'Could not download APK from Bitrise.');
    } finally {
      setBitriseDownloadBusy(false);
    }
  }

  async function applyAiWebEdit(e: FormEvent) {
    e.preventDefault();
    if (!aiPrompt.trim()) return;
    setAiError('');
    setAiBusy(true);
    try {
      const res = await apiFetch<{ site_config: SiteConfig }>('/api/admin/site-config/ai-edit', {
        method: 'POST',
        body: JSON.stringify({ prompt: aiPrompt.trim() }),
      });
      setCfgDraft(res.site_config);
      onSiteConfigUpdated?.(res.site_config);
      setAiPrompt('');
      onNotify('Web App updated live using AI Web Editor.');
      await loadOverview();
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'AI editor could not apply change.');
    } finally {
      setAiBusy(false);
    }
  }

  async function saveManualSiteConfig(e: FormEvent) {
    e.preventDefault();
    if (!cfgDraft) return;
    try {
      const res = await apiFetch<{ site_config: SiteConfig }>('/api/admin/site-config', {
        method: 'PATCH',
        body: JSON.stringify(cfgDraft),
      });
      setCfgDraft(res.site_config);
      onSiteConfigUpdated?.(res.site_config);
      onNotify('Web App theme and copy saved live.');
      await loadOverview();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not save site config.');
    }
  }

  const tabs: Array<{ id: AdminSection; label: string }> = [
    { id: 'monetization', label: 'Monetization & Payments' },
    { id: 'auto_accounts', label: `Auto Accounts (${autoAccounts.length || 10}) & 300 Videos` },
    { id: 'bandwidth', label: 'Bandwidth & APK' },
    { id: 'users', label: `Users (${data.users.length})` },
    { id: 'ads', label: `Ads Manager (${data.ads?.length || 0})` },
    { id: 'pages', label: `Pages (${data.pages.length})` },
    { id: 'groups', label: `Groups (${data.groups.length})` },
    { id: 'channels', label: `Channels (${data.channels?.length || 0})` },
    { id: 'reports', label: `Reports (${openReports})` },
    { id: 'withdrawals', label: `Withdrawals (${pendingWithdrawals})` },
    { id: 'broadcast', label: 'Broadcast' },
    { id: 'web_editor', label: 'AI Web Editor' },
    { id: 'apk_code', label: 'APK Source Code' },
  ];

  return (
    <div className="space-y-5">
      {/* KPI Overview */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
          <p className="text-xs text-[#65676B]">Total Users</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#050505] mt-1">
            {data.bandwidth.total_users}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
          <p className="text-xs text-[#65676B]">Verified Users</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#1877F2] mt-1">
            {verifiedCount}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
          <p className="text-xs text-[#65676B]">Brevo OTP Today</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#050505] mt-1">
            {data.settings.otp_sent_today_brevo ?? 0} / {data.settings.otp_daily_cap ?? 295}
          </p>
        </div>
        <div className="bg-white rounded-xl border border-[#E4E6EB] p-4">
          <p className="text-xs text-[#65676B]">Total Data Shared</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#050505] mt-1">
            {data.bandwidth.total_shared_gb.toFixed(2)} GB
          </p>
        </div>
      </div>

      {/* 1,500-User Proxy Activation Alert */}
      {data.bandwidth.threshold_reached && (
        <div className="bg-[#FEF3C7] border border-[#F59E0B] rounded-xl p-4 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#B45309] shrink-0 mt-0.5" />
          <div className="text-sm text-[#78350F]">
            <p className="font-bold">1,500-User Threshold Reached — Connect Oxylabs or Bright Data</p>
            <p className="text-xs mt-0.5">
              Enter your Oxylabs or Bright Data credentials below to start sharing bandwidth with your proxy partner.
            </p>
          </div>
        </div>
      )}

      {/* Section Filter Bar */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-1.5 flex items-center gap-1 overflow-x-auto no-scrollbar">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSection(t.id)}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
              section === t.id ? 'bg-[#1877F2] text-white' : 'text-[#65676B] hover:bg-[#F0F2F5]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Active Section */}
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-5">
        {section === 'monetization' && (
          <div className="space-y-6">
            {/* Admin-Only 1,500 User Milestone Status */}
            <div
              className={`p-4 rounded-xl border ${
                data.bandwidth.threshold_reached
                  ? 'bg-[#ECFDF5] border-[#10B981]'
                  : 'bg-[#F8FAFC] border-[#E4E6EB]'
              }`}
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs font-bold text-[#0B1B3F]">
                  {data.bandwidth.threshold_reached
                    ? 'Milestone Reached — You can now enable Monetization for all users'
                    : 'Admin-Only Milestone Monitor (Hidden from regular users)'}
                </p>
                <span className="text-xs font-mono font-bold text-[#1877F2] tabular-nums">
                  {data.bandwidth.total_users.toLocaleString()} /{' '}
                  {data.bandwidth.proxy_threshold.toLocaleString()} users
                </span>
              </div>
              <div className="mt-2 w-full h-2 rounded-full bg-[#E4E6EB] overflow-hidden">
                <div
                  className="h-full bg-[#1877F2]"
                  style={{
                    width: `${Math.min(
                      100,
                      (data.bandwidth.total_users / Math.max(1, data.bandwidth.proxy_threshold)) * 100
                    )}%`,
                  }}
                />
              </div>
            </div>

            {/* Master Toggles */}
            <div className="space-y-3">
              <h3 className="text-base font-bold text-[#050505]">
                Monetization &amp; Engagement Switches
              </h3>
              <div className="divide-y divide-[#E4E6EB] border border-[#E4E6EB] rounded-xl overflow-hidden">
                <div className="p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#050505]">Enable Monetization Page</p>
                    <p className="text-xs text-[#65676B]">
                      When ON, users can see and open Monetization inside Settings.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={toggleBusy}
                    onClick={() =>
                      updateMonetizationToggles({ monetization_enabled: !monetizationEnabled })
                    }
                    className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center shrink-0 ${
                      monetizationEnabled
                        ? 'bg-[#1877F2] justify-end'
                        : 'bg-[#CBD5E1] justify-start'
                    }`}
                    aria-label="Toggle Monetization Page"
                  >
                    <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
                  </button>
                </div>

                <div className="p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#050505]">
                      Enable Engagement &amp; Verification ($1 / ₦1,550)
                    </p>
                    <p className="text-xs text-[#65676B]">
                      Allows users to pay verification and start creator engagement using the enabled payment options below.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={toggleBusy}
                    onClick={() =>
                      updateMonetizationToggles({
                        engagement_verification_enabled: !engagementEnabled,
                      })
                    }
                    className={`w-12 h-7 rounded-full p-1 transition-colors flex items-center shrink-0 ${
                      engagementEnabled
                        ? 'bg-[#1877F2] justify-end'
                        : 'bg-[#CBD5E1] justify-start'
                    }`}
                    aria-label="Toggle Engagement and Verification"
                  >
                    <span className="w-5 h-5 rounded-full bg-white shadow-sm block" />
                  </button>
                </div>
              </div>
            </div>

            {/* Global Payment Methods Setup */}
            <form onSubmit={savePaymentKeys} className="space-y-4 pt-2 border-t border-[#E4E6EB]">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-[#1877F2]" />
                <h3 className="text-base font-bold text-[#050505]">
                  Global Payment Options (Disabled Until Turned ON)
                </h3>
              </div>
              <p className="text-xs text-[#65676B]">
                Card checkouts redirect users to the official Flutterwave, Paystack, or PayPal hosted page so card credentials are never stored in our database.
              </p>

              {/* PayPal */}
              <div className="p-4 rounded-xl border border-[#E4E6EB] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#050505]">PayPal ($1.00 USD)</p>
                    <p className="text-xs text-[#65676B]">
                      {data.settings.paypal_configured
                        ? 'API credentials saved'
                        : 'Not configured yet'}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={paypalEnabled}
                      onChange={(e) => setPaypalEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#1877F2]"
                    />
                    {paypalEnabled ? 'ON' : 'OFF'}
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <select
                    value={paypalMode}
                    onChange={(e) =>
                      setPaypalMode(e.target.value === 'live' ? 'live' : 'sandbox')
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                  >
                    <option value="sandbox">Sandbox (Testing)</option>
                    <option value="live">Live (Real Payments)</option>
                  </select>
                  <input
                    type="text"
                    value={paypalClientId}
                    onChange={(e) => setPaypalClientId(e.target.value)}
                    placeholder={
                      data.settings.paypal_configured
                        ? 'Leave blank to keep Client ID'
                        : 'PayPal Client ID'
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                  <input
                    type="password"
                    value={paypalSecret}
                    onChange={(e) => setPaypalSecret(e.target.value)}
                    placeholder={
                      data.settings.paypal_configured
                        ? 'Leave blank to keep Secret'
                        : 'PayPal Secret Key'
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                </div>
              </div>

              {/* Flutterwave */}
              <div className="p-4 rounded-xl border border-[#E4E6EB] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#050505]">
                      Flutterwave (International Cards, Transfer, Mobile Money)
                    </p>
                    <p className="text-xs text-[#65676B]">
                      {data.settings.flutterwave_configured
                        ? 'API credentials saved'
                        : 'Not configured yet'}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={flutterwaveEnabled}
                      onChange={(e) => setFlutterwaveEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#1877F2]"
                    />
                    {flutterwaveEnabled ? 'ON' : 'OFF'}
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={flwPublic}
                    onChange={(e) => setFlwPublic(e.target.value)}
                    placeholder={
                      data.settings.flutterwave_configured
                        ? 'Leave blank to keep Public Key'
                        : 'Flutterwave Public Key'
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                  <input
                    type="password"
                    value={flwSecret}
                    onChange={(e) => setFlwSecret(e.target.value)}
                    placeholder={
                      data.settings.flutterwave_configured
                        ? 'Leave blank to keep Secret Key'
                        : 'Flutterwave Secret Key'
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                </div>
              </div>

              {/* Paystack */}
              <div className="p-4 rounded-xl border border-[#E4E6EB] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#050505]">
                      Paystack (Cards &amp; Bank Transfer)
                    </p>
                    <p className="text-xs text-[#65676B]">
                      {data.settings.paystack_configured
                        ? 'API credentials saved'
                        : 'Not configured yet'}
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={paystackEnabled}
                      onChange={(e) => setPaystackEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#1877F2]"
                    />
                    {paystackEnabled ? 'ON' : 'OFF'}
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={paystackPublic}
                    onChange={(e) => setPaystackPublic(e.target.value)}
                    placeholder={
                      data.settings.paystack_configured
                        ? 'Leave blank to keep Public Key'
                        : 'Paystack Public Key'
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                  <input
                    type="password"
                    value={paystackSecret}
                    onChange={(e) => setPaystackSecret(e.target.value)}
                    placeholder={
                      data.settings.paystack_configured
                        ? 'Leave blank to keep Secret Key'
                        : 'Paystack Secret Key'
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                </div>
              </div>

              {/* Crypto Wallet */}
              <div className="p-4 rounded-xl border border-[#E4E6EB] space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-[#050505]">
                      Crypto Wallet ($1.00 USD)
                    </p>
                    <p className="text-xs text-[#65676B]">
                      Connects users to pay directly from their phone wallet.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={cryptoEnabled}
                      onChange={(e) => setCryptoEnabled(e.target.checked)}
                      className="w-4 h-4 accent-[#1877F2]"
                    />
                    {cryptoEnabled ? 'ON' : 'OFF'}
                  </label>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  <select
                    value={cryptoNetwork}
                    onChange={(e) =>
                      setCryptoNetwork(
                        e.target.value === 'usdt_trc20'
                          ? 'usdt_trc20'
                          : e.target.value === 'ethereum'
                          ? 'ethereum'
                          : 'solana'
                      )
                    }
                    className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                  >
                    <option value="solana">Solana (SOL / USDC)</option>
                    <option value="usdt_trc20">TRON (USDT TRC-20)</option>
                    <option value="ethereum">Ethereum (ETH / USDT)</option>
                  </select>
                  <input
                    type="text"
                    value={cryptoWalletAddress}
                    onChange={(e) => setCryptoWalletAddress(e.target.value)}
                    placeholder="Admin receiving wallet address"
                    className="md:col-span-2 min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs font-mono"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold"
              >
                Save Global Payment Settings
              </button>
            </form>
          </div>
        )}

        {section === 'bandwidth' && (
          <div className="space-y-6">
            {/* Brevo Daily OTP Cap Status */}
            <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E4E6EB] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Mail className="w-4 h-4 text-[#1877F2]" />
                  <div>
                    <p className="text-xs font-bold text-[#050505]">
                      Brevo OTP Email Quota ({data.settings.brevo_configured ? 'Connected' : 'Awaiting BREVO_API_KEY Secret'})
                    </p>
                    <p className="text-[11px] text-[#65676B]">
                      Sender: {data.settings.brevo_sender_email || 'hash3mediamail@gmail.com'} (Hash3 Media) · Firebase Firestore: {data.settings.firebase_configured ? `Connected (${data.settings.firebase_project_id})` : 'Not configured'}. Auto-switches after {data.settings.otp_daily_cap ?? 295} emails/day.
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-[#1877F2] tabular-nums">
                    {data.settings.otp_sent_today_brevo ?? 0} / {data.settings.otp_daily_cap ?? 295} used today
                  </span>
                  <button
                    type="button"
                    disabled={brevoTesting}
                    onClick={testBrevoConnection}
                    className="px-3 py-1.5 rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] disabled:opacity-60 text-xs font-semibold whitespace-nowrap"
                  >
                    {brevoTesting ? 'Testing...' : 'Test Brevo'}
                  </button>
                </div>
              </div>
              {brevoStatusMsg && (
                <p
                  className={`text-xs font-medium px-3 py-2 rounded-lg ${
                    brevoStatusMsg.ok
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'bg-[#FEE2E2] text-[#B91C1C]'
                  }`}
                >
                  {brevoStatusMsg.text}
                </p>
              )}
            </div>

            {/* Supabase Lifetime Cloud Storage & Database Backup */}
            <div className="p-4 rounded-xl bg-[#F8F9FA] border border-[#E4E6EB] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-[#050505]">
                    Supabase Lifetime Storage &amp; Database Backup (
                    {data.settings.supabase_live_verified
                      ? 'Live Verified'
                      : data.settings.supabase_configured
                      ? 'Configured — Check Connection'
                      : 'Secrets Missing'}
                    )
                  </p>
                  <p className="text-[11px] text-[#65676B]">
                    {data.settings.supabase_live_verified
                      ? `Media bucket (hash3-media) & private backup bucket (hash3-state) are active.${
                          data.settings.supabase_last_synced_at
                            ? ` Last synced: ${new Date(data.settings.supabase_last_synced_at).toLocaleString()}.`
                            : ''
                        }`
                      : data.settings.supabase_error ||
                        'Add VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and VITE_SUPABASE_ANON_KEY in Secrets.'}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                    data.settings.supabase_live_verified
                      ? 'bg-[#DCFCE7] text-[#166534]'
                      : 'bg-[#FEE2E2] text-[#B91C1C]'
                  }`}
                >
                  {data.settings.supabase_live_verified ? 'Lifetime Sync Active' : 'Needs Check'}
                </span>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E4E6EB]">
                <p className="text-[11px] text-[#65676B]">
                  Current posts in app: <strong className="text-[#050505]">{data.posts.length}</strong>
                </p>
                {!confirmClearAllPosts ? (
                  <button
                    type="button"
                    disabled={clearingAllPosts}
                    onClick={() => setConfirmClearAllPosts(true)}
                    className="px-3 py-1.5 rounded-lg bg-[#FEE2E2] text-[#B91C1C] hover:bg-[#FECACA] text-xs font-semibold"
                  >
                    Remove All Posts (Videos &amp; Photos)
                  </button>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={clearingAllPosts}
                      onClick={handleClearAllPosts}
                      className="px-3 py-1.5 rounded-lg bg-[#DC2626] text-white hover:bg-[#B91C1C] disabled:opacity-60 text-xs font-semibold"
                    >
                      {clearingAllPosts ? 'Removing...' : 'Confirm Remove All Posts'}
                    </button>
                    <button
                      type="button"
                      disabled={clearingAllPosts}
                      onClick={() => setConfirmClearAllPosts(false)}
                      className="px-3 py-1.5 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Oxylabs / Bright Data */}
            <div>
              <div className="flex items-center justify-between gap-3 flex-wrap mb-1">
                <div className="flex items-center gap-2">
                  <Wifi className="w-4 h-4 text-[#1877F2]" />
                  <h3 className="text-base font-bold text-[#050505]">
                    Connect Oxylabs or Bright Data
                  </h3>
                </div>
                <span className="text-xs font-semibold text-[#050505]">
                  Sharing status: {data.settings.proxy_enabled ? 'Active' : 'Paused'}
                </span>
              </div>
              <p className="text-xs text-[#65676B] tabular-nums">
                {data.bandwidth.total_users} / {data.bandwidth.proxy_threshold} users registered ·{' '}
                {data.settings.proxy_credentials_configured
                  ? `Connected (${data.settings.proxy_provider === 'bright_data' ? 'Bright Data' : 'Oxylabs'}${
                      data.settings.proxy_username_masked ? ` · ${data.settings.proxy_username_masked}` : ''
                    })`
                  : 'Credentials not connected yet'}
              </p>
              <div className="mt-2.5 w-full h-2.5 rounded-full bg-[#E4E6EB] overflow-hidden">
                <div
                  className="h-full bg-[#1877F2]"
                  style={{
                    width: `${Math.min(100, (data.bandwidth.total_users / Math.max(1, data.bandwidth.proxy_threshold)) * 100)}%`,
                  }}
                />
              </div>
            </div>

            {proxyError && (
              <div className="px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                {proxyError}
              </div>
            )}

            <form onSubmit={connectProxyProvider} className="space-y-3 pt-3 border-t border-[#E4E6EB]">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Proxy Partner</label>
                  <select
                    value={proxyProvider}
                    onChange={(e) => {
                      const next = e.target.value === 'bright_data' ? 'bright_data' : 'oxylabs';
                      setProxyProvider(next);
                      setProxyEndpoint(
                        next === 'bright_data' ? 'brd.superproxy.io:22225' : 'pr.oxylabs.io:7777'
                      );
                    }}
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] bg-white text-sm"
                  >
                    <option value="oxylabs">Oxylabs</option>
                    <option value="bright_data">Bright Data</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Proxy Host &amp; Port</label>
                  <input
                    type="text"
                    required
                    value={proxyEndpoint}
                    onChange={(e) => setProxyEndpoint(e.target.value)}
                    placeholder="pr.oxylabs.io:7777"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">
                    {proxyProvider === 'bright_data' ? 'Bright Data Username / Zone' : 'Oxylabs Username'}
                  </label>
                  <input
                    type="text"
                    value={proxyUsername}
                    onChange={(e) => setProxyUsername(e.target.value)}
                    placeholder={
                      data.settings.proxy_credentials_configured
                        ? 'Leave blank to keep saved username'
                        : 'Enter account username'
                    }
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">
                    API Password / Key
                  </label>
                  <input
                    type="password"
                    value={proxyPassword}
                    onChange={(e) => setProxyPassword(e.target.value)}
                    placeholder={
                      data.settings.proxy_credentials_configured
                        ? 'Leave blank to keep saved password'
                        : 'Enter provider password'
                    }
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="submit"
                  className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold"
                >
                  Save &amp; Start Sharing
                </button>
                <button
                  type="button"
                  onClick={toggleProxySharing}
                  className="min-h-[40px] px-4 rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] text-xs font-semibold"
                >
                  {data.settings.proxy_enabled ? 'Pause Sharing' : 'Resume Sharing'}
                </button>
              </div>
            </form>

            {/* Android APK Download URL Setting */}
            <form onSubmit={saveApkUrl} className="pt-4 border-t border-[#E4E6EB] space-y-2.5">
              <label className="block text-xs font-semibold text-[#050505]">
                Android APK Download Link (updates Landing Page &amp; Profile buttons)
              </label>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={apkUrl}
                  onChange={(e) => setApkUrl(e.target.value)}
                  placeholder="https://gitlab.com/OWNER/hash3-media-apk/-/jobs/artifacts/main/raw/hash3-media.apk?job=build_android_apk"
                  className="flex-1 min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-sm"
                />
                <button type="submit" className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] text-white text-xs font-semibold whitespace-nowrap">
                  Update APK Link
                </button>
              </div>
            </form>

            {/* GitLab OAuth & CI/CD APK Builder */}
            <div className="pt-5 border-t border-[#E4E6EB] space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="flex items-center gap-2">
                    <GitBranch className="w-4 h-4 text-[#FC6D26]" />
                    <h3 className="text-base font-bold text-[#050505]">
                      GitLab Auth &amp; Android APK Builder
                    </h3>
                  </div>
                  <p className="text-xs text-[#65676B] mt-1">
                    Connect your GitLab account via OAuth, push this project with <code className="font-mono">.gitlab-ci.yml</code>, and build a standalone <code className="font-mono">hash3-media.apk</code> automatically.
                  </p>
                </div>
                {gitlabStatus?.connected && gitlabStatus.user ? (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#166534] bg-[#DCFCE7] px-2.5 py-1 rounded-full">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      @{gitlabStatus.user.username}
                    </span>
                    <button
                      type="button"
                      onClick={disconnectGitLab}
                      className="min-h-[34px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={startDeviceFlow}
                      disabled={deviceStarting || gitlabStatus?.configured === false}
                      className="min-h-[40px] px-4 rounded-lg bg-[#FC6D26] hover:bg-[#E24329] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2"
                    >
                      <GitBranch className="w-4 h-4" />
                      {deviceStarting
                        ? 'Starting...'
                        : deviceFlow
                        ? 'Waiting on GitLab...'
                        : 'Connect via Device Code'}
                    </button>
                    <button
                      type="button"
                      onClick={connectGitLab}
                      disabled={gitlabConnecting || gitlabStatus?.configured === false}
                      className="min-h-[40px] px-3.5 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] disabled:opacity-50 text-[#050505] text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      {gitlabConnecting ? 'Connecting...' : 'Browser OAuth'}
                    </button>
                    {gitlabConnecting && (
                      <button
                        type="button"
                        onClick={cancelGitLabConnect}
                        className="min-h-[40px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] text-xs font-semibold"
                      >
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => loadGitLabStatus()}
                      className="min-h-[40px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Check Status
                    </button>
                  </div>
                )}
              </div>

              {deviceFlow && !gitlabStatus?.connected && (
                <div className="p-4 rounded-xl bg-[#FFF7ED] border border-[#FDBA74] space-y-3 text-xs text-[#9A3412]">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="font-bold text-sm text-[#7C2D12]">
                        Confirm on GitLab (No Redirect Needed)
                      </p>
                      <p className="mt-0.5">
                        Tap <strong>Authorize on GitLab</strong> below, verify code{' '}
                        <code className="font-mono font-bold text-sm bg-white px-2 py-0.5 rounded border border-[#FED7AA] select-all text-[#050505]">
                          {deviceFlow.user_code}
                        </code>{' '}
                        and approve. This page updates automatically once approved.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={cancelDeviceFlow}
                      className="min-h-[34px] px-3 rounded-lg bg-white border border-[#FED7AA] text-[#7C2D12] font-semibold"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={deviceFlow.verification_uri_complete}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[40px] px-4 rounded-lg bg-[#FC6D26] hover:bg-[#E24329] text-white font-semibold inline-flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-4 h-4" />
                      Authorize on GitLab
                    </a>
                    <span className="text-[11px] text-[#9A3412]">
                      Works directly on mobile without returning via callback URL.
                    </span>
                  </div>
                </div>
              )}

              {pendingAuthUrl && !gitlabStatus?.connected && (
                <div className="p-3 rounded-lg bg-[#FFF7ED] border border-[#FDBA74] text-xs text-[#9A3412] flex flex-wrap items-center justify-between gap-2">
                  <span>Tap the button if GitLab did not open automatically:</span>
                  <a
                    href={pendingAuthUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="min-h-[34px] px-3.5 rounded-lg bg-[#FC6D26] text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Open GitLab Authorization
                  </a>
                </div>
              )}

              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E4E6EB] text-xs text-[#4B5563] space-y-1">
                <p>
                  <span className="font-semibold text-[#050505]">OAuth Redirect URI:</span>{' '}
                  <code className="font-mono break-all select-all">
                    {gitlabStatus?.callback_url ||
                      (typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback')}
                  </code>
                </p>
                {gitlabStatus?.callback_url &&
                  typeof window !== 'undefined' &&
                  new URL(gitlabStatus.callback_url).origin !== window.location.origin && (
                    <p className="text-[#B45309] font-medium">
                      For OAuth and building on GitLab, open this admin panel directly at{' '}
                      <a
                        href={new URL(gitlabStatus.callback_url).origin}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline font-mono"
                      >
                        {new URL(gitlabStatus.callback_url).origin}
                      </a>
                      .
                    </p>
                  )}
                {gitlabStatus && !gitlabStatus.configured && (
                  <p className="text-[#B45309] font-medium">
                    Add <code className="font-mono">GITLAB_CLIENT_ID</code> and <code className="font-mono">GITLAB_CLIENT_SECRET</code> in Settings &gt; Secrets before connecting.
                  </p>
                )}
              </div>

              {gitlabError && (
                <div className="px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                  {gitlabError}
                </div>
              )}

              {gitlabStatus?.connected && (
                <form onSubmit={startGitLabBuild} className="space-y-3 bg-[#F8FAFC] p-4 rounded-xl border border-[#E4E6EB]">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">
                        Target GitLab Project
                      </label>
                      <select
                        value={gitlabSelectedProjectId}
                        onChange={(e) => setGitlabSelectedProjectId(e.target.value)}
                        className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-sm"
                      >
                        <option value="new">Create / Reuse by Name Below</option>
                        {gitlabStatus.projects.map((p) => (
                          <option key={p.id} value={String(p.id)}>
                            {p.path_with_namespace}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-[#050505] mb-1">
                        New Project Slug (when creating)
                      </label>
                      <input
                        type="text"
                        value={gitlabRepoName}
                        disabled={gitlabSelectedProjectId !== 'new'}
                        onChange={(e) => setGitlabRepoName(e.target.value)}
                        placeholder="hash3-media-apk"
                        className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white disabled:bg-[#F0F2F5] text-sm font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <button
                      type="submit"
                      disabled={gitlabBuilding}
                      className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2"
                    >
                      <GitBranch className="w-4 h-4" />
                      {gitlabBuilding ? 'Pushing Code & Triggering CI...' : 'Push & Build APK on GitLab'}
                    </button>
                  </div>

                  {gitlabBuildResult && (
                    <div className="mt-3 p-3.5 rounded-lg bg-white border border-[#E4E6EB] space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <p className="font-bold text-[#050505]">{gitlabBuildResult.projectName}</p>
                          <p className="text-[#65676B] mt-0.5">
                            Pipeline Status:{' '}
                            <span className="font-semibold uppercase text-[#050505]">
                              {gitlabBuildResult.pipelineStatus}
                            </span>
                            {gitlabBuildResult.jobStatus ? ` · Job: ${gitlabBuildResult.jobStatus}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          {gitlabBuildResult.pipelineId && (
                            <button
                              type="button"
                              onClick={() =>
                                refreshPipelineStatus(
                                  gitlabBuildResult.projectId,
                                  gitlabBuildResult.pipelineId!
                                )
                              }
                              className="min-h-[34px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] font-semibold inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              Refresh
                            </button>
                          )}
                          <a
                            href={gitlabBuildResult.pipelineUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="min-h-[34px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] font-semibold inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            View Pipeline
                          </a>
                          {gitlabBuildResult.hasArtifacts && gitlabBuildResult.jobId && (
                            <button
                              type="button"
                              onClick={downloadGitLabApk}
                              disabled={gitlabDownloadBusy}
                              className="min-h-[34px] px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {gitlabDownloadBusy ? 'Downloading...' : 'Download hash3-media.apk'}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </form>
              )}
            </div>

            {/* Bitrise CI/CD APK Builder */}
            <div className="pt-5 border-t border-[#E4E6EB] space-y-4">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#683D87]" />
                    <h3 className="text-base font-bold text-[#050505]">
                      Bitrise Android APK Builder
                    </h3>
                  </div>
                  <p className="text-xs text-[#65676B] mt-1">
                    Connect your Bitrise account via <code className="font-mono">BITRISE_API_TOKEN</code> in Settings &gt; Secrets to sync <code className="font-mono">bitrise.yml</code>, trigger APK builds, and download <code className="font-mono">hash3-media.apk</code>.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {bitriseStatus?.connected && bitriseStatus.user && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#166534] bg-[#DCFCE7] px-2.5 py-1 rounded-full">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      @{bitriseStatus.user.username || 'Bitrise Connected'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => loadBitriseStatus()}
                    className="min-h-[38px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] text-xs font-semibold inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Refresh Bitrise
                  </button>
                </div>
              </div>

              {bitriseStatus && !bitriseStatus.configured && (
                <div className="p-3.5 rounded-xl bg-[#FAF5FF] border border-[#D8B4FE] text-xs text-[#581C87] space-y-1.5">
                  <p className="font-semibold">
                    Bitrise is ready — add <code className="font-mono">BITRISE_API_TOKEN</code> in AI Studio Settings &gt; Secrets:
                  </p>
                  <p>
                    1. Open{' '}
                    <a
                      href="https://app.bitrise.io/me/profile#/security"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline font-semibold"
                    >
                      Bitrise Account Settings → Security
                    </a>{' '}
                    and generate a Personal Access Token.
                  </p>
                  <p>
                    2. Add <code className="font-mono">BITRISE_API_TOKEN</code> in AI Studio <strong>Settings &gt; Secrets</strong>, then tap <strong>Refresh Bitrise</strong> above.
                  </p>
                </div>
              )}

              {bitriseError && (
                <div className="px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                  {bitriseError}
                </div>
              )}

              {bitriseStatus?.connected && (
                <form onSubmit={startBitriseBuild} className="space-y-3 bg-[#F8FAFC] p-4 rounded-xl border border-[#E4E6EB]">
                  {bitriseStatus.apps.length === 0 ? (
                    <div className="text-xs text-[#65676B] space-y-1.5">
                      <p className="font-semibold text-[#050505]">No apps found in your Bitrise account yet.</p>
                      <p>
                        Add your Hash3 Media repository on{' '}
                        <a
                          href="https://app.bitrise.io/apps/add"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline text-[#1877F2] font-semibold"
                        >
                          app.bitrise.io/apps/add
                        </a>
                        , then click <strong>Refresh Bitrise</strong> above.
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#050505] mb-1">
                            Bitrise App
                          </label>
                          <select
                            value={bitriseSelectedAppSlug}
                            onChange={(e) => setBitriseSelectedAppSlug(e.target.value)}
                            className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-sm"
                          >
                            {bitriseStatus.apps.map((appItem) => (
                              <option key={appItem.slug} value={appItem.slug}>
                                {appItem.title} ({appItem.provider || 'git'})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#050505] mb-1">
                            Git Branch
                          </label>
                          <input
                            type="text"
                            value={bitriseBranch}
                            onChange={(e) => setBitriseBranch(e.target.value)}
                            placeholder="main"
                            className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-sm font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#050505] mb-1">
                            Bitrise Workflow ID
                          </label>
                          <input
                            type="text"
                            value={bitriseWorkflow}
                            onChange={(e) => setBitriseWorkflow(e.target.value)}
                            placeholder="primary"
                            className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-sm font-mono"
                          />
                        </div>
                      </div>

                      <label className="flex items-start gap-2.5 text-xs text-[#050505] font-medium cursor-pointer leading-relaxed">
                        <input
                          type="checkbox"
                          checked={bitriseSyncYml}
                          onChange={(e) => setBitriseSyncYml(e.target.checked)}
                          className="mt-0.5 shrink-0 rounded border-[#CED0D4]"
                        />
                        <span>
                          Sync Hash3 Media <code className="font-mono">bitrise.yml</code> to Bitrise before building
                        </span>
                      </label>

                      {(() => {
                        const selectedBitriseApp = bitriseStatus.apps.find(
                          (a) => a.slug === bitriseSelectedAppSlug
                        );
                        if (!selectedBitriseApp?.repo_url) return null;
                        return (
                          <p className="text-[11px] text-[#65676B] break-all">
                            Linked Git repo:{' '}
                            <span className="font-mono text-[#050505]">{selectedBitriseApp.repo_url}</span>
                          </p>
                        );
                      })()}

                      <div className="flex flex-wrap items-center gap-2.5">
                        <button
                          type="submit"
                          disabled={bitriseBuilding}
                          className="min-h-[40px] px-4 rounded-lg bg-[#683D87] hover:bg-[#532E6D] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2"
                        >
                          <Smartphone className="w-4 h-4" />
                          {bitriseBuilding ? 'Starting Bitrise Build...' : 'Build APK on Bitrise'}
                        </button>
                      </div>
                    </>
                  )}

                  {bitriseBuildResult && (
                    <div className="mt-3 p-3.5 rounded-lg bg-white border border-[#E4E6EB] space-y-2.5 text-xs">
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div>
                          <p className="font-bold text-[#050505]">
                            {bitriseBuildResult.appTitle}
                            {bitriseBuildResult.buildNumber ? ` #${bitriseBuildResult.buildNumber}` : ''}
                          </p>
                          <p className="text-[#65676B] mt-0.5">
                            Build Status:{' '}
                            <span className="font-semibold uppercase text-[#050505]">
                              {bitriseBuildResult.statusText}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <button
                            type="button"
                            onClick={() =>
                              refreshBitriseBuild(
                                bitriseBuildResult.appSlug,
                                bitriseBuildResult.buildSlug
                              )
                            }
                            className="min-h-[34px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] font-semibold inline-flex items-center gap-1"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            Refresh
                          </button>
                          <a
                            href={bitriseBuildResult.buildUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="min-h-[34px] px-3 rounded-lg bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] font-semibold inline-flex items-center gap-1"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            View Build Log
                          </a>
                          {bitriseBuildResult.artifactSlug && (
                            <button
                              type="button"
                              onClick={downloadBitriseApk}
                              disabled={bitriseDownloadBusy}
                              className="min-h-[34px] px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5"
                            >
                              <Download className="w-3.5 h-3.5" />
                              {bitriseDownloadBusy
                                ? 'Downloading...'
                                : `Download ${bitriseBuildResult.artifactTitle || 'hash3-media.apk'}`}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </form>
              )}
            </div>
          </div>
        )}

        {section === 'users' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E4E6EB] text-[#65676B]">
                  <th className="py-2 pr-4 font-semibold">Name</th>
                  <th className="py-2 pr-4 font-semibold">Contact</th>
                  <th className="py-2 pr-4 font-semibold">Balance / Followers</th>
                  <th className="py-2 pr-4 font-semibold">VPN / Status</th>
                  <th className="py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E4E6EB]">
                {data.users.map((u) => {
                  const isVpnRestricted = Boolean(
                    u.restricted_until && new Date(u.restricted_until).getTime() > Date.now()
                  );
                  return (
                    <tr key={u.id}>
                      <td className="py-2.5 pr-4 font-medium text-[#050505]">
                        {u.full_name} (@{u.username})
                      </td>
                      <td className="py-2.5 pr-4 text-[#65676B]">{u.email || u.phone}</td>
                      <td className="py-2.5 pr-4 text-[#050505] font-mono tabular-nums">
                        ${u.monetization_balance_usd.toFixed(2)} · {u.followers_count}
                      </td>
                      <td className="py-2.5 pr-4 text-[#65676B] tabular-nums">
                        {u.is_blocked ? 'Blocked' : isVpnRestricted ? 'VPN 24h Lock' : 'Active'} ·{' '}
                        {u.vpn_minutes_used ?? 0}m VPN · {u.is_verified ? 'Verified' : u.verification_status}
                      </td>
                      <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setRewardTarget(u);
                            setRewardError('');
                          }}
                          className="px-2.5 py-1.5 rounded bg-[#DCFCE7] text-[#166534] font-semibold inline-flex items-center gap-1"
                        >
                          <Gift className="w-3 h-3" />
                          Reward
                        </button>
                        {(isVpnRestricted || (u.vpn_minutes_used ?? 0) > 0) && (
                          <button
                            type="button"
                            onClick={() => clearVpnRestriction(u)}
                            className="px-2.5 py-1.5 rounded bg-[#FEF3C7] text-[#92400E] font-semibold"
                          >
                            Lift VPN Lock
                          </button>
                        )}
                        {!u.is_verified && (
                          <button
                            type="button"
                            onClick={() => setVerification(u, true)}
                            className="px-2.5 py-1.5 rounded bg-[#E7F3FF] text-[#1877F2] font-semibold"
                          >
                            Approve ₦1,550
                          </button>
                        )}
                        {u.role !== 'admin' && (
                          <button
                            type="button"
                            onClick={() => toggleUserBlock(u)}
                            className="px-2.5 py-1.5 rounded bg-[#FEE2E2] text-[#B91C1C] font-semibold"
                          >
                            {u.is_blocked ? 'Unblock' : 'Block'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {section === 'ads' && (
          <div className="space-y-5">
            <div>
              <h3 className="text-base font-bold text-[#050505] flex items-center gap-2">
                <Tv className="w-4 h-4 text-[#1877F2]" />
                Ads Manager (For &ldquo;Earn by Ads&rdquo; Creators)
              </h3>
              <p className="text-xs text-[#65676B] mt-0.5">
                Assign sponsored ads directly onto creator video posts and Reels.
              </p>
            </div>

            <form onSubmit={createAd} className="grid grid-cols-1 md:grid-cols-2 gap-3 pb-4 border-b border-[#E4E6EB]">
              <select
                required
                value={adPostId}
                onChange={(e) => setAdPostId(e.target.value)}
                className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs md:col-span-2"
              >
                <option value="">Select target video/post...</option>
                {data.posts.map((p) => (
                  <option key={p.id} value={p.id}>
                    [{p.feed_type}] {p.author_name}: {p.caption.slice(0, 60) || p.id.slice(0, 8)}
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={adTitle}
                onChange={(e) => setAdTitle(e.target.value)}
                placeholder="Ad headline (e.g., Shop Smarter Today)"
                className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
              />
              <input
                type="text"
                required
                value={adSponsor}
                onChange={(e) => setAdSponsor(e.target.value)}
                placeholder="Sponsor / Brand name"
                className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
              />
              <input
                type="url"
                value={adClickUrl}
                onChange={(e) => setAdClickUrl(e.target.value)}
                placeholder="Destination URL (https://...)"
                className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
              />
              <input
                type="text"
                value={adCtaLabel}
                onChange={(e) => setAdCtaLabel(e.target.value)}
                placeholder="Button label (e.g., Message, Earn, Learn More)"
                className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
              />
              <input
                type="number"
                step="0.1"
                min="0.1"
                value={adCpm}
                onChange={(e) => setAdCpm(e.target.value)}
                placeholder="CPM ($ USD)"
                className="min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs font-mono"
              />
              <div className="md:col-span-2 flex flex-wrap items-center gap-1.5">
                {['Learn More', 'Message', 'Earn', 'Shop Now', 'Sign Up', 'Visit Site'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setAdCtaLabel(preset)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border ${
                      adCtaLabel === preset
                        ? 'bg-[#1877F2] text-white border-[#1877F2]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E4E6EB] hover:bg-[#F0F2F5]'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] text-white text-xs font-semibold md:w-fit"
              >
                Assign Sponsored Ad
              </button>
            </form>

            <div className="divide-y divide-[#E4E6EB]">
              {!data.ads || data.ads.length === 0 ? (
                <p className="text-xs text-[#65676B] py-4">No active ads assigned yet.</p>
              ) : (
                data.ads.map((ad) => (
                  <div key={ad.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#050505] truncate">
                        {ad.title} · {ad.sponsor_name}
                      </p>
                      <p className="text-[#65676B] font-mono tabular-nums truncate">
                        Button: <span className="font-semibold text-[#1877F2]">{ad.cta_label || 'Learn More'}</span> · CPM ${ad.cpm_usd.toFixed(2)} · Post {ad.post_id.slice(0, 8)}
                      </p>
                      {ad.click_url && (
                        <p className="text-[11px] text-[#64748B] truncate">{ad.click_url}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAd(ad.id)}
                      className="min-h-[34px] px-3 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] text-[#B91C1C] font-bold inline-flex items-center gap-1.5 shrink-0"
                      aria-label="Remove ad"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Remove Ad
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {section === 'pages' && (
          <div className="divide-y divide-[#E4E6EB]">
            {data.pages.length === 0 ? (
              <p className="text-sm text-[#65676B] py-4">No pages yet.</p>
            ) : (
              data.pages.map((p) => (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#050505]">{p.name}</p>
                    <p className="text-[#65676B]">{p.category} · Owner: {p.owner_name} · {p.is_blocked ? 'Blocked' : 'Active'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => togglePageBlock(p)}
                    className="px-3 py-1.5 rounded-lg bg-[#FEE2E2] text-[#B91C1C] font-semibold"
                  >
                    {p.is_blocked ? 'Unblock' : 'Block'}
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {section === 'groups' && (
          <div className="divide-y divide-[#E4E6EB]">
            {data.groups.length === 0 ? (
              <p className="text-sm text-[#65676B] py-4">No groups yet.</p>
            ) : (
              data.groups.map((g) => (
                <div key={g.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#050505]">{g.name}</p>
                    <p className="text-[#65676B]">{g.privacy} · {g.members_count} members · Owner: {g.owner_name} · {g.is_blocked ? 'Blocked' : 'Active'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleGroupBlock(g)}
                    className="px-3 py-1.5 rounded-lg bg-[#FEE2E2] text-[#B91C1C] font-semibold"
                  >
                    {g.is_blocked ? 'Unblock' : 'Block'}
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {section === 'channels' && (
          <div className="divide-y divide-[#E4E6EB]">
            {!data.channels || data.channels.length === 0 ? (
              <p className="text-sm text-[#65676B] py-4">No channels yet.</p>
            ) : (
              data.channels.map((c) => (
                <div key={c.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#050505]">{c.name}</p>
                    <p className="text-[#65676B] tabular-nums">
                      {c.followers_count.toLocaleString()} followers · ${c.monthly_revenue_usd.toFixed(2)}/mo · {c.admin_ids.length}/3 admins ·{' '}
                      {c.is_blocked ? 'Blocked' : 'Active'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleChannelBlock(c)}
                    className="px-3 py-1.5 rounded-lg bg-[#FEE2E2] text-[#B91C1C] font-semibold"
                  >
                    {c.is_blocked ? 'Unblock' : 'Block'}
                  </button>
                </div>
              ))
            )}
          </div>
        )}

        {section === 'reports' && (
          <div className="divide-y divide-[#E4E6EB]">
            {data.reports.length === 0 ? (
              <p className="text-sm text-[#65676B] py-4">No reports submitted yet.</p>
            ) : (
              data.reports.map((r) => (
                <div key={r.id} className="py-3 text-xs">
                  <p className="font-semibold text-[#050505]">{r.subject} · {r.target_type}</p>
                  <p className="text-[#65676B] mt-0.5">From {r.reporter_name} · {r.status}</p>
                  <p className="text-[#050505] mt-1">{r.details}</p>
                </div>
              ))
            )}
          </div>
        )}

        {section === 'withdrawals' && (
          <div className="divide-y divide-[#E4E6EB]">
            {data.withdrawals.length === 0 ? (
              <p className="text-sm text-[#65676B] py-4">No withdrawal requests yet.</p>
            ) : (
              data.withdrawals.map((w) => (
                <div key={w.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                  <div>
                    <p className="font-semibold text-[#050505] tabular-nums">
                      ${w.amount_usd.toFixed(2)} — {w.user_name} (@{w.user_username})
                    </p>
                    <p className="text-[#65676B]">
                      {w.method_type.replace('_', ' ')} · {w.destination} · {w.status}
                    </p>
                  </div>
                  {w.status === 'pending' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => processWithdrawal(w, 'approved')}
                        className="px-3 py-1.5 rounded-lg bg-[#DCFCE7] text-[#166534] font-semibold"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => processWithdrawal(w, 'rejected')}
                        className="px-3 py-1.5 rounded-lg bg-[#FEE2E2] text-[#B91C1C] font-semibold"
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {section === 'broadcast' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={postAnnouncement} className="space-y-3">
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#1877F2]" />
                <h3 className="text-sm font-bold text-[#050505]">Post Public Announcement</h3>
              </div>
              <input
                type="text"
                required
                value={annTitle}
                onChange={(e) => setAnnTitle(e.target.value)}
                placeholder="Announcement title"
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-sm"
              />
              <textarea
                rows={3}
                required
                value={annBody}
                onChange={(e) => setAnnBody(e.target.value)}
                placeholder="Message visible to everyone..."
                className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] text-sm resize-none"
              />
              <button type="submit" className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] text-white text-xs font-semibold">
                Publish Announcement
              </button>
            </form>

            <form onSubmit={sendNotification} className="space-y-3">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-[#1877F2]" />
                <h3 className="text-sm font-bold text-[#050505]">Send Notification</h3>
              </div>
              <select
                value={notifRecipient}
                onChange={(e) => setNotifRecipient(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-sm"
              >
                <option value="all">All Users (Broadcast)</option>
                {data.users.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name} (@{u.username})
                  </option>
                ))}
              </select>
              <input
                type="text"
                required
                value={notifTitle}
                onChange={(e) => setNotifTitle(e.target.value)}
                placeholder="Notification title"
                className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-sm"
              />
              <textarea
                rows={3}
                required
                value={notifBody}
                onChange={(e) => setNotifBody(e.target.value)}
                placeholder="Notification message..."
                className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] text-sm resize-none"
              />
              <button type="submit" className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] text-white text-xs font-semibold">
                Send Notification
              </button>
            </form>
          </div>
        )}

        {/* In-App AI Web Editor (Web-Only Dynamic Updates) */}
        {section === 'web_editor' && cfgDraft && (
          <div className="space-y-5">
            <div>
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#1877F2]" />
                <h3 className="text-base font-bold text-[#050505]">
                  In-App AI Web Editor (Web-Only Dynamic Updates)
                </h3>
              </div>
              <p className="text-xs text-[#65676B] mt-0.5 leading-relaxed">
                Describe any theme, color, banner, or landing copy tweak in plain English to update the live Hash3 Media Web App instantly without affecting the Android APK binary.
              </p>
            </div>

            {aiError && (
              <div className="px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                {aiError}
              </div>
            )}

            <form onSubmit={applyAiWebEdit} className="space-y-2.5 pb-4 border-b border-[#E4E6EB]">
              <textarea
                rows={2}
                value={aiPrompt}
                onChange={(e) => setAiPrompt(e.target.value)}
                placeholder="e.g., Turn on a welcome banner that says 'Welcome to Hash3 Media!' and change the primary color to #1D4ED8"
                className="w-full px-3 py-2.5 rounded-lg border border-[#CED0D4] text-sm resize-none focus:border-[#1877F2] focus:outline-none"
              />
              <button
                type="submit"
                disabled={aiBusy || !aiPrompt.trim()}
                className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {aiBusy ? 'Applying AI Edit...' : 'Apply with AI'}
              </button>
            </form>

            <form onSubmit={saveManualSiteConfig} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Primary Accent Color</label>
                  <input
                    type="text"
                    value={cfgDraft.primary_color}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, primary_color: e.target.value })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Canvas Background</label>
                  <input
                    type="text"
                    value={cfgDraft.canvas_color}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, canvas_color: e.target.value })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Landing Hero Title</label>
                  <input
                    type="text"
                    value={cfgDraft.hero_title}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, hero_title: e.target.value })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Top Banner Text</label>
                  <input
                    type="text"
                    value={cfgDraft.banner_text}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, banner_text: e.target.value })}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-4 text-xs text-[#050505]">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={cfgDraft.banner_enabled}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, banner_enabled: e.target.checked })}
                  />
                  Show top banner
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={cfgDraft.show_stories_bar}
                    onChange={(e) => setCfgDraft({ ...cfgDraft, show_stories_bar: e.target.checked })}
                  />
                  Show stories bar
                </label>
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] text-xs font-semibold"
              >
                Save Web Config Manually
              </button>
            </form>
          </div>
        )}

        {section === 'auto_accounts' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[#050505] flex items-center gap-2">
                  <Video className="w-4 h-4 text-[#1877F2]" />
                  Bulk Upload up to 300 Videos &amp; 10 Auto Accounts
                </h3>
                <p className="text-xs text-[#65676B] mt-0.5">
                  Upload up to 300 videos and distribute them evenly across the 10 Auto Accounts (e.g. 200 videos across 10 accounts = 20 videos each). All posts go live on Web &amp; Android APK for every registered user.
                </p>
              </div>
              <button
                type="button"
                onClick={loadAutoAccounts}
                disabled={autoAccountsLoading}
                className="min-h-[36px] px-3 rounded-lg border border-[#E4E6EB] hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${autoAccountsLoading ? 'animate-spin' : ''}`} />
                Refresh Accounts
              </button>
            </div>

            {autoAccountsError && (
              <div className="px-3.5 py-2.5 rounded-xl bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                {autoAccountsError}
              </div>
            )}

            <div className="px-3.5 py-2.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] flex flex-wrap items-center justify-between gap-2 text-xs text-[#0C4A6E]">
              <span>
                <strong>Data Saver Active:</strong> Max <strong>100 MB/day</strong> per device until Oxylabs or Bright Data is connected (
                {dataSaverInfo?.proxy_connected
                  ? 'Proxy connected'
                  : `${dataSaverInfo?.used_mb ?? 0} / ${dataSaverInfo?.daily_limit_mb ?? 100} MB used on this device today`}
                ).
              </span>
              <span className="font-semibold text-[#0369A1]">No video preloading · 1 MB chunks</span>
            </div>

            {/* Step 1: Select Videos (up to 300) */}
            <div className="p-4 rounded-xl border border-[#E4E6EB] bg-[#F8FAFC] space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-[#050505]">
                    1. Select Videos ({bulkVideos.length} / 300 queued)
                  </p>
                  <p className="text-xs text-[#65676B]">
                    Select multiple videos of any format (300 max per batch).
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <label className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Choose Videos (up to 300)
                    <input
                      type="file"
                      accept={VIDEO_ACCEPT_ATTR}
                      multiple
                      disabled={bulkUploading}
                      onChange={(e) => {
                        handleSelectBulkVideos(e.target.files);
                        e.target.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  {bulkVideos.length > 0 && !bulkUploading && (
                    <button
                      type="button"
                      onClick={() => setBulkVideos([])}
                      className="min-h-[38px] px-3 rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] text-xs font-semibold"
                    >
                      Clear Queue
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">
                    Destination Feed
                  </label>
                  <select
                    value={bulkFeed}
                    disabled={bulkUploading}
                    onChange={(e) => setBulkFeed(e.target.value as 'video' | 'reel' | 'home')}
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                  >
                    <option value="video">Video &amp; Home Feed (Recommended)</option>
                    <option value="reel">Hash3 Reels</option>
                    <option value="home">Home Feed</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">
                    Shared Caption Prefix (Optional)
                  </label>
                  <input
                    type="text"
                    disabled={bulkUploading}
                    value={bulkCaptionPrefix}
                    onChange={(e) => setBulkCaptionPrefix(e.target.value)}
                    placeholder="e.g., Trending Now on Hash3 Media"
                    className="w-full min-h-[40px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                  />
                </div>
              </div>

              {bulkVideos.length > 0 && (
                <div className="max-h-48 overflow-y-auto rounded-lg border border-[#E4E6EB] bg-white divide-y divide-[#F0F2F5]">
                  {bulkVideos.slice(0, 60).map((vid, idx) => {
                    const activeList = autoAccounts.filter((a) => selectedAutoIds.includes(a.id));
                    const assignee =
                      activeList.length > 0 ? activeList[idx % activeList.length] : null;
                    return (
                      <div key={vid.id} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-[#050505] truncate">
                            #{idx + 1} · {vid.name}
                          </p>
                          <p className="text-[11px] text-[#65676B] truncate">
                            {vid.sizeMb} MB {assignee ? `→ @${assignee.username}` : ''}
                          </p>
                        </div>
                        {!bulkUploading && (
                          <button
                            type="button"
                            onClick={() =>
                              setBulkVideos((prev) => prev.filter((item) => item.id !== vid.id))
                            }
                            aria-label={`Remove ${vid.name}`}
                            className="p-1.5 rounded-lg hover:bg-[#FEE2E2] text-[#65676B] hover:text-[#DC2626]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                  {bulkVideos.length > 60 && (
                    <div className="px-3 py-2 text-[11px] text-[#65676B] text-center bg-[#F8FAFC]">
                      + {bulkVideos.length - 60} more videos queued (all {bulkVideos.length} will publish)
                    </div>
                  )}
                </div>
              )}

              {/* Step 2: Choose Auto Accounts & Live Even Split Preview */}
              <div className="pt-2 border-t border-[#E4E6EB] space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs font-bold text-[#050505]">
                    2. Select Auto Accounts ({selectedAutoIds.length} / {autoAccounts.length} selected)
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={bulkUploading}
                      onClick={() => setSelectedAutoIds(autoAccounts.map((a) => a.id))}
                      className="text-xs font-semibold text-[#1877F2] hover:underline"
                    >
                      Select All 10
                    </button>
                    <span className="text-[#CBD5E1]">·</span>
                    <button
                      type="button"
                      disabled={bulkUploading}
                      onClick={() => setSelectedAutoIds([])}
                      className="text-xs font-semibold text-[#65676B] hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {autoAccounts.map((acc) => {
                    const checked = selectedAutoIds.includes(acc.id);
                    const selectedIdx = autoAccounts
                      .filter((a) => selectedAutoIds.includes(a.id))
                      .findIndex((a) => a.id === acc.id);
                    const countForAcc =
                      checked && selectedIdx >= 0 && selectedAutoIds.length > 0
                        ? Math.floor(bulkVideos.length / selectedAutoIds.length) +
                          (selectedIdx < bulkVideos.length % selectedAutoIds.length ? 1 : 0)
                        : 0;

                    return (
                      <label
                        key={acc.id}
                        className={`p-2 rounded-lg border text-xs cursor-pointer transition-colors flex items-start gap-2 ${
                          checked
                            ? 'border-[#1877F2] bg-[#E7F3FF]/60'
                            : 'border-[#E4E6EB] bg-white hover:bg-[#F1F5F9]'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={bulkUploading}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedAutoIds((prev) =>
                                prev.includes(acc.id) ? prev : [...prev, acc.id]
                              );
                            } else {
                              setSelectedAutoIds((prev) => prev.filter((id) => id !== acc.id));
                            }
                          }}
                          className="mt-0.5 accent-[#1877F2]"
                        />
                        <div className="min-w-0">
                          <p className="font-bold text-[#050505] truncate">{acc.full_name}</p>
                          <p className="text-[11px] text-[#65676B] truncate">@{acc.username}</p>
                          {bulkVideos.length > 0 && checked && (
                            <p className="text-[10.5px] font-semibold text-[#1877F2] mt-0.5 tabular-nums">
                              +{countForAcc} videos
                            </p>
                          )}
                        </div>
                      </label>
                    );
                  })}
                </div>

                {bulkProgress && (
                  <div className="p-3 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#1E3A8A]">
                      <span className="flex items-center gap-1.5">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        {bulkProgress.stage}
                      </span>
                      <span className="font-mono tabular-nums">
                        {bulkProgress.done}/{bulkProgress.total}
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-white overflow-hidden">
                      <div
                        className="h-full bg-[#1877F2] transition-all"
                        style={{
                          width: `${Math.round(
                            (bulkProgress.done / Math.max(1, bulkProgress.total)) * 100
                          )}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={bulkUploading || bulkVideos.length === 0 || selectedAutoIds.length === 0}
                  onClick={handleBulkPublish}
                  className="w-full sm:w-auto min-h-[42px] px-5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2"
                >
                  <Upload className="w-4 h-4" />
                  {bulkUploading
                    ? 'Uploading & Publishing...'
                    : `Upload & Publish ${bulkVideos.length} Videos Across ${selectedAutoIds.length} Accounts`}
                </button>
              </div>
            </div>

            {/* Step 3: Manage Each of the 10 Auto Accounts (Quick Post + Log In 1-by-1) */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-bold text-[#050505] flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#1877F2]" />
                  10 Auto Accounts — Post Directly or Log In 1-by-1
                </h4>
              </div>

              <div className="divide-y divide-[#E4E6EB] rounded-xl border border-[#E4E6EB] overflow-hidden bg-white">
                {autoAccounts.map((acc) => {
                  const composerOpen = quickPostAccountId === acc.id;
                  return (
                    <div key={acc.id} className="p-3.5 space-y-3">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <Avatar name={acc.full_name} src={resolveMediaUrl(acc.avatar_url)} size="md" />
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-[#050505] truncate">
                              {acc.full_name}
                            </p>
                            <p className="text-xs text-[#65676B] truncate tabular-nums">
                              @{acc.username} · {acc.followers_count} followers · {acc.posts_count} posts ·{' '}
                              {acc.statuses_count || 0} status · {acc.channels_count || 0} ch · {acc.groups_count || 0} grp
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              if (composerOpen && autoMode === 'post') {
                                setQuickPostAccountId(null);
                              } else {
                                setQuickPostAccountId(acc.id);
                                setAutoMode('post');
                              }
                              setAutoAccountsError('');
                            }}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                              composerOpen && autoMode === 'post'
                                ? 'bg-[#1877F2] text-white'
                                : 'bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2]'
                            }`}
                          >
                            <Video className="w-3.5 h-3.5" />
                            Post
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (composerOpen && autoMode === 'status') {
                                setQuickPostAccountId(null);
                              } else {
                                setQuickPostAccountId(acc.id);
                                setAutoMode('status');
                              }
                              setAutoAccountsError('');
                            }}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                              composerOpen && autoMode === 'status'
                                ? 'bg-[#0EA5E9] text-white'
                                : 'bg-[#F0F9FF] hover:bg-[#E0F2FE] text-[#0284C7]'
                            }`}
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            Status
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (composerOpen && autoMode === 'channel') {
                                setQuickPostAccountId(null);
                              } else {
                                setQuickPostAccountId(acc.id);
                                setAutoMode('channel');
                              }
                              setAutoAccountsError('');
                            }}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                              composerOpen && autoMode === 'channel'
                                ? 'bg-[#7C3AED] text-white'
                                : 'bg-[#F5F3FF] hover:bg-[#EDE9FE] text-[#6D28D9]'
                            }`}
                          >
                            <Tv className="w-3.5 h-3.5" />
                            Channel
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              if (composerOpen && autoMode === 'group') {
                                setQuickPostAccountId(null);
                              } else {
                                setQuickPostAccountId(acc.id);
                                setAutoMode('group');
                              }
                              setAutoAccountsError('');
                            }}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                              composerOpen && autoMode === 'group'
                                ? 'bg-[#059669] text-white'
                                : 'bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#047857]'
                            }`}
                          >
                            <Users className="w-3.5 h-3.5" />
                            Group
                          </button>

                          <button
                            type="button"
                            onClick={() => openAutoProfileEditor(acc)}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                              composerOpen && autoMode === 'profile'
                                ? 'bg-[#D97706] text-white'
                                : 'bg-[#FFFBEB] hover:bg-[#FEF3C7] text-[#B45309]'
                            }`}
                          >
                            <ImageIcon className="w-3.5 h-3.5" />
                            Profile &amp; Cover
                          </button>

                          <button
                            type="button"
                            onClick={() => openAutoChat(acc)}
                            className={`min-h-[34px] px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 ${
                              composerOpen && autoMode === 'chat'
                                ? 'bg-[#E11D48] text-white'
                                : 'bg-[#FFF1F2] hover:bg-[#FFE4E6] text-[#BE123C]'
                            }`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            Chat
                          </button>

                          <button
                            type="button"
                            disabled={switchingAccountId === acc.id}
                            onClick={() => handleLoginAsAutoAccount(acc)}
                            className="min-h-[34px] px-2.5 rounded-lg bg-[#050505] hover:bg-[#1E293B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1"
                          >
                            <LogIn className="w-3.5 h-3.5" />
                            {switchingAccountId === acc.id ? 'Switching...' : 'Log In'}
                          </button>
                        </div>
                      </div>

                      {composerOpen && autoMode === 'post' && (
                        <form
                          onSubmit={(e) => handleQuickPostSubmit(e, acc)}
                          className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] space-y-3"
                        >
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <select
                              value={quickPostFeed}
                              onChange={(e) =>
                                setQuickPostFeed(e.target.value as 'home' | 'video' | 'reel')
                              }
                              className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                            >
                              <option value="home">Home Feed</option>
                              <option value="video">Video Feed</option>
                              <option value="reel">Reels</option>
                            </select>
                            <select
                              value={quickPostMediaType}
                              onChange={(e) =>
                                setQuickPostMediaType(
                                  e.target.value as 'text' | 'photo' | 'video' | 'reel'
                                )
                              }
                              className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                            >
                              <option value="video">Video Post</option>
                              <option value="reel">Reel Post</option>
                              <option value="photo">Photo Post</option>
                              <option value="text">Text Post</option>
                            </select>
                          </div>

                          <textarea
                            rows={2}
                            value={quickPostCaption}
                            onChange={(e) => setQuickPostCaption(e.target.value)}
                            placeholder={`Write a post as @${acc.username}...`}
                            className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] bg-white text-xs resize-none focus:border-[#1877F2] focus:outline-none"
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="min-h-[36px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                              <Upload className="w-3.5 h-3.5 text-[#1877F2]" />
                              {quickPostFile ? quickPostFile.name : 'Attach Photo or Video'}
                              <input
                                type="file"
                                accept="image/*,video/*"
                                onChange={(e) => {
                                  const f = e.target.files?.[0] || null;
                                  setQuickPostFile(f);
                                  if (f) {
                                    const isVid =
                                      f.type.startsWith('video/') ||
                                      /\.(mp4|mov|webm|m4v|3gp|mkv)$/i.test(f.name);
                                    setQuickPostMediaType(isVid ? 'video' : 'photo');
                                  }
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>

                            <button
                              type="submit"
                              disabled={quickPostBusy}
                              className="min-h-[36px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-bold"
                            >
                              {quickPostBusy ? 'Publishing...' : `Publish as ${acc.first_name}`}
                            </button>
                          </div>
                        </form>
                      )}

                      {composerOpen && autoMode === 'status' && (
                        <form
                          onSubmit={(e) => handleAutoStatusSubmit(e, acc)}
                          className="p-3.5 rounded-xl bg-[#F0F9FF] border border-[#BAE6FD] space-y-3"
                        >
                          <p className="text-xs font-bold text-[#0C4A6E]">
                            Post 24-Hour Status as @{acc.username}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              value={autoStatusCaption}
                              onChange={(e) => setAutoStatusCaption(e.target.value)}
                              placeholder="Optional status caption..."
                              className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                            />
                            <select
                              value={autoStatusVisibility}
                              onChange={(e) =>
                                setAutoStatusVisibility(e.target.value as 'public' | 'followers')
                              }
                              className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                            >
                              <option value="public">Public (Everyone)</option>
                              <option value="followers">Followers Only</option>
                            </select>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="min-h-[36px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                              <Upload className="w-3.5 h-3.5 text-[#0284C7]" />
                              {autoStatusFile ? autoStatusFile.name : 'Choose Photo or Video'}
                              <input
                                type="file"
                                accept="image/*,video/*"
                                onChange={(e) => {
                                  setAutoStatusFile(e.target.files?.[0] || null);
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>
                            <button
                              type="submit"
                              disabled={quickPostBusy || !autoStatusFile}
                              className="min-h-[36px] px-4 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] disabled:opacity-50 text-white text-xs font-bold"
                            >
                              {quickPostBusy ? 'Posting...' : `Post Status as ${acc.first_name}`}
                            </button>
                          </div>
                        </form>
                      )}

                      {composerOpen && autoMode === 'channel' && (
                        <form
                          onSubmit={(e) => handleAutoChannelSubmit(e, acc)}
                          className="p-3.5 rounded-xl bg-[#F5F3FF] border border-[#DDD6FE] space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#5B21B6]">
                              Channel Control for @{acc.username}
                            </p>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setAutoChannelAction('create')}
                                className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                                  autoChannelAction === 'create'
                                    ? 'bg-[#7C3AED] text-white'
                                    : 'bg-white text-[#5B21B6] border border-[#DDD6FE]'
                                }`}
                              >
                                Create Channel
                              </button>
                              <button
                                type="button"
                                onClick={() => setAutoChannelAction('post')}
                                className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                                  autoChannelAction === 'post'
                                    ? 'bg-[#7C3AED] text-white'
                                    : 'bg-white text-[#5B21B6] border border-[#DDD6FE]'
                                }`}
                              >
                                Post in Channel
                              </button>
                            </div>
                          </div>

                          {autoChannelAction === 'create' ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              <input
                                type="text"
                                value={autoChannelName}
                                onChange={(e) => setAutoChannelName(e.target.value)}
                                placeholder="New channel name..."
                                className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                              />
                              <input
                                type="text"
                                value={autoChannelBio}
                                onChange={(e) => setAutoChannelBio(e.target.value)}
                                placeholder="Channel description / bio..."
                                className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                              />
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              <select
                                value={autoChannelId}
                                onChange={(e) => setAutoChannelId(e.target.value)}
                                className="w-full min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                              >
                                {autoChannels.length === 0 && (
                                  <option value="">No channels yet — create one first</option>
                                )}
                                {autoChannels.map((ch) => (
                                  <option key={ch.id} value={ch.id}>
                                    {ch.name} ({ch.followers_count || 0} followers · {ch.posts_count} posts)
                                  </option>
                                ))}
                              </select>
                              <textarea
                                rows={2}
                                value={autoChannelBody}
                                onChange={(e) => setAutoChannelBody(e.target.value)}
                                placeholder={`Write a channel post as @${acc.username}...`}
                                className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] bg-white text-xs resize-none"
                              />
                              <label className="min-h-[34px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                                <Upload className="w-3.5 h-3.5 text-[#7C3AED]" />
                                {autoChannelFile ? autoChannelFile.name : 'Attach Photo or Video'}
                                <input
                                  type="file"
                                  accept="image/*,video/*"
                                  onChange={(e) => {
                                    setAutoChannelFile(e.target.files?.[0] || null);
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                            </div>
                          )}

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={quickPostBusy}
                              className="min-h-[36px] px-4 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-60 text-white text-xs font-bold"
                            >
                              {quickPostBusy
                                ? 'Saving...'
                                : autoChannelAction === 'create'
                                ? `Create Channel as ${acc.first_name}`
                                : `Post to Channel as ${acc.first_name}`}
                            </button>
                          </div>
                        </form>
                      )}

                      {composerOpen && autoMode === 'group' && (
                        <form
                          onSubmit={(e) => handleAutoGroupSubmit(e, acc)}
                          className="p-3.5 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] space-y-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#065F46]">
                              Group Control for @{acc.username}
                            </p>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => setAutoGroupAction('create')}
                                className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                                  autoGroupAction === 'create'
                                    ? 'bg-[#059669] text-white'
                                    : 'bg-white text-[#065F46] border border-[#A7F3D0]'
                                }`}
                              >
                                Create Group
                              </button>
                              <button
                                type="button"
                                onClick={() => setAutoGroupAction('post')}
                                className={`px-2.5 py-1 rounded text-[11px] font-bold ${
                                  autoGroupAction === 'post'
                                    ? 'bg-[#059669] text-white'
                                    : 'bg-white text-[#065F46] border border-[#A7F3D0]'
                                }`}
                              >
                                Post in Group
                              </button>
                            </div>
                          </div>

                          {autoGroupAction === 'create' ? (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                type="text"
                                value={autoGroupName}
                                onChange={(e) => setAutoGroupName(e.target.value)}
                                placeholder="New group name..."
                                className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                              />
                              <input
                                type="text"
                                value={autoGroupDesc}
                                onChange={(e) => setAutoGroupDesc(e.target.value)}
                                placeholder="Group description..."
                                className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                              />
                              <select
                                value={autoGroupPrivacy}
                                onChange={(e) =>
                                  setAutoGroupPrivacy(e.target.value as 'public' | 'private')
                                }
                                className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                              >
                                <option value="public">Public Group</option>
                                <option value="private">Private Group</option>
                              </select>
                            </div>
                          ) : (
                            <div className="space-y-2.5">
                              <select
                                value={autoGroupId}
                                onChange={(e) => setAutoGroupId(e.target.value)}
                                className="w-full min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                              >
                                {autoGroups.length === 0 && (
                                  <option value="">No groups yet — create one first</option>
                                )}
                                {autoGroups.map((g) => (
                                  <option key={g.id} value={g.id}>
                                    {g.name} ({g.privacy} · {g.members_count || 0} members · {g.posts_count} posts)
                                  </option>
                                ))}
                              </select>
                              <textarea
                                rows={2}
                                value={autoGroupBody}
                                onChange={(e) => setAutoGroupBody(e.target.value)}
                                placeholder={`Write a group post as @${acc.username}...`}
                                className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] bg-white text-xs resize-none"
                              />
                              <label className="min-h-[34px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                                <Upload className="w-3.5 h-3.5 text-[#059669]" />
                                {autoGroupFile ? autoGroupFile.name : 'Attach Photo or Video'}
                                <input
                                  type="file"
                                  accept="image/*,video/*"
                                  onChange={(e) => {
                                    setAutoGroupFile(e.target.files?.[0] || null);
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                            </div>
                          )}

                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={quickPostBusy}
                              className="min-h-[36px] px-4 rounded-lg bg-[#059669] hover:bg-[#047857] disabled:opacity-60 text-white text-xs font-bold"
                            >
                              {quickPostBusy
                                ? 'Saving...'
                                : autoGroupAction === 'create'
                                ? `Create Group as ${acc.first_name}`
                                : `Post to Group as ${acc.first_name}`}
                            </button>
                          </div>
                        </form>
                      )}
                      {composerOpen && autoMode === 'profile' && (
                        <form
                          onSubmit={(e) => handleAutoProfileSubmit(e, acc)}
                          className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] space-y-3"
                        >
                          <p className="text-xs font-bold text-[#92400E]">
                            Profile &amp; Cover Picture for @{acc.username}
                          </p>

                          {/* Live Cover + Avatar Preview */}
                          <div className="relative rounded-xl overflow-hidden border border-[#FDE68A] bg-white">
                            <div className="h-28 w-full bg-[#E4E6EB] overflow-hidden">
                              {autoProfileCoverPreview || acc.cover_url ? (
                                <img
                                  src={autoProfileCoverPreview || resolveMediaUrl(acc.cover_url || '')}
                                  alt={`${acc.full_name} cover`}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[11px] font-medium text-[#65676B]">
                                  No cover picture yet
                                </div>
                              )}
                            </div>
                            <div className="px-3 pb-3 pt-1 flex items-end gap-3">
                              <div className="-mt-8 w-16 h-16 rounded-full border-4 border-white bg-[#E4E6EB] overflow-hidden shrink-0 shadow-sm">
                                {autoProfileAvatarPreview || acc.avatar_url ? (
                                  <img
                                    src={autoProfileAvatarPreview || resolveMediaUrl(acc.avatar_url)}
                                    alt={acc.full_name}
                                    className="w-full h-full object-cover"
                                  />
                                ) : (
                                  <Avatar name={acc.full_name} size="lg" />
                                )}
                              </div>
                              <div className="min-w-0 pt-1">
                                <p className="text-xs font-bold text-[#050505] truncate">
                                  {`${autoProfileFirstName} ${autoProfileLastName}`.trim() || acc.full_name}
                                </p>
                                <p className="text-[11px] text-[#65676B] truncate">
                                  {autoProfileBio || 'No bio set'}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <label className="min-h-[36px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                              <ImageIcon className="w-3.5 h-3.5 text-[#B45309]" />
                              {autoProfileAvatarFile ? autoProfileAvatarFile.name : 'Upload Profile Picture'}
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const f = e.target.files?.[0] || null;
                                  setAutoProfileAvatarFile(f);
                                  if (autoProfileAvatarPreview) URL.revokeObjectURL(autoProfileAvatarPreview);
                                  setAutoProfileAvatarPreview(f ? URL.createObjectURL(f) : null);
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>
                            <label className="min-h-[36px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                              <Upload className="w-3.5 h-3.5 text-[#B45309]" />
                              {autoProfileCoverFile ? autoProfileCoverFile.name : 'Upload Cover Picture'}
                              <input
                                type="file"
                                accept="image/*"
                                onChange={(e) => {
                                  const f = e.target.files?.[0] || null;
                                  setAutoProfileCoverFile(f);
                                  if (autoProfileCoverPreview) URL.revokeObjectURL(autoProfileCoverPreview);
                                  setAutoProfileCoverPreview(f ? URL.createObjectURL(f) : null);
                                  e.target.value = '';
                                }}
                                className="hidden"
                              />
                            </label>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              value={autoProfileFirstName}
                              onChange={(e) => setAutoProfileFirstName(e.target.value)}
                              placeholder="First name"
                              className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                            />
                            <input
                              type="text"
                              value={autoProfileLastName}
                              onChange={(e) => setAutoProfileLastName(e.target.value)}
                              placeholder="Last name"
                              className="min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                            />
                          </div>
                          <textarea
                            rows={2}
                            value={autoProfileBio}
                            onChange={(e) => setAutoProfileBio(e.target.value)}
                            placeholder="Bio / profile description..."
                            className="w-full px-3 py-2 rounded-lg border border-[#CED0D4] bg-white text-xs resize-none"
                          />
                          <div className="flex justify-end">
                            <button
                              type="submit"
                              disabled={quickPostBusy}
                              className="min-h-[36px] px-4 rounded-lg bg-[#D97706] hover:bg-[#B45309] disabled:opacity-60 text-white text-xs font-bold"
                            >
                              {quickPostBusy ? 'Saving...' : `Save Profile for ${acc.first_name}`}
                            </button>
                          </div>
                        </form>
                      )}

                      {composerOpen && autoMode === 'chat' && (
                        <div className="p-3.5 rounded-xl bg-[#FFF1F2] border border-[#FECDD3] space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs font-bold text-[#9F1239]">
                              Chat with Friends as @{acc.username}
                            </p>
                            <button
                              type="button"
                              onClick={() => loadAutoChatThread(acc.id, autoSelectedPeerId)}
                              disabled={autoChatLoading || !autoSelectedPeerId}
                              className="min-h-[30px] px-2.5 rounded-lg bg-white border border-[#FECDD3] text-[11px] font-bold text-[#9F1239] inline-flex items-center gap-1 disabled:opacity-50"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Refresh
                            </button>
                          </div>

                          <div className="space-y-1">
                            <label className="block text-[11px] font-semibold text-[#9F1239]">
                              Select friend or user
                            </label>
                            <select
                              value={autoSelectedPeerId}
                              onChange={(e) => {
                                const peerId = e.target.value;
                                setAutoSelectedPeerId(peerId);
                                loadAutoChatThread(acc.id, peerId);
                              }}
                              className="w-full min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs font-semibold"
                            >
                              {autoPeers.length === 0 && <option value="">No users available</option>}
                              {autoPeers.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.full_name} (@{p.username}) —{' '}
                                  {p.friendship_status === 'accepted'
                                    ? 'Friend'
                                    : p.friendship_status === 'pending'
                                    ? 'Pending Request'
                                    : 'New (sends pending request)'}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="max-h-56 overflow-y-auto rounded-lg border border-[#FECDD3] bg-white p-2.5 space-y-2">
                            {autoChatLoading ? (
                              <div className="flex items-center justify-center py-6 text-xs text-[#65676B] gap-1.5">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Loading conversation...
                              </div>
                            ) : autoMessages.length === 0 ? (
                              <p className="text-center py-5 text-xs text-[#65676B]">
                                No messages yet. Sending a message creates a pending request if needed so they can accept to reply.
                              </p>
                            ) : (
                              autoMessages.map((msg) => {
                                const isMine = msg.sender_id === acc.id;
                                return (
                                  <div
                                    key={msg.id}
                                    className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}
                                  >
                                    <div
                                      className={`max-w-[82%] rounded-xl px-3 py-1.5 text-xs ${
                                        isMine
                                          ? 'bg-[#E11D48] text-white'
                                          : 'bg-[#F0F2F5] text-[#050505]'
                                      }`}
                                    >
                                      {msg.media_url && msg.media_type === 'image' && (
                                        <img
                                          src={resolveMediaUrl(msg.media_url)}
                                          alt={msg.media_name || 'Attachment'}
                                          className="max-h-36 rounded-lg mb-1 object-cover"
                                        />
                                      )}
                                      {msg.media_url && msg.media_type === 'video' && (
                                        <video
                                          src={resolveMediaUrl(msg.media_url)}
                                          controls
                                          preload="none"
                                          className="max-h-36 rounded-lg mb-1"
                                        />
                                      )}
                                      {msg.media_url && msg.media_type === 'audio' && (
                                        <audio
                                          src={resolveMediaUrl(msg.media_url)}
                                          controls
                                          preload="none"
                                          className="max-w-full mb-1"
                                        />
                                      )}
                                      {msg.body && <p className="whitespace-pre-wrap break-words">{msg.body}</p>}
                                      <p
                                        className={`text-[10px] mt-0.5 ${
                                          isMine ? 'text-white/75' : 'text-[#65676B]'
                                        }`}
                                      >
                                        {new Date(msg.created_at).toLocaleTimeString([], {
                                          hour: '2-digit',
                                          minute: '2-digit',
                                        })}
                                      </p>
                                    </div>
                                  </div>
                                );
                              })
                            )}
                          </div>

                          <form onSubmit={(e) => handleAutoChatSend(e, acc)} className="space-y-2">
                            <input
                              type="text"
                              value={autoChatDraft}
                              onChange={(e) => setAutoChatDraft(e.target.value)}
                              placeholder={`Write a message as @${acc.username}...`}
                              className="w-full min-h-[38px] px-3 rounded-lg border border-[#CED0D4] bg-white text-xs"
                            />
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="min-h-[34px] px-3 rounded-lg border border-[#CED0D4] bg-white hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-1.5 cursor-pointer">
                                <Upload className="w-3.5 h-3.5 text-[#BE123C]" />
                                {autoChatFile ? autoChatFile.name : 'Attach Photo / Video / Audio'}
                                <input
                                  type="file"
                                  accept="image/*,video/*,audio/*"
                                  onChange={(e) => {
                                    setAutoChatFile(e.target.files?.[0] || null);
                                    e.target.value = '';
                                  }}
                                  className="hidden"
                                />
                              </label>
                              <button
                                type="submit"
                                disabled={autoChatSending || !autoSelectedPeerId}
                                className="min-h-[34px] px-4 rounded-lg bg-[#E11D48] hover:bg-[#BE123C] disabled:opacity-50 text-white text-xs font-bold"
                              >
                                {autoChatSending ? 'Sending...' : `Send as ${acc.first_name}`}
                              </button>
                            </div>
                          </form>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {section === 'apk_code' && (
          <div className="space-y-4">
            <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E4E6EB] space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-[#050505] inline-flex items-center gap-2">
                    <Code2 className="w-5 h-5 text-[#1877F2]" />
                    Full-Stack App &amp; APK Source Code
                  </h3>
                  <p className="text-xs text-[#65676B]">
                    Browse, copy, or download the complete Hash3 Media codebase to build your Android APK connected to the same shared database (secrets, .env, and .data/ are automatically excluded).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={loadSourceIndex}
                  disabled={sourceLoading}
                  className="min-h-[36px] px-3 rounded-lg bg-white border border-[#CED0D4] hover:bg-[#F0F2F5] text-xs font-bold text-[#050505] inline-flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${sourceLoading ? 'animate-spin' : ''}`} />
                  Refresh Files
                </button>
              </div>

              {sourceMeta && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="px-2.5 py-1 rounded-md bg-white border border-[#E4E6EB] font-semibold text-[#050505] tabular-nums">
                    {sourceMeta.total_files} files
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-white border border-[#E4E6EB] font-semibold text-[#050505] tabular-nums">
                    {(sourceMeta.total_bytes / 1024).toFixed(1)} KB total
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-[#ECFDF5] border border-[#A7F3D0] font-semibold text-[#047857]">
                    No secrets included
                  </span>
                  <span className="px-2.5 py-1 rounded-md bg-[#E7F3FF] border border-[#BFDBFE] font-semibold text-[#1877F2]">
                    Auto-synced with every published edit
                    {sourceMeta.updated_at
                      ? ` · ${new Date(sourceMeta.updated_at).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}`
                      : ''}
                  </span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadSourceBundle('unpack')}
                  disabled={bundleBusy !== null || sourceLoading}
                  className="min-h-[38px] px-4 rounded-lg bg-[#16A34A] hover:bg-[#15803D] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  {bundleBusy === 'unpack' ? 'Preparing...' : 'Download Unpack Script (.mjs)'}
                </button>
                <button
                  type="button"
                  onClick={handleCopyAllSource}
                  disabled={bundleBusy !== null || sourceLoading}
                  className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" />
                  {bundleBusy === 'copy' ? 'Copying...' : 'Copy All Code'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadSourceBundle('txt')}
                  disabled={bundleBusy !== null || sourceLoading}
                  className="min-h-[38px] px-3.5 rounded-lg bg-[#050505] hover:bg-[#1E293B] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  {bundleBusy === 'txt' ? 'Preparing...' : 'Download .TXT'}
                </button>
                <button
                  type="button"
                  onClick={() => downloadSourceBundle('json')}
                  disabled={bundleBusy !== null || sourceLoading}
                  className="min-h-[38px] px-3.5 rounded-lg bg-white border border-[#CED0D4] hover:bg-[#F0F2F5] disabled:opacity-60 text-[#050505] text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  {bundleBusy === 'json' ? 'Preparing...' : 'Download .JSON'}
                </button>
                {sourceMeta?.build_guide && (
                  <button
                    type="button"
                    onClick={() => copyTextToClipboard(sourceMeta.build_guide, 'APK build guide')}
                    className="min-h-[38px] px-3.5 rounded-lg bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copy Build Guide
                  </button>
                )}
              </div>

              {sourceError && (
                <div className="px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                  {sourceError}
                </div>
              )}
            </div>

            {sourceMeta?.build_guide && (
              <div className="rounded-xl border border-[#E4E6EB] bg-[#0F172A] text-[#E2E8F0] p-3.5">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-xs font-bold text-white">APK Build Steps</p>
                  <button
                    type="button"
                    onClick={() => copyTextToClipboard(sourceMeta.build_guide, 'APK build guide')}
                    className="px-2.5 py-1 rounded bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" />
                    Copy
                  </button>
                </div>
                <pre className="text-[11px] font-mono whitespace-pre-wrap leading-relaxed overflow-x-auto">
                  {sourceMeta.build_guide}
                </pre>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
              {/* File List */}
              <div className="lg:col-span-4 rounded-xl border border-[#E4E6EB] bg-white overflow-hidden flex flex-col">
                <div className="p-2.5 border-b border-[#E4E6EB] bg-[#F8FAFC]">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-[#65676B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sourceSearch}
                      onChange={(e) => setSourceSearch(e.target.value)}
                      placeholder="Filter files..."
                      className="w-full min-h-[34px] pl-8 pr-3 rounded-lg border border-[#CED0D4] bg-white text-xs focus:border-[#1877F2] focus:outline-none"
                    />
                  </div>
                </div>
                <div className="max-h-[420px] overflow-y-auto divide-y divide-[#F0F2F5]">
                  {sourceLoading && !sourceMeta ? (
                    <div className="p-6 text-center text-xs text-[#65676B] flex items-center justify-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Scanning project files...
                    </div>
                  ) : (
                    (sourceMeta?.files || [])
                      .filter((f) =>
                        sourceSearch.trim()
                          ? f.path.toLowerCase().includes(sourceSearch.trim().toLowerCase())
                          : true
                      )
                      .map((f) => (
                        <button
                          key={f.path}
                          type="button"
                          onClick={() => openSourceFile(f.path)}
                          className={`w-full text-left px-3 py-2 text-xs hover:bg-[#F0F2F5] flex items-center justify-between gap-2 ${
                            selectedSourcePath === f.path
                              ? 'bg-[#E7F3FF] text-[#1877F2] font-bold'
                              : 'text-[#050505]'
                          }`}
                        >
                          <span className="truncate font-mono text-[11px]">{f.path}</span>
                          <span className="text-[10px] text-[#65676B] shrink-0 tabular-nums">
                            {f.lines}L
                          </span>
                        </button>
                      ))
                  )}
                </div>
              </div>

              {/* File Preview */}
              <div className="lg:col-span-8 rounded-xl border border-[#E4E6EB] bg-[#0F172A] text-[#E2E8F0] overflow-hidden flex flex-col">
                <div className="px-3.5 py-2.5 border-b border-white/10 flex flex-wrap items-center justify-between gap-2 bg-[#1E293B]">
                  <span className="font-mono text-xs font-semibold text-white truncate">
                    {selectedSourcePath || 'Select a file to view'}
                  </span>
                  {selectedSourcePath && (
                    <button
                      type="button"
                      disabled={sourceFileLoading || !selectedSourceContent}
                      onClick={() => copyTextToClipboard(selectedSourceContent, selectedSourcePath)}
                      className="min-h-[30px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      Copy File
                    </button>
                  )}
                </div>
                <div className="max-h-[420px] overflow-auto p-3.5">
                  {sourceFileLoading ? (
                    <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#94A3B8]">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Loading file...
                    </div>
                  ) : selectedSourceContent ? (
                    <pre className="text-[11px] font-mono whitespace-pre leading-relaxed">
                      {selectedSourceContent}
                    </pre>
                  ) : (
                    <p className="py-12 text-center text-xs text-[#94A3B8]">
                      Select any file on the left to inspect and copy its source code.
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Reward User Modal */}
      {rewardTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Reward User"
        >
          <div className="w-full max-w-md bg-white rounded-xl border border-[#E4E6EB] shadow-xl p-5">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="text-base font-bold text-[#050505]">Reward {rewardTarget.full_name}</h3>
                <p className="text-xs text-[#65676B]">
                  @{rewardTarget.username} · Verified users also mirror 30% commission to their referrer
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRewardTarget(null)}
                className="w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center"
                aria-label="Close reward dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {rewardError && (
              <div className="mb-3 px-3 py-2 rounded-lg bg-[#FEE2E2] text-[#B91C1C] text-xs font-medium">
                {rewardError}
              </div>
            )}

            <form onSubmit={submitReward} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Cash Reward ($ USD)</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={rewardUsd}
                    onChange={(e) => setRewardUsd(e.target.value)}
                    placeholder="25.00"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#050505] mb-1">Follower Bonus</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={rewardFollowers}
                    onChange={(e) => setRewardFollowers(e.target.value)}
                    placeholder="100"
                    className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm font-mono tabular-nums"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#050505] mb-1">Reason / Note</label>
                <input
                  type="text"
                  value={rewardReason}
                  onChange={(e) => setRewardReason(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-lg border border-[#CED0D4] text-sm"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRewardTarget(null)}
                  className="min-h-[40px] px-4 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={rewardBusy}
                  className="min-h-[40px] px-5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold"
                >
                  {rewardBusy ? 'Sending...' : 'Send Reward'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
