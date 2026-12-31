import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './firebase';
import type {
  AnnouncementItem,
  MediaType,
  PostFeedType,
  PostItem,
  Profile,
} from '../types/hash3';

// Constants synchronized verbatim with firebase-blueprint.json
const MAX_FIRST_NAME = 60;
const MAX_LAST_NAME = 60;
const MAX_FULL_NAME = 120;
const MAX_USERNAME = 40;
const MAX_URL = 500;
const MAX_MEDIA_URL = 600;
const MAX_BIO = 300;
const MAX_CAPTION = 2000;
const MAX_EMAIL = 160;
const MAX_PHONE = 40;
const MAX_REF_CODE = 32;
const SHARED_MEDIA_ORIGIN = 'https://hash3media.ai.studio';

function clip(value: string | null | undefined, max: number): string {
  return (value || '').trim().slice(0, max);
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_\-]/g, '_').slice(0, 128) || 'item';
}

function sanitizeFirestoreUrl(rawUrl: string | null | undefined, maxLen: number): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed || trimmed.startsWith('data:')) return '';
  if (trimmed.startsWith('/media/')) {
    return `${SHARED_MEDIA_ORIGIN}${trimmed}`.slice(0, maxLen);
  }
  return trimmed.slice(0, maxLen);
}

function timestampToIso(value: unknown): string {
  if (value && typeof (value as Timestamp).toDate === 'function') {
    return (value as Timestamp).toDate().toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value;
  }
  return new Date().toISOString();
}

/**
 * Syncs the authenticated Firebase user's public profile (zero PII) and isolated private account doc.
 * Respects Eight Pillars schema & immutability rules.
 */
export async function syncUserProfileToFirestore(profile: Profile): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const uid = fbUser.uid;
  const pubPath = `users/${uid}`;
  const privPath = `users/${uid}/private/info`;

  const usernameClean =
    clip(profile.username, MAX_USERNAME).replace(/[^a-zA-Z0-9._\-]/g, '') ||
    `user_${uid.slice(0, 6)}`;

  const safeFollowers = Number.isFinite(Number(profile.followers_count))
    ? Math.max(0, Math.floor(Number(profile.followers_count)))
    : 0;
  const safeFollowing = Number.isFinite(Number(profile.following_count))
    ? Math.max(0, Math.floor(Number(profile.following_count)))
    : 0;
  const safeUsername = usernameClean.length >= 2 ? usernameClean : `h3_${uid.slice(0, 5)}`;
  const safeFullName = clip(profile.full_name || safeUsername, MAX_FULL_NAME) || safeUsername;
  const safeAvatarUrl = sanitizeFirestoreUrl(profile.avatar_url, MAX_URL);

  const pubRef = doc(db, 'users', uid);
  let pubExists = false;
  try {
    const pubSnap = await getDoc(pubRef);
    pubExists = pubSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, pubPath);
  }

  if (!pubExists) {
    try {
      await setDoc(pubRef, {
        uid,
        firstName: clip(profile.first_name || safeFullName, MAX_FIRST_NAME),
        lastName: clip(profile.last_name, MAX_LAST_NAME),
        fullName: safeFullName,
        username: safeUsername,
        avatarUrl: safeAvatarUrl,
        bio: clip(profile.bio, MAX_BIO),
        gender: profile.gender === 'female' || profile.gender === 'other' ? profile.gender : 'male',
        followersCount: safeFollowers,
        followingCount: safeFollowing,
        isVerified: false,
        professionalMode: Boolean(profile.professional_mode),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, pubPath);
    }
  } else {
    try {
      await updateDoc(pubRef, {
        firstName: clip(profile.first_name || safeFullName, MAX_FIRST_NAME),
        lastName: clip(profile.last_name, MAX_LAST_NAME),
        fullName: safeFullName,
        username: safeUsername,
        avatarUrl: safeAvatarUrl,
        bio: clip(profile.bio, MAX_BIO),
        gender: profile.gender === 'female' || profile.gender === 'other' ? profile.gender : 'male',
        professionalMode: Boolean(profile.professional_mode),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, pubPath);
    }
  }

  const privRef = doc(db, 'users', uid, 'private', 'info');
  let privExists = false;
  try {
    const privSnap = await getDoc(privRef);
    privExists = privSnap.exists();
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, privPath);
  }

  if (!privExists) {
    try {
      await setDoc(privRef, {
        uid,
        email: clip(profile.email || fbUser.email || '', MAX_EMAIL),
        phone: clip(profile.phone || '', MAX_PHONE),
        role: 'user',
        referralCode: clip(profile.referral_code || '', MAX_REF_CODE),
        verificationStatus: 'unverified',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, privPath);
    }
  }
}

/**
 * Mirrors a newly created post into Firestore when signed in via Firebase Auth.
 */
export async function syncPostToFirestore(post: PostItem): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const postId = safeId(post.id);
  const path = `posts/${postId}`;
  const validFeedTypes: PostFeedType[] = ['home', 'video', 'reel', 'announcement'];
  const validMediaTypes: MediaType[] = ['text', 'photo', 'video', 'reel'];

  try {
    await setDoc(doc(db, 'posts', postId), {
      authorId: fbUser.uid,
      authorName: clip(post.author_name || 'Hash3 Member', MAX_FULL_NAME) || 'Hash3 Member',
      authorUsername: clip(post.author_username || 'member', MAX_USERNAME),
      authorAvatar: sanitizeFirestoreUrl(post.author_avatar, MAX_URL),
      authorVerified: Boolean(post.author_verified),
      feedType: validFeedTypes.includes(post.feed_type) ? post.feed_type : 'home',
      mediaType: validMediaTypes.includes(post.media_type) ? post.media_type : 'text',
      visibility: post.visibility === 'followers' ? 'followers' : 'public',
      caption: clip(post.caption || '', MAX_CAPTION),
      mediaUrl: sanitizeFirestoreUrl(post.media_url, MAX_MEDIA_URL),
      likesCount: 0,
      commentsCount: 0,
      sharesCount: 0,
      viewsCount: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Fetches public posts from Cloud Firestore so Web and Android APK users see shared posts
 * (including admin announcements and posts) even across environments.
 */
export async function fetchPublicFirestorePosts(
  clearedAfterIso?: string | null
): Promise<PostItem[]> {
  const fbUser = auth.currentUser;
  if (!fbUser) return [];
  const clearedMs = clearedAfterIso ? Date.parse(clearedAfterIso) || 0 : 0;

  try {
    const q = query(
      collection(db, 'posts'),
      where('visibility', '==', 'public'),
      limit(80)
    );
    const snap = await getDocs(q);
    const items: PostItem[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      const createdAtIso = timestampToIso(d.createdAt);
      const createdMs = Date.parse(createdAtIso) || 0;
      if (clearedMs > 0 && createdMs > 0 && createdMs <= clearedMs) {
        return;
      }
      const feedTypeRaw = String(d.feedType || 'home');
      const mediaTypeRaw = String(d.mediaType || 'text');
      const feedType: PostFeedType =
        feedTypeRaw === 'video' || feedTypeRaw === 'reel' || feedTypeRaw === 'announcement'
          ? feedTypeRaw
          : 'home';
      const mediaType: MediaType =
        mediaTypeRaw === 'photo' || mediaTypeRaw === 'video' || mediaTypeRaw === 'reel'
          ? mediaTypeRaw
          : 'text';
      const mediaUrl = typeof d.mediaUrl === 'string' && d.mediaUrl.trim() ? d.mediaUrl.trim() : null;
      items.push({
        id: docSnap.id,
        author_id: String(d.authorId || ''),
        author_name: String(d.authorName || 'Hash3 Member'),
        author_username: String(d.authorUsername || 'member'),
        author_avatar: typeof d.authorAvatar === 'string' ? d.authorAvatar : '',
        author_verified: Boolean(d.authorVerified),
        feed_type: feedType,
        media_type: mediaType,
        visibility: d.visibility === 'followers' ? 'followers' : 'public',
        caption: String(d.caption || ''),
        media_url: mediaUrl,
        views_count: Number(d.viewsCount || 0),
        likes_count: Number(d.likesCount || 0),
        comments_count: Number(d.commentsCount || 0),
        shares_count: Number(d.sharesCount || 0),
        is_public_broadcast: feedType === 'announcement',
        created_at: createdAtIso,
      });
    });
    items.sort(
      (a, b) =>
        (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0) ||
        b.id.localeCompare(a.id)
    );
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'posts');
  }
}

/**
 * Deletes mirrored posts from Cloud Firestore (requires Super Admin per firestore.rules).
 * If clearedAfterIso is omitted, deletes up to 100 docs per pass until cleared.
 */
export async function deleteAllFirestorePosts(clearedAfterIso?: string | null): Promise<number> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return 0;
  const clearedMs = clearedAfterIso ? Date.parse(clearedAfterIso) || 0 : 0;

  let snap;
  try {
    snap = await getDocs(query(collection(db, 'posts'), limit(100)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'posts');
  }

  let deleted = 0;
  for (const docSnap of snap.docs) {
    if (clearedMs > 0) {
      const d = docSnap.data() as Record<string, unknown>;
      const createdMs = Date.parse(timestampToIso(d.createdAt)) || 0;
      if (createdMs > clearedMs) continue;
    }
    try {
      await deleteDoc(doc(db, 'posts', docSnap.id));
      deleted += 1;
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `posts/${docSnap.id}`);
    }
  }
  return deleted;
}

/**
 * Mirrors an admin announcement into Cloud Firestore for Web + Android APK synchronization.
 */
export async function syncAnnouncementToFirestore(announcement: AnnouncementItem): Promise<void> {
  const fbUser = auth.currentUser;
  if (!fbUser || !fbUser.emailVerified) return;

  const annId = safeId(announcement.id);
  const path = `announcements/${annId}`;
  try {
    await setDoc(doc(db, 'announcements', annId), {
      adminId: fbUser.uid,
      title: clip(announcement.title, 140) || 'Announcement',
      body: clip(announcement.body, 1500) || '-',
      visibility: 'public',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

/**
 * Fetches admin announcements from Cloud Firestore when signed in via Firebase Auth.
 */
export async function fetchFirestoreAnnouncements(): Promise<AnnouncementItem[]> {
  const fbUser = auth.currentUser;
  if (!fbUser) return [];

  try {
    const q = query(
      collection(db, 'announcements'),
      where('visibility', '==', 'public'),
      limit(20)
    );
    const snap = await getDocs(q);
    const items: AnnouncementItem[] = [];
    snap.forEach((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      items.push({
        id: docSnap.id,
        admin_id: String(d.adminId || ''),
        title: String(d.title || 'Announcement'),
        body: String(d.body || ''),
        created_at: timestampToIso(d.createdAt),
      });
    });
    items.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
    return items;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'announcements');
  }
}

