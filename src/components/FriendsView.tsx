import { useState } from 'react';
import { UserPlus, Copy, Users, MessageCircle, Search, UserCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { Friendship, Profile, ReferralItem } from '../types/hash3';
import { Avatar } from './Avatar';

interface FriendsViewProps {
  currentUser: Profile;
  users: Profile[];
  friendships: Friendship[];
  referrals: ReferralItem[];
  onRefresh: () => void;
  onNotify: (msg: string) => void;
  onOpenChat: (peerId: string) => void;
  onOpenProfile?: (userId: string) => void;
}

export function FriendsView({
  currentUser,
  users,
  friendships,
  referrals,
  onRefresh,
  onNotify,
  onOpenChat,
  onOpenProfile,
}: FriendsViewProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const inviteLink = `${window.location.origin}/?ref=${encodeURIComponent(currentUser.referral_code)}`;

  async function copyInvite() {
    await navigator.clipboard?.writeText(inviteLink).catch(() => {});
    onNotify('Referral invite link copied.');
  }

  async function sendRequest(targetId: string) {
    setBusyId(targetId);
    try {
      await apiFetch('/api/friends/request', {
        method: 'POST',
        body: JSON.stringify({ target_id: targetId }),
      });
      onNotify('Friend request sent.');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to send request.');
    } finally {
      setBusyId(null);
    }
  }

  async function respond(friendshipId: string, action: 'accept' | 'decline', name?: string) {
    setBusyId(friendshipId);
    try {
      await apiFetch(`/api/friends/${friendshipId}/respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      onNotify(
        action === 'accept'
          ? `Accepted! You and ${name || 'your friend'} are now friends, and ${name || 'they'} gained +1 follower.`
          : 'Friend request declined.'
      );
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to respond.');
    } finally {
      setBusyId(null);
    }
  }

  async function cancelRequest(friendshipId: string) {
    setBusyId(friendshipId);
    try {
      await apiFetch(`/api/friends/${friendshipId}/cancel`, {
        method: 'POST',
      });
      onNotify('Friend request cancelled.');
      onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to cancel request.');
    } finally {
      setBusyId(null);
    }
  }

  function getStatus(otherId: string): Friendship | undefined {
    return friendships.find(
      (f) =>
        (f.requester_id === currentUser.id && f.addressee_id === otherId) ||
        (f.requester_id === otherId && f.addressee_id === currentUser.id)
    );
  }

  const pendingIncoming = friendships.filter(
    (f) => f.addressee_id === currentUser.id && f.status === 'pending'
  );

  const acceptedFriendIds = new Set<string>();
  friendships.forEach((f) => {
    if (f.status === 'accepted') {
      acceptedFriendIds.add(f.requester_id === currentUser.id ? f.addressee_id : f.requester_id);
    }
  });

  const myFriends = users.filter((u) => acceptedFriendIds.has(u.id));
  const cleanQ = query.trim().toLowerCase();
  const peopleYouMayKnow = users
    .filter((u) => !acceptedFriendIds.has(u.id))
    .filter(
      (u) =>
        !cleanQ ||
        u.full_name.toLowerCase().includes(cleanQ) ||
        u.username.toLowerCase().includes(cleanQ)
    );

  return (
    <div className="space-y-4">
      {/* 1. Incoming Friend Requests — Accept / Decline */}
      <section className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-5">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <div className="flex items-center gap-2">
            <h3 className="text-base font-bold text-[#050505]">Friend Requests</h3>
            {pendingIncoming.length > 0 && (
              <span className="text-sm font-bold text-[#DC2626] tabular-nums">
                {pendingIncoming.length}
              </span>
            )}
          </div>
          {myFriends.length > 0 && (
            <span className="text-xs font-medium text-[#65676B] tabular-nums">
              {myFriends.length} {myFriends.length === 1 ? 'friend' : 'friends'}
            </span>
          )}
        </div>
        <p className="text-[11px] text-[#65676B] mb-3">
          When you accept a request, you become friends and the sender gets +1 follower.
        </p>

        {pendingIncoming.length === 0 ? (
          <p className="text-xs text-[#65676B] py-2">
            No pending friend requests right now. When someone sends you a request, it will appear here to accept.
          </p>
        ) : (
          <div className="divide-y divide-[#E4E6EB]">
            {pendingIncoming.map((req) => {
              const requester = users.find((u) => u.id === req.requester_id);
              const reqName = requester?.full_name || req.requester_name || 'Hash3 Member';
              const reqUsername = requester?.username || req.requester_username || 'member';
              const reqAvatar = requester?.avatar_url ?? req.requester_avatar ?? '';
              const reqFollowers = requester?.followers_count ?? req.requester_followers ?? 0;
              const reqFirstName = requester?.first_name || reqName.split(/\s+/)[0] || reqName;
              return (
                <div key={req.id} className="py-3 flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenProfile?.(req.requester_id)}
                    className="shrink-0"
                  >
                    <Avatar name={reqName} src={reqAvatar} size="md" />
                  </button>
                  <div className="flex-1 min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenProfile?.(req.requester_id)}
                      className="text-left block w-full"
                    >
                      <p className="text-sm font-bold text-[#050505] truncate hover:underline">
                        {reqName}
                      </p>
                      <p className="text-xs text-[#65676B] truncate tabular-nums">
                        @{reqUsername} · {reqFollowers} followers
                      </p>
                    </button>
                    <div className="mt-2 flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => respond(req.id, 'accept', reqFirstName)}
                        className="flex-1 sm:flex-none min-h-[38px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] disabled:opacity-60 text-white text-xs font-bold"
                      >
                        {busyId === req.id ? 'Accepting...' : 'Accept'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChat(req.requester_id)}
                        className="min-h-[38px] px-3 rounded-lg bg-[#E7F3FF] hover:bg-[#DBEAFE] text-[#1877F2] text-xs font-bold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Messages
                      </button>
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={() => respond(req.id, 'decline')}
                        className="flex-1 sm:flex-none min-h-[38px] px-4 rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] disabled:opacity-60 text-[#050505] text-xs font-bold"
                      >
                        Decline
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. People You May Know */}
      <section className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
          <h3 className="text-base font-bold text-[#050505]">People You May Know</h3>
          <div className="relative w-full sm:w-56">
            <Search className="w-4 h-4 text-[#65676B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people..."
              className="w-full min-h-[38px] pl-9 pr-3 rounded-full bg-[#F0F2F5] text-xs text-[#050505] focus:outline-none focus:ring-2 focus:ring-[#1877F2]/30"
            />
          </div>
        </div>

        {peopleYouMayKnow.length === 0 ? (
          <div className="py-6 text-center text-sm text-[#65676B]">
            <Users className="w-7 h-7 text-[#1877F2] mx-auto mb-1.5" />
            {cleanQ
              ? 'No matching people found.'
              : 'You are connected with everyone here! Share your link to invite more friends.'}
          </div>
        ) : (
          <div className="divide-y divide-[#E4E6EB]">
            {peopleYouMayKnow.map((u) => {
              const fs = getStatus(u.id);
              const isIncoming = fs?.status === 'pending' && fs.addressee_id === currentUser.id;
              const isOutgoing = fs?.status === 'pending' && fs.requester_id === currentUser.id;

              return (
                <div key={u.id} className="py-3 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenProfile?.(u.id)}
                    className="flex items-center gap-3 min-w-0 text-left flex-1"
                  >
                    <Avatar name={u.full_name} src={u.avatar_url} size="md" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#050505] truncate hover:underline">
                        {u.full_name}
                      </p>
                      <p className="text-xs text-[#65676B] truncate tabular-nums">
                        @{u.username} · {u.followers_count} followers
                      </p>
                    </div>
                  </button>

                  {isIncoming && fs ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyId === fs.id}
                        onClick={() => respond(fs.id, 'accept', u.first_name)}
                        className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] text-white text-xs font-bold"
                      >
                        Accept
                      </button>
                      <button
                        type="button"
                        disabled={busyId === fs.id}
                        onClick={() => respond(fs.id, 'decline')}
                        className="min-h-[36px] px-2.5 rounded-lg bg-[#E4E6EB] text-[#050505] text-xs font-bold"
                      >
                        Decline
                      </button>
                    </div>
                  ) : isOutgoing && fs ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenChat(u.id)}
                        className="min-h-[36px] px-3 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1"
                      >
                        <MessageCircle className="w-3.5 h-3.5" />
                        Message
                      </button>
                      <button
                        type="button"
                        disabled={busyId === fs.id}
                        onClick={() => cancelRequest(fs.id)}
                        className="min-h-[36px] px-3 rounded-lg bg-[#E4E6EB] hover:bg-[#D8DADF] text-[#050505] text-xs font-semibold shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={busyId === u.id}
                      onClick={() => sendRequest(u.id)}
                      className="min-h-[36px] px-3.5 rounded-lg bg-[#E7F3FF] text-[#1877F2] hover:bg-[#DBEAFE] text-xs font-bold flex items-center gap-1.5 shrink-0"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      Add Friend
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Confirmed Friends — ready to chat */}
      {myFriends.length > 0 && (
        <section className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-5">
          <div className="flex items-center gap-2 mb-3">
            <UserCheck className="w-4 h-4 text-[#16A34A]" />
            <h3 className="text-base font-bold text-[#050505]">Your Friends</h3>
            <span className="text-xs font-semibold text-[#65676B] tabular-nums">
              ({myFriends.length})
            </span>
          </div>
          <div className="divide-y divide-[#E4E6EB]">
            {myFriends.map((friend) => (
              <div key={friend.id} className="py-2.5 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenProfile?.(friend.id)}
                  className="flex items-center gap-3 min-w-0 text-left flex-1"
                >
                  <Avatar name={friend.full_name} src={friend.avatar_url} size="md" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#050505] truncate hover:underline">
                      {friend.full_name}
                    </p>
                    <p className="text-xs text-[#65676B] truncate">@{friend.username}</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenChat(friend.id)}
                  className="min-h-[36px] px-3.5 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  Message
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Referral Invite Card */}
      <section className="bg-white rounded-xl border border-[#E4E6EB] p-4 sm:p-5">
        <h3 className="text-sm font-bold text-[#050505]">Invite Friends &amp; Earn 30%</h3>
        <p className="mt-1 text-xs text-[#65676B]">
          When someone registers with your link, you gain +1 follower immediately and earn 30% commission on their verified earnings.
        </p>
        <div className="mt-3 flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            readOnly
            value={inviteLink}
            className="flex-1 min-h-[40px] px-3 rounded-lg bg-[#F0F2F5] border border-[#E4E6EB] text-xs font-mono text-[#050505]"
          />
          <button
            type="button"
            onClick={copyInvite}
            className="min-h-[40px] px-4 rounded-lg bg-[#1877F2] hover:bg-[#166FE5] text-white text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap"
          >
            <Copy className="w-4 h-4" />
            Copy Link
          </button>
        </div>

        <div className="mt-3 pt-3 border-t border-[#E4E6EB] text-xs text-[#65676B] tabular-nums">
          Code: <span className="font-mono font-semibold text-[#050505]">{currentUser.referral_code}</span> · {referrals.length} referrals · {referrals.reduce((a, r) => a + r.follower_credit_given, 0)} follower credits · ${referrals.reduce((a, r) => a + r.total_commission_usd, 0).toFixed(2)} commission
        </div>
      </section>
    </div>
  );
}
