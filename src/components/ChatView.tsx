import { useEffect, useState, useRef, type FormEvent } from 'react';
import {
  Send,
  ArrowLeft,
  MessageSquare,
  Video,
  Phone,
  Image as ImageIcon,
  Music,
  Smile,
  X,
  Film,
  Loader2,
  Maximize2,
  Download,
  UserCheck,
  Users,
  Plus,
  UserPlus,
  LogOut,
  Settings,
  Camera,
  UserMinus,
  Trash2,
  Crown,
} from 'lucide-react';
import { apiFetch, resolveMediaUrl } from '../lib/api';
import { fastUploadFile, VIDEO_ACCEPT_ATTR } from '../lib/fastUpload';
import type {
  ChatGroupItem,
  ChatGroupMessage,
  Friendship,
  MessageItem,
  Profile,
} from '../types/hash3';
import { Avatar } from './Avatar';
import { VoiceRecorderButton } from './VoiceRecorderButton';
import { VoiceMessageBubble } from './VoiceMessageBubble';
import { formatRelativeTime } from '../lib/platform';

interface ChatViewProps {
  currentUser: Profile;
  users: Profile[];
  friendships: Friendship[];
  chatGroups: ChatGroupItem[];
  liveMessage: MessageItem | null;
  liveGroupMessage: ChatGroupMessage | null;
  initialPeerId?: string | null;
  onGoFriends: () => void;
  onRefreshFriends?: () => void;
  onRefreshGroups: () => void;
  onStartAudioCall: (peer: Profile) => void;
  onStartVideoCall: (peer: Profile) => void;
  onStartGroupCall: (group: ChatGroupItem, mode: 'audio' | 'video') => void;
  onOpenProfile?: (userId: string) => void;
  onNotify: (msg: string) => void;
}

const CHAT_EMOJIS = [
  '😀', '😂', '🤣', '😊', '😍', '🥰', '😘', '😎',
  '🤩', '🥳', '😭', '😅', '🙏', '🔥', '❤️', '💯',
  '👍', '👏', '🙌', '🤝', '🎉', '✨', '🌹', '🎵',
  '🎶', '📸', '🎬', '💪', '👑', '⭐', '😇', '🤔',
];

type PendingAttachment = {
  kind: 'image' | 'video' | 'audio';
  file: File;
  previewUrl: string;
};

function isOnlyEmojis(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 16) return false;
  return !/[a-zA-Z0-9]/.test(trimmed);
}

function isVoiceMessage(mediaName?: string | null): boolean {
  return Boolean(mediaName && /voice/i.test(mediaName));
}

function formatClockTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return formatRelativeTime(iso);
  return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).toLowerCase();
}

export function ChatView({
  currentUser,
  users,
  friendships,
  chatGroups,
  liveMessage,
  liveGroupMessage,
  initialPeerId,
  onGoFriends,
  onRefreshFriends,
  onRefreshGroups,
  onStartAudioCall,
  onStartVideoCall,
  onStartGroupCall,
  onOpenProfile,
  onNotify,
}: ChatViewProps) {
  const friendshipByPeerId = new Map<string, Friendship>();
  friendships.forEach((f) => {
    if (f.status === 'accepted' || f.status === 'pending') {
      const peerId = f.requester_id === currentUser.id ? f.addressee_id : f.requester_id;
      const existing = friendshipByPeerId.get(peerId);
      if (!existing || f.status === 'accepted') {
        friendshipByPeerId.set(peerId, f);
      }
    }
  });
  const friends = users.filter((u) => friendshipByPeerId.has(u.id));
  const acceptedFriends = friends.filter(
    (u) => friendshipByPeerId.get(u.id)?.status === 'accepted'
  );

  const [selectedPeer, setSelectedPeer] = useState<Profile | null>(null);
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [chatFilter, setChatFilter] = useState<'all' | 'groups' | 'accepted' | 'sent' | 'incoming'>('all');

  const [messages, setMessages] = useState<MessageItem[]>([]);
  const [groupMessages, setGroupMessages] = useState<ChatGroupMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [respondingFriend, setRespondingFriend] = useState(false);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [isVoiceRecording, setIsVoiceRecording] = useState(false);
  const [attachment, setAttachment] = useState<PendingAttachment | null>(null);
  const [lightboxMedia, setLightboxMedia] = useState<{
    kind: 'image' | 'video';
    url: string;
    name?: string | null;
  } | null>(null);

  // Create Group Chat modal
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupAvatarFile, setNewGroupAvatarFile] = useState<File | null>(null);
  const [newGroupMemberIds, setNewGroupMemberIds] = useState<string[]>([]);
  const [creatingGroup, setCreatingGroup] = useState(false);

  // Add Members modal
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [addMemberIds, setAddMemberIds] = useState<string[]>([]);
  const [addingMembers, setAddingMembers] = useState(false);

  // Group Info & Manage modal (change icon, rename, remove members, delete group)
  const [showGroupInfo, setShowGroupInfo] = useState(false);
  const [editGroupName, setEditGroupName] = useState('');
  const [savingGroupInfo, setSavingGroupInfo] = useState(false);
  const [uploadingGroupIcon, setUploadingGroupIcon] = useState(false);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [deletingGroup, setDeletingGroup] = useState(false);

  const endRef = useRef<HTMLDivElement | null>(null);
  const selectedGroup = chatGroups.find((g) => g.id === selectedGroupId) || null;
  const hasActiveThread = Boolean(selectedPeer || selectedGroup);
  const isGroupCreator = Boolean(
    selectedGroup && (selectedGroup.creator_id === currentUser.id || currentUser.role === 'admin')
  );

  // Open chat directly when navigated from Add Friends "Message" button
  useEffect(() => {
    if (!initialPeerId) return;
    const match =
      friends.find((f) => f.id === initialPeerId) || users.find((u) => u.id === initialPeerId);
    if (match) {
      setSelectedGroupId(null);
      setSelectedPeer(match);
    }
  }, [initialPeerId, friendships, users]);

  // Load 1-on-1 messages
  useEffect(() => {
    if (!selectedPeer) return;
    let active = true;
    setLoading(true);
    apiFetch<{ messages: MessageItem[] }>(`/api/messages/${selectedPeer.id}`)
      .then((res) => {
        if (active) setMessages(res.messages);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPeer]);

  // Load Group messages
  useEffect(() => {
    if (!selectedGroupId) return;
    let active = true;
    setLoading(true);
    apiFetch<{ messages: ChatGroupMessage[] }>(`/api/chat-groups/${encodeURIComponent(selectedGroupId)}/messages`)
      .then((res) => {
        if (active) setGroupMessages(res.messages || []);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedGroupId]);

  useEffect(() => {
    if (!liveMessage || !selectedPeer) return;
    const belongs =
      (liveMessage.sender_id === currentUser.id && liveMessage.receiver_id === selectedPeer.id) ||
      (liveMessage.sender_id === selectedPeer.id && liveMessage.receiver_id === currentUser.id);
    if (!belongs) return;
    setMessages((prev) =>
      prev.some((m) => m.id === liveMessage.id) ? prev : [...prev, liveMessage]
    );
  }, [liveMessage, selectedPeer, currentUser.id]);

  useEffect(() => {
    if (!liveGroupMessage || !selectedGroupId) return;
    if (liveGroupMessage.group_id !== selectedGroupId) return;
    setGroupMessages((prev) =>
      prev.some((m) => m.id === liveGroupMessage.id) ? prev : [...prev, liveGroupMessage]
    );
  }, [liveGroupMessage, selectedGroupId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, groupMessages]);

  useEffect(() => {
    return () => {
      if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    };
  }, [attachment]);

  function pickFile(kind: 'image' | 'video' | 'audio', file?: File | null) {
    if (!file) return;
    if (file.size > 100 * 1024 * 1024) {
      onNotify('This file could not be attached. Please try another file.');
      return;
    }
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    setAttachment({
      kind,
      file,
      previewUrl: URL.createObjectURL(file),
    });
    setShowEmojiPicker(false);
  }

  function clearAttachment() {
    if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl);
    setAttachment(null);
  }

  async function sendVoiceMessage(file: File, durationSec: number) {
    const mins = Math.floor(durationSec / 60);
    const secs = String(durationSec % 60).padStart(2, '0');
    const label = `Voice message (${mins}:${secs})`;
    const mediaUrl = await fastUploadFile(file, 'audio');

    if (selectedGroup) {
      const res = await apiFetch<{ message: ChatGroupMessage }>(
        `/api/chat-groups/${encodeURIComponent(selectedGroup.id)}/messages`,
        {
          method: 'POST',
          body: JSON.stringify({
            body: '',
            media_type: 'audio',
            media_url: mediaUrl,
            media_name: label,
          }),
        }
      );
      setGroupMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      return;
    }

    if (selectedPeer) {
      const res = await apiFetch<{ message: MessageItem }>('/api/messages', {
        method: 'POST',
        body: JSON.stringify({
          receiver_id: selectedPeer.id,
          body: '',
          media_type: 'audio',
          media_url: mediaUrl,
          media_name: label,
        }),
      });
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
    }
  }

  async function handleSend(e: FormEvent) {
    e.preventDefault();
    if ((!selectedPeer && !selectedGroup) || sending) return;
    if (!draft.trim() && !attachment) return;

    setSending(true);
    setShowEmojiPicker(false);
    try {
      let mediaUrl: string | null = null;
      let mediaType: 'text' | 'image' | 'video' | 'audio' = 'text';
      let mediaName: string | null = null;

      if (attachment) {
        const uploadKind =
          attachment.kind === 'image' ? 'photo' : attachment.kind === 'video' ? 'video' : 'audio';
        mediaUrl = await fastUploadFile(attachment.file, uploadKind);
        mediaType = attachment.kind;
        mediaName = attachment.file.name;
      }

      const body = draft.trim();
      setDraft('');
      clearAttachment();

      if (selectedGroup) {
        const res = await apiFetch<{ message: ChatGroupMessage }>(
          `/api/chat-groups/${encodeURIComponent(selectedGroup.id)}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({
              body,
              media_type: mediaType,
              media_url: mediaUrl,
              media_name: mediaName,
            }),
          }
        );
        setGroupMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
      } else if (selectedPeer) {
        const res = await apiFetch<{ message: MessageItem }>('/api/messages', {
          method: 'POST',
          body: JSON.stringify({
            receiver_id: selectedPeer.id,
            body,
            media_type: mediaType,
            media_url: mediaUrl,
            media_name: mediaName,
          }),
        });
        setMessages((prev) =>
          prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleRespondPending(
    friendshipId: string,
    action: 'accept' | 'decline',
    peerName: string
  ) {
    setRespondingFriend(true);
    try {
      await apiFetch(`/api/friends/${friendshipId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(
        action === 'accept'
          ? `Friend request accepted! You can reply to ${peerName} now.`
          : 'Friend request declined.'
      );
      if (action === 'decline') {
        setSelectedPeer(null);
      }
      onRefreshFriends?.();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update friend request.');
    } finally {
      setRespondingFriend(false);
    }
  }

  async function handleCreateGroup(e: FormEvent) {
    e.preventDefault();
    if (!newGroupName.trim()) {
      onNotify('Enter a group name.');
      return;
    }
    if (newGroupMemberIds.length === 0) {
      onNotify('Select at least one friend for the group.');
      return;
    }
    setCreatingGroup(true);
    try {
      let avatarUrl = '';
      if (newGroupAvatarFile) {
        avatarUrl = await fastUploadFile(newGroupAvatarFile, 'photo');
      }
      const res = await apiFetch<{ group: ChatGroupItem }>('/api/chat-groups', {
        method: 'POST',
        body: JSON.stringify({
          name: newGroupName.trim(),
          avatar_url: avatarUrl,
          member_ids: newGroupMemberIds,
        }),
      });
      setShowCreateGroup(false);
      setNewGroupName('');
      setNewGroupAvatarFile(null);
      setNewGroupMemberIds([]);
      onRefreshGroups();
      setSelectedPeer(null);
      setSelectedGroupId(res.group.id);
      onNotify(`Created group "${res.group.name}"!`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not create group.');
    } finally {
      setCreatingGroup(false);
    }
  }

  async function handleAddMembers(e: FormEvent) {
    e.preventDefault();
    if (!selectedGroup || addMemberIds.length === 0) return;
    setAddingMembers(true);
    try {
      await apiFetch(`/api/chat-groups/${encodeURIComponent(selectedGroup.id)}/members`, {
        method: 'POST',
        body: JSON.stringify({ member_ids: addMemberIds }),
      });
      setShowAddMembers(false);
      setAddMemberIds([]);
      onRefreshGroups();
      onNotify('Added friends to the group!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not add members.');
    } finally {
      setAddingMembers(false);
    }
  }

  async function handleLeaveGroup(group: ChatGroupItem) {
    try {
      await apiFetch(`/api/chat-groups/${encodeURIComponent(group.id)}/leave`, {
        method: 'POST',
      });
      setShowGroupInfo(false);
      setSelectedGroupId(null);
      onRefreshGroups();
      onNotify(`You left "${group.name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not leave group.');
    }
  }

  function openGroupInfo(group: ChatGroupItem) {
    setEditGroupName(group.name);
    setConfirmDeleteGroup(false);
    setShowGroupInfo(true);
  }

  async function handleSaveGroupName(e: FormEvent) {
    e.preventDefault();
    if (!selectedGroup || !editGroupName.trim()) return;
    setSavingGroupInfo(true);
    try {
      await apiFetch(`/api/chat-groups/${encodeURIComponent(selectedGroup.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editGroupName.trim() }),
      });
      onRefreshGroups();
      onNotify('Group name updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update group name.');
    } finally {
      setSavingGroupInfo(false);
    }
  }

  async function handleChangeGroupIcon(file?: File | null) {
    if (!file || !selectedGroup) return;
    setUploadingGroupIcon(true);
    try {
      const iconUrl = await fastUploadFile(file, 'photo');
      await apiFetch(`/api/chat-groups/${encodeURIComponent(selectedGroup.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ avatar_url: iconUrl }),
      });
      onRefreshGroups();
      onNotify('Group icon updated.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not update group icon.');
    } finally {
      setUploadingGroupIcon(false);
    }
  }

  async function handleRemoveMember(memberId: string, memberName: string) {
    if (!selectedGroup) return;
    setRemovingMemberId(memberId);
    try {
      await apiFetch(
        `/api/chat-groups/${encodeURIComponent(selectedGroup.id)}/members/${encodeURIComponent(memberId)}`,
        { method: 'DELETE' }
      );
      onRefreshGroups();
      onNotify(`Removed ${memberName} from the group.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not remove member.');
    } finally {
      setRemovingMemberId(null);
    }
  }

  async function handleDeleteGroup() {
    if (!selectedGroup) return;
    setDeletingGroup(true);
    try {
      const name = selectedGroup.name;
      await apiFetch(`/api/chat-groups/${encodeURIComponent(selectedGroup.id)}`, {
        method: 'DELETE',
      });
      setShowGroupInfo(false);
      setConfirmDeleteGroup(false);
      setSelectedGroupId(null);
      onRefreshGroups();
      onNotify(`Deleted group "${name}".`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not delete group.');
    } finally {
      setDeletingGroup(false);
    }
  }

  const selectedFriendship = selectedPeer ? friendshipByPeerId.get(selectedPeer.id) : undefined;
  const isIncomingPending =
    selectedFriendship?.status === 'pending' && selectedFriendship.addressee_id === currentUser.id;
  const isOutgoingPending =
    selectedFriendship?.status === 'pending' && selectedFriendship.requester_id === currentUser.id;

  const filteredFriends = friends.filter((friend) => {
    const fs = friendshipByPeerId.get(friend.id);
    if (chatFilter === 'groups') return false;
    if (chatFilter === 'accepted') return fs?.status === 'accepted';
    if (chatFilter === 'sent') return fs?.status === 'pending' && fs.requester_id === currentUser.id;
    if (chatFilter === 'incoming') return fs?.status === 'pending' && fs.addressee_id === currentUser.id;
    return true;
  });
  const showGroupsInList = chatFilter === 'all' || chatFilter === 'groups';

  function renderMediaContent(
    m: {
      id: string;
      media_type?: 'text' | 'image' | 'video' | 'audio';
      media_url?: string | null;
      media_name?: string | null;
      created_at: string;
    },
    mine: boolean,
    senderName: string,
    senderAvatar?: string
  ) {
    const isVoice = m.media_type === 'audio' && m.media_url && isVoiceMessage(m.media_name);
    return (
      <>
        {m.media_type === 'image' && m.media_url && (
          <button
            type="button"
            onClick={() =>
              setLightboxMedia({
                kind: 'image',
                url: resolveMediaUrl(m.media_url!),
                name: m.media_name,
              })
            }
            className="block w-full mb-1.5 rounded-xl overflow-hidden"
          >
            <img
              src={resolveMediaUrl(m.media_url)}
              alt={m.media_name || 'Shared photo'}
              className="max-h-60 w-auto rounded-xl object-cover"
            />
          </button>
        )}

        {m.media_type === 'video' && m.media_url && (
          <div className="mb-1.5 space-y-1">
            <video
              src={resolveMediaUrl(m.media_url)}
              controls
              playsInline
              preload="none"
              className="max-h-60 w-full rounded-xl bg-black"
            />
            <button
              type="button"
              onClick={() =>
                setLightboxMedia({
                  kind: 'video',
                  url: resolveMediaUrl(m.media_url!),
                  name: m.media_name,
                })
              }
              className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-1 rounded-lg ${
                mine
                  ? 'bg-white/15 hover:bg-white/25 text-white'
                  : 'bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505]'
              }`}
            >
              <Maximize2 className="w-3 h-3" />
              Open Video Fullscreen
            </button>
          </div>
        )}

        {isVoice && (
          <VoiceMessageBubble
            id={m.id}
            src={resolveMediaUrl(m.media_url!)}
            mine={mine}
            senderName={senderName}
            senderAvatar={senderAvatar}
            mediaName={m.media_name}
            timestamp={formatClockTimestamp(m.created_at)}
          />
        )}

        {m.media_type === 'audio' && m.media_url && !isVoice && (
          <div
            className={`rounded-xl p-2 mb-1.5 min-w-[215px] ${
              mine ? 'bg-white/15' : 'bg-[#F0F2F5]'
            }`}
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold mb-1 truncate">
              <Music className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{m.media_name || 'Audio track'}</span>
            </div>
            <audio src={resolveMediaUrl(m.media_url)} controls preload="metadata" className="w-full h-8" />
          </div>
        )}
      </>
    );
  }

  function renderComposer() {
    return (
      <>
        {attachment && (
          <div className="px-3 py-2 border-t border-[#E4E6EB] bg-[#F0F7FF] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              {attachment.kind === 'image' ? (
                <img
                  src={attachment.previewUrl}
                  alt="preview"
                  className="w-10 h-10 rounded-lg object-cover shrink-0"
                />
              ) : attachment.kind === 'video' ? (
                <div className="w-10 h-10 rounded-lg bg-[#0B1B3F] text-white flex items-center justify-center shrink-0">
                  <Film className="w-5 h-5" />
                </div>
              ) : (
                <div className="w-10 h-10 rounded-lg bg-[#1877F2] text-white flex items-center justify-center shrink-0">
                  <Music className="w-5 h-5" />
                </div>
              )}
              <p className="text-xs font-semibold text-[#0B1B3F] truncate">
                {attachment.file.name}
              </p>
            </div>
            <button
              type="button"
              onClick={clearAttachment}
              className="p-1.5 rounded-full hover:bg-white text-[#65676B]"
              aria-label="Remove attachment"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {showEmojiPicker && (
          <div className="px-3 py-2 border-t border-[#E4E6EB] bg-white grid grid-cols-8 gap-1">
            {CHAT_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setDraft((prev) => prev + em)}
                className="h-9 rounded-lg hover:bg-[#F0F2F5] text-xl flex items-center justify-center"
              >
                {em}
              </button>
            ))}
          </div>
        )}

        <form onSubmit={handleSend} className="px-2.5 py-2.5 border-t border-[#E4E6EB] bg-white space-y-2">
          {!isVoiceRecording && (
            <div className="flex items-center gap-1 flex-wrap">
              <label
                className="relative px-2.5 py-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#16A34A] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                title="Send picture"
              >
                <ImageIcon className="w-4 h-4" />
                <span className="text-[#475569]">Photo</span>
                <input
                  type="file"
                  accept="image/*,.heic,.heif"
                  className="sr-only"
                  onChange={(e) => {
                    pickFile('image', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <label
                className="relative px-2.5 py-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#DC2626] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                title="Send video"
              >
                <Film className="w-4 h-4" />
                <span className="text-[#475569]">Video</span>
                <input
                  type="file"
                  accept={VIDEO_ACCEPT_ATTR}
                  className="sr-only"
                  onChange={(e) => {
                    pickFile('video', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <label
                className="relative px-2.5 py-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#7C3AED] text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                title="Send music"
              >
                <Music className="w-4 h-4" />
                <span className="text-[#475569]">Music</span>
                <input
                  type="file"
                  accept="audio/*,.mp3,.m4a,.wav,.ogg,.aac"
                  className="sr-only"
                  onChange={(e) => {
                    pickFile('audio', e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                onClick={() => setShowEmojiPicker((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1 ${
                  showEmojiPicker
                    ? 'bg-[#E7F3FF] text-[#1877F2]'
                    : 'hover:bg-[#F0F2F5] text-[#D97706]'
                }`}
                title="Emojis"
              >
                <Smile className="w-4 h-4" />
                <span className="text-[#475569]">Emoji</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-2 relative min-h-[44px]">
            {!isVoiceRecording && (
              <input
                type="text"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={
                  attachment ? 'Add a caption (optional)...' : 'Type a message or hold mic...'
                }
                className="flex-1 min-h-[42px] px-4 rounded-full border border-[#CED0D4] text-sm focus:border-[#1877F2] focus:outline-none"
              />
            )}
            {!isVoiceRecording && (draft.trim() || attachment) ? (
              <button
                type="submit"
                disabled={sending}
                aria-label="Send message"
                className="w-11 h-11 rounded-full bg-[#1877F2] disabled:opacity-50 text-white flex items-center justify-center shrink-0"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            ) : (
              <VoiceRecorderButton
                disabled={sending}
                onSendVoice={sendVoiceMessage}
                onError={onNotify}
                onRecordingStateChange={setIsVoiceRecording}
              />
            )}
          </div>
        </form>
      </>
    );
  }

  if (friends.length === 0 && chatGroups.length === 0) {
    return (
      <div className="bg-white rounded-xl border border-[#E4E6EB] p-8 text-center">
        <MessageSquare className="w-10 h-10 text-[#1877F2] mx-auto mb-3" />
        <h3 className="text-base font-bold text-[#050505]">No friend conversations yet</h3>
        <p className="mt-1 text-sm text-[#65676B] max-w-sm mx-auto">
          Add friends or confirm friend requests on the Add Friends page to start chatting, sending voice notes, creating groups, and calling.
        </p>
        <button
          type="button"
          onClick={onGoFriends}
          className="mt-4 min-h-[42px] px-5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-sm font-semibold"
        >
          Add Friends
        </button>
      </div>
    );
  }

  return (
    <>
      <div className="bg-white rounded-xl border border-[#E4E6EB] overflow-hidden grid grid-cols-1 md:grid-cols-12 min-h-[540px]">
        {/* Sidebar: Chats & Group Chats */}
        <aside
          className={`md:col-span-4 border-r border-[#E4E6EB] flex flex-col ${
            hasActiveThread ? 'hidden md:flex' : 'flex'
          }`}
        >
          <div className="px-3.5 py-2.5 border-b border-[#E4E6EB] flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#050505]">Chats</h3>
            <button
              type="button"
              onClick={() => setShowCreateGroup(true)}
              className="min-h-[32px] px-2.5 rounded-full bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              New Group
            </button>
          </div>

          <div className="px-2.5 py-2 border-b border-[#E4E6EB] flex items-center gap-1 overflow-x-auto no-scrollbar">
            {[
              { id: 'all', label: `All (${friends.length + chatGroups.length})` },
              { id: 'groups', label: `Groups (${chatGroups.length})` },
              { id: 'accepted', label: `Friends (${acceptedFriends.length})` },
              {
                id: 'sent',
                label: `Sent (${friends.filter((f) => {
                  const r = friendshipByPeerId.get(f.id);
                  return r?.status === 'pending' && r.requester_id === currentUser.id;
                }).length})`,
              },
              {
                id: 'incoming',
                label: `Incoming (${friends.filter((f) => {
                  const r = friendshipByPeerId.get(f.id);
                  return r?.status === 'pending' && r.addressee_id === currentUser.id;
                }).length})`,
              },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() =>
                  setChatFilter(tab.id as 'all' | 'groups' | 'accepted' | 'sent' | 'incoming')
                }
                className={`px-2.5 py-1 rounded-full text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                  chatFilter === tab.id
                    ? 'bg-[#1877F2] text-white'
                    : 'bg-[#F0F2F5] text-[#65676B] hover:bg-[#E4E6EB]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-[#E4E6EB] overflow-y-auto flex-1">
            {/* Group Chat Rows */}
            {showGroupsInList &&
              chatGroups.map((group) => (
                <button
                  key={`grp-${group.id}`}
                  type="button"
                  onClick={() => {
                    setSelectedPeer(null);
                    setSelectedGroupId(group.id);
                  }}
                  className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors ${
                    selectedGroupId === group.id ? 'bg-[#E7F3FF]' : 'hover:bg-[#F0F2F5]'
                  }`}
                >
                  {group.avatar_url ? (
                    <img
                      src={resolveMediaUrl(group.avatar_url)}
                      alt={group.name}
                      className="w-10 h-10 rounded-full object-cover shrink-0 border border-[#E4E6EB]"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-[#DCFCE7] text-[#15803D] flex items-center justify-center shrink-0">
                      <Users className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <p className="text-sm font-bold text-[#050505] truncate">{group.name}</p>
                      {group.active_call && (
                        <span className="px-1.5 py-0.5 rounded bg-[#16A34A] text-white text-[10px] font-bold shrink-0">
                          LIVE
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-[#65676B] truncate">
                      {group.active_call
                        ? `${group.active_call.participants.length} in ${group.active_call.mode} call`
                        : group.last_message
                        ? `${group.last_message.sender_name}: ${
                            group.last_message.body ||
                            (group.last_message.media_type === 'audio'
                              ? group.last_message.media_name || 'Voice message'
                              : group.last_message.media_type)
                          }`
                        : `${group.members.length} members`}
                    </p>
                  </div>
                </button>
              ))}

            {/* 1-on-1 Friend Rows */}
            {filteredFriends.map((friend) => {
              const fs = friendshipByPeerId.get(friend.id);
              const pendingLabel =
                fs?.status === 'pending'
                  ? fs.addressee_id === currentUser.id
                    ? ' · Accept to reply'
                    : ' · Request sent'
                  : '';
              return (
                <button
                  key={friend.id}
                  type="button"
                  onClick={() => {
                    setSelectedGroupId(null);
                    setSelectedPeer(friend);
                  }}
                  className={`w-full px-4 py-3 flex items-center gap-3 text-left transition-colors ${
                    selectedPeer?.id === friend.id ? 'bg-[#E7F3FF]' : 'hover:bg-[#F0F2F5]'
                  }`}
                >
                  <Avatar name={friend.full_name} src={friend.avatar_url} size="md" />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#050505] truncate">
                      {friend.full_name}
                    </p>
                    <p className="text-xs text-[#65676B] truncate">
                      @{friend.username}
                      {pendingLabel && (
                        <span className="text-[#1877F2] font-semibold">{pendingLabel}</span>
                      )}
                    </p>
                  </div>
                </button>
              );
            })}

            {filteredFriends.length === 0 && (!showGroupsInList || chatGroups.length === 0) && (
              <p className="p-5 text-center text-xs text-[#65676B]">
                {chatFilter === 'groups'
                  ? 'No group chats yet. Tap New Group to create one with friends!'
                  : 'No conversations in this tab yet.'}
              </p>
            )}
          </div>
        </aside>

        {/* Active Thread (Group OR 1-on-1) */}
        <div className={`md:col-span-8 flex flex-col ${hasActiveThread ? 'flex' : 'hidden md:flex'}`}>
          {selectedGroup ? (
            <>
              {/* Group Chat Header */}
              <div className="px-3.5 py-2.5 border-b border-[#E4E6EB] flex items-center justify-between gap-2 bg-white">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedGroupId(null)}
                    className="md:hidden w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center shrink-0"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openGroupInfo(selectedGroup)}
                    className="flex items-center gap-2.5 min-w-0 text-left group"
                    title="Group info & settings"
                  >
                    {selectedGroup.avatar_url ? (
                      <img
                        src={resolveMediaUrl(selectedGroup.avatar_url)}
                        alt={selectedGroup.name}
                        className="w-9 h-9 rounded-full object-cover shrink-0 border border-[#E4E6EB]"
                      />
                    ) : (
                      <div className="w-9 h-9 rounded-full bg-[#DCFCE7] text-[#15803D] flex items-center justify-center shrink-0">
                        <Users className="w-4 h-4" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#050505] truncate group-hover:underline">
                        {selectedGroup.name}
                      </p>
                      <p className="text-xs text-[#65676B] truncate">
                        {selectedGroup.members.length} members · Tap for info
                      </p>
                    </div>
                  </button>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onStartGroupCall(selectedGroup, 'audio')}
                    aria-label="Start group audio call"
                    title="Group audio call"
                    className="w-9 h-9 rounded-full bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#15803D] flex items-center justify-center"
                  >
                    <Phone className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartGroupCall(selectedGroup, 'video')}
                    aria-label="Start group video call"
                    title="Group video call"
                    className="w-9 h-9 rounded-full bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] flex items-center justify-center"
                  >
                    <Video className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openGroupInfo(selectedGroup)}
                    aria-label="Group info and settings"
                    title="Manage group"
                    className="w-9 h-9 rounded-full bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] flex items-center justify-center"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Live Group Call Banner */}
              {selectedGroup.active_call && (
                <div className="px-4 py-2.5 bg-[#DCFCE7] border-b border-[#86EFAC] flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#14532D] truncate">
                      {selectedGroup.active_call.mode === 'video' ? 'Video' : 'Audio'} call in progress ·{' '}
                      {selectedGroup.active_call.participants.length} joined
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      onStartGroupCall(selectedGroup, selectedGroup.active_call!.mode)
                    }
                    className="min-h-[34px] px-3.5 rounded-full bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-bold shrink-0"
                  >
                    Join Call
                  </button>
                </div>
              )}

              {/* Group Messages Feed */}
              <div className="flex-1 p-3.5 space-y-2.5 overflow-y-auto max-h-[430px] bg-[#F8F9FA]">
                {loading ? (
                  <p className="text-xs text-[#65676B] text-center py-6">Loading group messages...</p>
                ) : groupMessages.length === 0 ? (
                  <p className="text-xs text-[#65676B] text-center py-8">
                    Welcome to {selectedGroup.name}! Send a message, voice note, or start a group call.
                  </p>
                ) : (
                  groupMessages.map((m) => {
                    const mine = m.sender_id === currentUser.id;
                    const bigEmoji = !m.media_url && isOnlyEmojis(m.body);
                    const isVoiceOnly =
                      m.media_type === 'audio' && m.media_url && isVoiceMessage(m.media_name) && !m.body;
                    if (isVoiceOnly) {
                      return (
                        <div key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                          {!mine && (
                            <p className="text-[11px] font-bold text-[#1877F2] mb-0.5 ml-1">
                              {m.sender_name}
                            </p>
                          )}
                          <VoiceMessageBubble
                            id={m.id}
                            src={resolveMediaUrl(m.media_url!)}
                            mine={mine}
                            senderName={m.sender_name}
                            senderAvatar={m.sender_avatar}
                            mediaName={m.media_name}
                            timestamp={formatClockTimestamp(m.created_at)}
                          />
                        </div>
                      );
                    }
                    return (
                      <div key={m.id} className={`flex items-end gap-2 ${mine ? 'justify-end' : 'justify-start'}`}>
                        {!mine && (
                          <Avatar name={m.sender_name} src={m.sender_avatar} size="sm" />
                        )}
                        <div
                          className={`max-w-[80%] rounded-2xl overflow-hidden ${
                            bigEmoji
                              ? 'bg-transparent px-1 py-0.5'
                              : mine
                              ? 'bg-[#1877F2] text-white px-3 py-2'
                              : 'bg-white text-[#050505] border border-[#E4E6EB] px-3 py-2'
                          }`}
                        >
                          {!mine && (
                            <p className="text-[11px] font-bold text-[#1877F2] mb-0.5">
                              {m.sender_name}
                            </p>
                          )}
                          {renderMediaContent(m, mine, m.sender_name, m.sender_avatar)}
                          {m.body && (
                            <p className={bigEmoji ? 'text-3xl leading-tight' : 'text-sm leading-snug break-words'}>
                              {m.body}
                            </p>
                          )}
                          <p
                            className={`text-[10px] mt-1 ${
                              bigEmoji
                                ? 'text-[#65676B] text-right'
                                : mine
                                ? 'text-white/80'
                                : 'text-[#65676B]'
                            }`}
                          >
                            {formatRelativeTime(m.created_at)}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {renderComposer()}
            </>
          ) : selectedPeer ? (
            <>
              {/* 1-on-1 Header with Audio & Video Call Buttons */}
              <div className="px-3.5 py-2.5 border-b border-[#E4E6EB] flex items-center justify-between gap-2 bg-white">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setSelectedPeer(null)}
                    className="md:hidden w-9 h-9 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center shrink-0"
                    aria-label="Back to chats"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenProfile?.(selectedPeer.id)}
                    className="flex items-center gap-2.5 min-w-0 text-left"
                  >
                    <Avatar name={selectedPeer.full_name} src={selectedPeer.avatar_url} size="sm" />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#050505] truncate hover:underline">
                        {selectedPeer.full_name}
                      </p>
                      <p className="text-xs text-[#65676B] truncate">@{selectedPeer.username}</p>
                    </div>
                  </button>
                </div>

                {selectedFriendship?.status === 'accepted' && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onStartAudioCall(selectedPeer)}
                      aria-label="Start audio call"
                      title="Audio call"
                      className="min-h-[38px] px-3 rounded-full bg-[#DCFCE7] hover:bg-[#BBF7D0] text-[#15803D] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Phone className="w-4 h-4" />
                      <span className="hidden sm:inline">Audio</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onStartVideoCall(selectedPeer)}
                      aria-label="Start video call"
                      title="Video call"
                      className="min-h-[38px] px-3 rounded-full bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Video className="w-4 h-4" />
                      <span className="hidden sm:inline">Video</span>
                    </button>
                  </div>
                )}
              </div>

              {/* 1-on-1 Messages Feed */}
              <div className="flex-1 p-3.5 space-y-2.5 overflow-y-auto max-h-[430px] bg-[#F8F9FA]">
                {loading ? (
                  <p className="text-xs text-[#65676B] text-center py-6">Loading messages...</p>
                ) : messages.length === 0 ? (
                  <p className="text-xs text-[#65676B] text-center py-8">
                    Say hello to {selectedPeer.first_name}! Send a text, voice message, photo, video, or music.
                  </p>
                ) : (
                  messages.map((m) => {
                    const mine = m.sender_id === currentUser.id;
                    const bigEmoji = !m.media_url && isOnlyEmojis(m.body);
                    const senderName = mine ? currentUser.full_name : selectedPeer.full_name;
                    const senderAvatar = mine ? currentUser.avatar_url : selectedPeer.avatar_url;
                    const isVoiceOnly =
                      m.media_type === 'audio' && m.media_url && isVoiceMessage(m.media_name) && !m.body;
                    if (isVoiceOnly) {
                      return (
                        <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                          <VoiceMessageBubble
                            id={m.id}
                            src={resolveMediaUrl(m.media_url!)}
                            mine={mine}
                            senderName={senderName}
                            senderAvatar={senderAvatar}
                            mediaName={m.media_name}
                            timestamp={formatClockTimestamp(m.created_at)}
                          />
                        </div>
                      );
                    }
                    return (
                      <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[82%] rounded-2xl overflow-hidden ${
                            bigEmoji
                              ? 'bg-transparent px-1 py-0.5'
                              : mine
                              ? 'bg-[#1877F2] text-white px-3 py-2'
                              : 'bg-white text-[#050505] border border-[#E4E6EB] px-3 py-2'
                          }`}
                        >
                          {renderMediaContent(m, mine, senderName, senderAvatar)}
                          {m.body && (
                            <p className={bigEmoji ? 'text-3xl leading-tight' : 'text-sm leading-snug break-words'}>
                              {m.body}
                            </p>
                          )}
                          <p
                            className={`text-[10px] mt-1 ${
                              bigEmoji
                                ? 'text-[#65676B] text-right'
                                : mine
                                ? 'text-white/80'
                                : 'text-[#65676B]'
                            }`}
                          >
                            {formatRelativeTime(m.created_at)}
                          </p>
                        </div>
                      </div>
                    );
                  })
                )}
                <div ref={endRef} />
              </div>

              {isOutgoingPending && (
                <div className="px-4 py-2 border-t border-[#DBEAFE] bg-[#EFF6FF] text-[11px] font-medium text-[#1D4ED8]">
                  Friend request sent — you can send messages now, and {selectedPeer.first_name} can reply once they accept your request.
                </div>
              )}

              {isIncomingPending && selectedFriendship ? (
                <div className="px-4 py-3.5 border-t border-[#E4E6EB] bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#050505] flex items-center gap-1.5">
                      <UserCheck className="w-4 h-4 text-[#1877F2] shrink-0" />
                      Friend request pending
                    </p>
                    <p className="text-xs text-[#65676B] mt-0.5">
                      Accept {selectedPeer.first_name}&apos;s friend request before you can reply to their messages.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={respondingFriend}
                      onClick={() =>
                        handleRespondPending(selectedFriendship.id, 'accept', selectedPeer.first_name)
                      }
                      className="min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-bold"
                    >
                      {respondingFriend ? 'Accepting...' : 'Accept & Reply'}
                    </button>
                    <button
                      type="button"
                      disabled={respondingFriend}
                      onClick={() =>
                        handleRespondPending(selectedFriendship.id, 'decline', selectedPeer.first_name)
                      }
                      className="min-h-[38px] px-3 rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] disabled:opacity-60 text-[#050505] text-xs font-bold"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ) : (
                renderComposer()
              )}
            </>
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-6 text-center gap-2 text-sm text-[#65676B]">
              <p>Select a friend or group chat to start messaging, sending voice notes, or calling.</p>
              <button
                type="button"
                onClick={() => setShowCreateGroup(true)}
                className="min-h-[38px] px-4 rounded-full bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <Users className="w-4 h-4" />
                Create Group Chat
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Create WhatsApp-Style Group Chat Modal */}
      {showCreateGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowCreateGroup(false)}
        >
          <form
            onSubmit={handleCreateGroup}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6EB] shadow-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#050505]">Create Group Chat</h3>
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Group name (e.g. Family, Football Squad)"
                className="w-full min-h-[42px] px-3.5 rounded-xl border border-[#CED0D4] text-sm focus:border-[#1877F2] focus:outline-none"
              />
              <label className="min-h-[38px] px-3 rounded-xl border border-[#CED0D4] hover:bg-[#F0F2F5] text-xs font-semibold text-[#050505] inline-flex items-center gap-2 cursor-pointer">
                <ImageIcon className="w-4 h-4 text-[#1877F2]" />
                {newGroupAvatarFile ? newGroupAvatarFile.name : 'Optional group photo'}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    setNewGroupAvatarFile(e.target.files?.[0] || null);
                    e.target.value = '';
                  }}
                />
              </label>

              <div>
                <p className="text-xs font-bold text-[#050505] mb-2">
                  Select friends ({newGroupMemberIds.length} selected)
                </p>
                <div className="max-h-52 overflow-y-auto border border-[#E4E6EB] rounded-xl divide-y divide-[#F0F2F5]">
                  {friends.length === 0 ? (
                    <p className="p-4 text-xs text-[#65676B] text-center">
                      Add friends first to invite them into a group chat.
                    </p>
                  ) : (
                    friends.map((f) => {
                      const checked = newGroupMemberIds.includes(f.id);
                      return (
                        <label
                          key={f.id}
                          className="px-3 py-2.5 flex items-center gap-2.5 hover:bg-[#F8FAFC] cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() =>
                              setNewGroupMemberIds((prev) =>
                                prev.includes(f.id)
                                  ? prev.filter((id) => id !== f.id)
                                  : [...prev, f.id]
                              )
                            }
                            className="w-4 h-4 accent-[#1877F2]"
                          />
                          <Avatar name={f.full_name} src={f.avatar_url} size="sm" />
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#050505] truncate">{f.full_name}</p>
                            <p className="text-[11px] text-[#65676B] truncate">@{f.username}</p>
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateGroup(false)}
                className="min-h-[40px] px-4 rounded-xl bg-[#E4E6EB] text-[#050505] text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingGroup || !newGroupName.trim() || newGroupMemberIds.length === 0}
                className="min-h-[40px] px-5 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-bold"
              >
                {creatingGroup ? 'Creating...' : 'Create Group'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Members Modal */}
      {showAddMembers && selectedGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowAddMembers(false)}
        >
          <form
            onSubmit={handleAddMembers}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6EB] shadow-xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#050505]">Add Friends to {selectedGroup.name}</h3>
              <button
                type="button"
                onClick={() => setShowAddMembers(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-56 overflow-y-auto border border-[#E4E6EB] rounded-xl divide-y divide-[#F0F2F5]">
              {friends.filter((f) => !selectedGroup.member_ids.includes(f.id)).length === 0 ? (
                <p className="p-4 text-xs text-[#65676B] text-center">
                  All your friends are already in this group.
                </p>
              ) : (
                friends
                  .filter((f) => !selectedGroup.member_ids.includes(f.id))
                  .map((f) => (
                    <label
                      key={f.id}
                      className="px-3 py-2.5 flex items-center gap-2.5 hover:bg-[#F8FAFC] cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        checked={addMemberIds.includes(f.id)}
                        onChange={() =>
                          setAddMemberIds((prev) =>
                            prev.includes(f.id) ? prev.filter((id) => id !== f.id) : [...prev, f.id]
                          )
                        }
                        className="w-4 h-4 accent-[#1877F2]"
                      />
                      <Avatar name={f.full_name} src={f.avatar_url} size="sm" />
                      <span className="text-xs font-bold text-[#050505] truncate">{f.full_name}</span>
                    </label>
                  ))
              )}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddMembers(false)}
                className="min-h-[38px] px-4 rounded-xl bg-[#E4E6EB] text-[#050505] text-xs font-bold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={addingMembers || addMemberIds.length === 0}
                className="min-h-[38px] px-4 rounded-xl bg-[#1877F2] disabled:opacity-50 text-white text-xs font-bold"
              >
                {addingMembers ? 'Adding...' : 'Add Selected'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Group Info & Management Modal */}
      {showGroupInfo && selectedGroup && (
        <div
          className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
          onClick={() => setShowGroupInfo(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E4E6EB] shadow-xl p-5 space-y-4 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[#050505]">Group Info & Settings</h3>
              <button
                type="button"
                onClick={() => setShowGroupInfo(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Group Icon + Change Icon */}
            <div className="flex flex-col items-center gap-2.5">
              <div className="relative">
                {selectedGroup.avatar_url ? (
                  <img
                    src={resolveMediaUrl(selectedGroup.avatar_url)}
                    alt={selectedGroup.name}
                    className="w-20 h-20 rounded-full object-cover border-2 border-[#E4E6EB]"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-[#DCFCE7] text-[#15803D] flex items-center justify-center border-2 border-[#BBF7D0]">
                    <Users className="w-9 h-9" />
                  </div>
                )}
                {isGroupCreator && (
                  <label
                    className="absolute bottom-0 right-0 w-8 h-8 rounded-full bg-[#1877F2] hover:bg-[#166FE5] text-white flex items-center justify-center cursor-pointer shadow border-2 border-white"
                    title="Change group icon"
                  >
                    {uploadingGroupIcon ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingGroupIcon}
                      className="hidden"
                      onChange={(e) => {
                        handleChangeGroupIcon(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                )}
              </div>

              {isGroupCreator ? (
                <form onSubmit={handleSaveGroupName} className="w-full flex items-center gap-2">
                  <input
                    type="text"
                    value={editGroupName}
                    onChange={(e) => setEditGroupName(e.target.value)}
                    placeholder="Group name"
                    className="flex-1 min-h-[40px] px-3.5 rounded-xl border border-[#CED0D4] text-sm font-semibold focus:border-[#1877F2] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingGroupInfo || !editGroupName.trim()}
                    className="min-h-[40px] px-4 rounded-xl bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-50 text-white text-xs font-bold shrink-0"
                  >
                    {savingGroupInfo ? 'Saving...' : 'Save'}
                  </button>
                </form>
              ) : (
                <p className="text-base font-bold text-[#050505] text-center">{selectedGroup.name}</p>
              )}
            </div>

            {/* Members Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[#050505]">
                  Members ({selectedGroup.members.length})
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowGroupInfo(false);
                    setShowAddMembers(true);
                  }}
                  className="px-2.5 py-1 rounded-full bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  Add Friends
                </button>
              </div>

              <div className="max-h-56 overflow-y-auto border border-[#E4E6EB] rounded-xl divide-y divide-[#F0F2F5]">
                {selectedGroup.members.map((member) => {
                  const isCreatorMember = member.id === selectedGroup.creator_id;
                  const isSelf = member.id === currentUser.id;
                  return (
                    <div
                      key={member.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setShowGroupInfo(false);
                          onOpenProfile?.(member.id);
                        }}
                        className="flex items-center gap-2.5 min-w-0 text-left"
                      >
                        <Avatar name={member.full_name} src={member.avatar_url} size="sm" />
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#050505] truncate flex items-center gap-1">
                            {member.full_name}
                            {isSelf && <span className="text-[#65676B] font-normal">(You)</span>}
                            {isCreatorMember && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#FEF3C7] text-[#92400E] text-[10px] font-bold">
                                <Crown className="w-2.5 h-2.5" />
                                Admin
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] text-[#65676B] truncate">@{member.username}</p>
                        </div>
                      </button>

                      {isGroupCreator && !isSelf && (
                        <button
                          type="button"
                          disabled={removingMemberId === member.id}
                          onClick={() => handleRemoveMember(member.id, member.full_name)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#FEE2E2] hover:bg-[#FECACA] text-[#B91C1C] text-[11px] font-bold inline-flex items-center gap-1 shrink-0 disabled:opacity-50"
                          title={`Remove ${member.full_name}`}
                        >
                          <UserMinus className="w-3.5 h-3.5" />
                          {removingMemberId === member.id ? '...' : 'Remove'}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Leave / Delete Controls */}
            <div className="pt-2 border-t border-[#E4E6EB] flex flex-col gap-2">
              <button
                type="button"
                onClick={() => handleLeaveGroup(selectedGroup)}
                className="w-full min-h-[40px] rounded-xl bg-[#F0F2F5] hover:bg-[#E4E6EB] text-[#050505] text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <LogOut className="w-4 h-4" />
                Leave Group
              </button>

              {isGroupCreator && !confirmDeleteGroup && (
                <button
                  type="button"
                  onClick={() => setConfirmDeleteGroup(true)}
                  className="w-full min-h-[40px] rounded-xl bg-[#FEF2F2] hover:bg-[#FEE2E2] text-[#DC2626] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Trash2 className="w-4 h-4" />
                  Delete Group
                </button>
              )}

              {isGroupCreator && confirmDeleteGroup && (
                <div className="p-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                  <p className="text-xs font-semibold text-[#991B1B] text-center">
                    Permanently delete &ldquo;{selectedGroup.name}&rdquo; for all members?
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteGroup(false)}
                      className="flex-1 min-h-[36px] rounded-lg bg-white border border-[#E4E6EB] text-[#050505] text-xs font-bold"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={deletingGroup}
                      onClick={handleDeleteGroup}
                      className="flex-1 min-h-[36px] rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-white text-xs font-bold disabled:opacity-50"
                    >
                      {deletingGroup ? 'Deleting...' : 'Confirm Delete'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen photo & video viewer */}
      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-center p-4"
          onClick={() => setLightboxMedia(null)}
        >
          <div
            className="absolute top-4 right-4 flex items-center gap-2 z-10"
            onClick={(e) => e.stopPropagation()}
          >
            <a
              href={lightboxMedia.url}
              download={
                lightboxMedia.name ||
                (lightboxMedia.kind === 'video' ? 'chat-video.mp4' : 'chat-photo.jpg')
              }
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
              aria-label="Download media"
            >
              <Download className="w-5 h-5" />
            </a>
            <button
              type="button"
              className="w-10 h-10 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center"
              onClick={() => setLightboxMedia(null)}
              aria-label="Close media preview"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
          <div
            className="max-h-[90vh] max-w-full flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
          >
            {lightboxMedia.kind === 'video' ? (
              <video
                src={lightboxMedia.url}
                controls
                autoPlay
                playsInline
                className="max-h-[88vh] max-w-full rounded-xl bg-black"
              />
            ) : (
              <img
                src={lightboxMedia.url}
                alt={lightboxMedia.name || 'Full view'}
                className="max-h-[88vh] max-w-full rounded-xl object-contain"
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
