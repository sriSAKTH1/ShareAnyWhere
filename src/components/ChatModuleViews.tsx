import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowRight,
  Compass,
  EyeOff,
  Lock,
  MapPin,
  MessageSquare,
  Paperclip,
  Search,
  Send,
  Smile,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { useShareFlow } from '../context/ShareFlowContext';
import { saveReceivedFile } from '../services/webrtcManager';
import { formatBytes, formatCountdown, formatTimeShort } from '../utils/formatters';
import { formatApproximateDistanceKm } from '../utils/geolocation';
import { QrCodeDisplay } from './QrCodeTools';

const QUICK_EMOJIS = ['👋', '👍', '🔒', '⚡', '📁', '✅', '🚀', '🙏'];

export function IncomingChatRequestsBanner() {
  const { incomingChatRequests, respondToChatRequest } = useShareFlow();
  if (incomingChatRequests.length === 0) return null;

  return (
    <div role="region" aria-label="Incoming chat requests" className="space-y-3">
      {incomingChatRequests.map((req) => (
        <div
          key={req.requestId}
          className="rounded-xl border border-teal-500/40 bg-teal-500/5 p-4 flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <div className="text-xs font-medium text-teal-600 dark:text-teal-400">
              Incoming Encrypted Chat Request
            </div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {req.fromAlias} <span className="text-xs font-mono text-slate-500">({req.fromPeerId})</span> wants to open a direct E2EE chat
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => respondToChatRequest(req, true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
            >
              <UserCheck className="w-3.5 h-3.5" />
              <span>Accept & Open DataChannel</span>
            </button>
            <button
              type="button"
              onClick={() => respondToChatRequest(req, false)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
            >
              Decline
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function ChatHubView() {
  const {
    navigate,
    onlinePeers,
    nearbyPeers,
    nearbyOptedIn,
    enableNearbyVisibility,
    disableNearbyVisibility,
    activePrivatePeer,
    setActivePrivatePeer,
    activeChatRoom,
    createRoom,
    requestJoinRoom,
    resolveRoomJoinRequest,
    removeRoomParticipant,
    closeRoom,
    sendChatConnectionRequest,
    messages,
    typingPeers,
    sendPrivateMessage,
    sendGroupRoomMessage,
    notifyTyping,
    peerId,
    alias,
  } = useShareFlow();

  const [sidebarTab, setSidebarTab] = useState<'online' | 'group' | 'nearby'>(
    activeChatRoom ? 'group' : 'online'
  );
  const [activeChatMode, setActiveChatMode] = useState<'private' | 'group'>(
    activeChatRoom ? 'group' : 'private'
  );
  const [peerSearch, setPeerSearch] = useState('');
  const [roomNameInput, setRoomNameInput] = useState(`${alias}'s Chat Room`);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [showEmojis, setShowEmojis] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeChatRoom) {
      setActiveChatMode('group');
    } else if (activePrivatePeer) {
      setActiveChatMode('private');
    }
  }, [activeChatRoom, activePrivatePeer]);

  const otherOnlinePeers = useMemo(
    () =>
      onlinePeers.filter(
        (p) =>
          p.peerId !== peerId &&
          (!peerSearch.trim() ||
            p.alias.toLowerCase().includes(peerSearch.trim().toLowerCase()) ||
            p.peerId.toLowerCase().includes(peerSearch.trim().toLowerCase()))
      ),
    [onlinePeers, peerId, peerSearch]
  );

  const activeMessages = useMemo(() => {
    if (activeChatMode === 'group' && activeChatRoom) {
      return messages.filter((m) => m.contextId === activeChatRoom.roomId);
    }
    if (activePrivatePeer) {
      return messages.filter((m) => !m.contextId && m.peerId === activePrivatePeer.peerId);
    }
    return [];
  }, [activeChatMode, activeChatRoom, activePrivatePeer, messages]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeMessages.length]);

  const handleRequestPeerChat = async (targetPeerId: string, targetAlias: string) => {
    setStatusFeedback(null);
    setActivePrivatePeer({ peerId: targetPeerId, alias: targetAlias });
    setActiveChatMode('private');
    const res = await sendChatConnectionRequest(targetPeerId, targetAlias);
    if (res.ok) {
      setStatusFeedback(`Encrypted chat request sent to ${targetAlias}.`);
    } else {
      setStatusFeedback(res.error || 'Could not send chat request.');
    }
  };

  const handleCreateGroupRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusFeedback(null);
    const res = await createRoom('chat', roomNameInput.trim() || 'Encrypted Room');
    if (res.ok) {
      setActiveChatMode('group');
      setStatusFeedback('Encrypted 5-peer group chat room created.');
    } else {
      setStatusFeedback(res.error || 'Could not create group room.');
    }
  };

  const handleJoinGroupRoom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!joinCodeInput.trim()) return;
    setStatusFeedback(null);
    const res = await requestJoinRoom(joinCodeInput.trim(), 'chat');
    if (res.ok) {
      setActiveChatMode('group');
      setJoinCodeInput('');
      setStatusFeedback('Join request sent to room owner for approval.');
    } else {
      setStatusFeedback(res.error || 'Could not join group room.');
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() && !attachedFile) return;
    const textToSend = draft.trim() || (attachedFile ? `Shared file: ${attachedFile.name}` : '');
    const fileToSend = attachedFile || undefined;
    setDraft('');
    setAttachedFile(null);

    if (activeChatMode === 'group' && activeChatRoom) {
      notifyTyping(false, true);
      await sendGroupRoomMessage(textToSend, fileToSend);
    } else if (activePrivatePeer) {
      notifyTyping(false, false);
      await sendPrivateMessage(textToSend, fileToSend);
    }
  };

  const canSendMessages =
    (activeChatMode === 'group' && Boolean(activeChatRoom)) ||
    (activeChatMode === 'private' && Boolean(activePrivatePeer));

  const isRemoteTyping =
    activeChatMode === 'private' && activePrivatePeer
      ? Boolean(typingPeers[activePrivatePeer.peerId])
      : activeChatMode === 'group' && activeChatRoom
      ? activeChatRoom.participants.some((p) => p.peerId !== peerId && typingPeers[p.peerId])
      : false;

  const isRoomOwner = activeChatRoom ? activeChatRoom.ownerPeerId === peerId : false;

  return (
    <div className="space-y-4">
      <IncomingChatRequestsBanner />

      {statusFeedback && (
        <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] px-4 py-2.5 flex items-center justify-between text-xs text-[#37352F] dark:text-[#E3E2E0]">
          <span>{statusFeedback}</span>
          <button
            type="button"
            onClick={() => setStatusFeedback(null)}
            className="text-[#787774] hover:text-[#37352F] dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full-Page Split-Pane Notion Chat Application */}
      <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] overflow-hidden flex flex-col lg:flex-row min-h-[680px]">
        {/* Left Sidebar: Peers, Group Rooms & Nearby Discovery */}
        <aside className="w-full lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#1C1C1C] flex flex-col">
          {/* Sidebar Header */}
          <div className="p-4 border-b border-[#E3E2DE] dark:border-[#2F2F2F] space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageSquare className="w-4 h-4 text-[#37352F] dark:text-white" />
                <span className="text-sm font-bold text-[#37352F] dark:text-white">
                  CHAT
                </span>
              </div>
              <span className="text-[11px] text-[#787774] dark:text-[#9B9A97]">
                End-to-End Encrypted
              </span>
            </div>

            {/* 3-Tab Directory Switcher */}
            <div className="grid grid-cols-3 gap-1 p-1 rounded-md bg-[#E9E9E7] dark:bg-[#252525] text-xs font-medium">
              <button
                type="button"
                onClick={() => setSidebarTab('online')}
                className={`py-1.5 px-2 rounded text-center transition-colors whitespace-nowrap ${
                  sidebarTab === 'online'
                    ? 'bg-white dark:bg-[#2F2F2F] text-[#37352F] dark:text-white font-semibold shadow-xs'
                    : 'text-[#787774] dark:text-[#9B9A97]'
                }`}
              >
                Online ({otherOnlinePeers.length})
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('group')}
                className={`py-1.5 px-2 rounded text-center transition-colors whitespace-nowrap ${
                  sidebarTab === 'group'
                    ? 'bg-white dark:bg-[#2F2F2F] text-[#37352F] dark:text-white font-semibold shadow-xs'
                    : 'text-[#787774] dark:text-[#9B9A97]'
                }`}
              >
                Group {activeChatRoom ? `(${activeChatRoom.participants.length}/5)` : ''}
              </button>
              <button
                type="button"
                onClick={() => setSidebarTab('nearby')}
                className={`py-1.5 px-2 rounded text-center transition-colors whitespace-nowrap ${
                  sidebarTab === 'nearby'
                    ? 'bg-white dark:bg-[#2F2F2F] text-[#37352F] dark:text-white font-semibold shadow-xs'
                    : 'text-[#787774] dark:text-[#9B9A97]'
                }`}
              >
                Nearby ({nearbyPeers.length})
              </button>
            </div>
          </div>

          {/* Sidebar Body */}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {sidebarTab === 'online' && (
              <>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#787774] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={peerSearch}
                    onChange={(e) => setPeerSearch(e.target.value)}
                    placeholder="Search online peers..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#37352F] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#37352F]"
                  />
                </div>

                {otherOnlinePeers.length === 0 ? (
                  <div className="p-4 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-xs text-[#787774] dark:text-[#9B9A97] space-y-2">
                    <div className="font-semibold text-[#37352F] dark:text-white">
                      No other peers online yet
                    </div>
                    <p>
                      Open ShareAnyWhere in another browser tab or device to see live peers appear here automatically, or switch to the Group tab to create a 5-peer room with a 6-digit code & QR.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {otherOnlinePeers.map((peer) => {
                      const isSelected =
                        activeChatMode === 'private' &&
                        activePrivatePeer?.peerId === peer.peerId;
                      return (
                        <div
                          key={peer.peerId}
                          className={`p-3 rounded-md border transition-colors ${
                            isSelected
                              ? 'border-[#37352F] dark:border-white bg-white dark:bg-[#252525]'
                              : 'border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-xs font-semibold text-[#37352F] dark:text-white truncate">
                                {peer.alias}
                              </div>
                              <div className="text-[11px] text-[#787774] dark:text-[#9B9A97] truncate">
                                {peer.statusNote || 'Ready for E2EE chat'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleRequestPeerChat(peer.peerId, peer.alias)}
                              className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90 whitespace-nowrap shrink-0"
                            >
                              {isSelected ? 'Connect' : 'Chat'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}

            {sidebarTab === 'group' && (
              <div className="space-y-3 text-xs">
                {!activeChatRoom ? (
                  <>
                    <form
                      onSubmit={handleCreateGroupRoom}
                      className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] space-y-2.5"
                    >
                      <div className="font-semibold text-[#37352F] dark:text-white">
                        Create 5-Peer Group Room
                      </div>
                      <input
                        type="text"
                        value={roomNameInput}
                        onChange={(e) => setRoomNameInput(e.target.value)}
                        maxLength={40}
                        placeholder="Room name..."
                        className="w-full px-2.5 py-1.5 text-xs rounded border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#191919] text-[#37352F] dark:text-white"
                      />
                      <button
                        type="submit"
                        className="w-full py-1.5 px-3 rounded bg-[#37352F] text-white dark:bg-[#2383E2] font-semibold hover:opacity-90"
                      >
                        Create Group Room
                      </button>
                    </form>

                    <form
                      onSubmit={handleJoinGroupRoom}
                      className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] space-y-2.5"
                    >
                      <div className="font-semibold text-[#37352F] dark:text-white">
                        Join Existing Group by 6-Character Code
                      </div>
                      <input
                        type="text"
                        value={joinCodeInput}
                        onChange={(e) =>
                          setJoinCodeInput(
                            e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8)
                          )
                        }
                        placeholder="6-char room code (e.g. K7M9P2)"
                        className="w-full px-2.5 py-1.5 text-xs font-mono uppercase rounded border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#191919] text-[#37352F] dark:text-white"
                      />
                      <button
                        type="submit"
                        disabled={joinCodeInput.trim().length < 6}
                        className="w-full py-1.5 px-3 rounded border border-[#E3E2DE] dark:border-[#2F2F2F] font-semibold text-[#37352F] dark:text-white hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A] disabled:opacity-40"
                      >
                        Request to Join Room
                      </button>
                    </form>
                  </>
                ) : (
                  <div className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-bold text-[#37352F] dark:text-white">
                          {activeChatRoom.roomName}
                        </div>
                        <div className="font-mono text-[11px] text-[#787774] tabular-nums">
                          Code: {activeChatRoom.code} · {activeChatRoom.participants.length}/5 peers
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveChatMode('group')}
                        className="px-2 py-1 rounded bg-[#37352F] text-white text-[11px] font-semibold"
                      >
                        Active
                      </button>
                    </div>

                    <QrCodeDisplay
                      value={`${window.location.origin}/connect/${activeChatRoom.code}`}
                      codeDisplay={activeChatRoom.code}
                      label="Group Room QR Invite"
                    />

                    {/* Pending Join Requests (Owner only) */}
                    {isRoomOwner && activeChatRoom.pendingRequests.length > 0 && (
                      <div className="pt-2 border-t border-[#E3E2DE] dark:border-[#2F2F2F] space-y-2">
                        <div className="font-semibold text-amber-600 dark:text-amber-400">
                          Pending Approvals ({activeChatRoom.pendingRequests.length})
                        </div>
                        {activeChatRoom.pendingRequests.map((req) => (
                          <div
                            key={req.peerId}
                            className="flex items-center justify-between gap-2 p-2 rounded bg-[#F7F6F3] dark:bg-[#191919]"
                          >
                            <span className="truncate font-medium">{req.alias}</span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  resolveRoomJoinRequest(activeChatRoom.roomId, req.peerId, true)
                                }
                                className="px-2 py-0.5 rounded bg-teal-600 text-white text-[11px]"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  resolveRoomJoinRequest(activeChatRoom.roomId, req.peerId, false)
                                }
                                className="px-2 py-0.5 rounded border border-[#E3E2DE] text-[11px]"
                              >
                                Deny
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Participants List */}
                    <div className="pt-2 border-t border-[#E3E2DE] dark:border-[#2F2F2F] space-y-1.5">
                      <div className="font-semibold text-[#787774]">Participants</div>
                      {activeChatRoom.participants.map((p) => (
                        <div key={p.peerId} className="flex items-center justify-between py-1">
                          <span className="truncate">
                            {p.alias} {p.peerId === peerId ? '(You)' : ''}
                          </span>
                          {isRoomOwner && p.peerId !== peerId && (
                            <button
                              type="button"
                              onClick={() =>
                                removeRoomParticipant(activeChatRoom.roomId, p.peerId)
                              }
                              className="text-[11px] text-red-600 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => closeRoom(activeChatRoom.roomId)}
                      className="w-full py-1.5 px-3 rounded border border-red-500/30 text-red-600 dark:text-red-400 font-medium hover:bg-red-500/10"
                    >
                      {isRoomOwner ? 'Close Group Room' : 'Leave Group Room'}
                    </button>
                  </div>
                )}
              </div>
            )}

            {sidebarTab === 'nearby' && (
              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] space-y-2.5">
                  <div className="font-semibold text-[#37352F] dark:text-white">
                    Nearby Discovery (~1.2 km Fuzzed Grid)
                  </div>
                  <p className="text-[#787774] dark:text-[#9B9A97] leading-relaxed">
                    Explicit opt-in required. Exact GPS coordinates are never shared or saved.
                  </p>
                  <div className="flex flex-col gap-1.5">
                    {!nearbyOptedIn ? (
                      <button
                        type="button"
                        onClick={() => enableNearbyVisibility()}
                        className="w-full py-1.5 px-3 rounded bg-[#37352F] text-white dark:bg-[#2383E2] font-semibold"
                      >
                        Enable Nearby Visibility
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => disableNearbyVisibility()}
                        className="w-full py-1.5 px-3 rounded border border-[#E3E2DE] dark:border-[#2F2F2F] font-medium"
                      >
                        Go Invisible
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => navigate('/chat/nearby')}
                      className="w-full py-1.5 px-3 rounded border border-[#E3E2DE] dark:border-[#2F2F2F] font-semibold text-[#37352F] dark:text-white hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A]"
                    >
                      Open Full OpenStreetMap View →
                    </button>
                  </div>
                </div>

                {nearbyPeers.map((peer) => (
                  <div
                    key={peer.peerId}
                    className="p-3 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[#37352F] dark:text-white truncate">
                        {peer.alias}
                      </div>
                      <div className="text-[11px] text-[#787774]">Approx. nearby grid</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRequestPeerChat(peer.peerId, peer.alias)}
                      className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[#37352F] text-white dark:bg-[#2383E2]"
                    >
                      Chat
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* Right Main Canvas: Full-Height Live Encrypted Chat Messenger */}
        <section className="flex-1 flex flex-col min-w-0 bg-white dark:bg-[#202020]">
          {/* Active Conversation Top Bar */}
          <div className="px-5 py-3.5 border-b border-[#E3E2DE] dark:border-[#2F2F2F] flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97]">
                <Lock className="w-3.5 h-3.5" />
                <span>
                  {activeChatMode === 'group' && activeChatRoom
                    ? `Encrypted Group Room · Code ${activeChatRoom.code} (${activeChatRoom.participants.length}/5 peers)`
                    : activePrivatePeer
                    ? `1-on-1 Direct E2EE Chat · Peer ${activePrivatePeer.peerId}`
                    : 'ECDH P-256 + AES-GCM-256 Ephemeral Messenger'}
                </span>
              </div>
              <h2 className="text-base font-bold text-[#37352F] dark:text-white">
                {activeChatMode === 'group' && activeChatRoom
                  ? activeChatRoom.roomName
                  : activePrivatePeer
                  ? activePrivatePeer.alias
                  : 'Select an Online Peer or Create a Group Room to Start Chatting'}
              </h2>
            </div>

            <div className="flex items-center gap-2">
              {activePrivatePeer && (
                <button
                  type="button"
                  onClick={() => setActiveChatMode('private')}
                  className={`px-3 py-1 text-xs font-medium rounded-md border ${
                    activeChatMode === 'private'
                      ? 'bg-[#37352F] text-white border-[#37352F] dark:bg-white dark:text-[#191919]'
                      : 'border-[#E3E2DE] dark:border-[#2F2F2F] text-[#787774]'
                  }`}
                >
                  1-on-1: {activePrivatePeer.alias}
                </button>
              )}
              {activeChatRoom && (
                <button
                  type="button"
                  onClick={() => setActiveChatMode('group')}
                  className={`px-3 py-1 text-xs font-medium rounded-md border ${
                    activeChatMode === 'group'
                      ? 'bg-[#37352F] text-white border-[#37352F] dark:bg-white dark:text-[#191919]'
                      : 'border-[#E3E2DE] dark:border-[#2F2F2F] text-[#787774]'
                  }`}
                >
                  Room: {activeChatRoom.code}
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate('/chat/nearby')}
                className="px-3 py-1 text-xs font-medium rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] text-[#37352F] dark:text-[#E3E2E0] hover:bg-[#F7F6F3] dark:hover:bg-[#2A2A2A]"
              >
                Nearby Map
              </button>
            </div>
          </div>

          {/* Message Stream Area */}
          <div
            role="log"
            aria-live="polite"
            aria-label="Encrypted chat message history"
            className="flex-1 overflow-y-auto p-5 space-y-3 min-h-[420px]"
          >
            {!canSendMessages ? (
              <div className="h-full flex flex-col items-center justify-center text-center max-w-md mx-auto space-y-4 py-12">
                <div className="w-11 h-11 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] flex items-center justify-center text-[#37352F] dark:text-white">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-base font-bold text-[#37352F] dark:text-white">
                    Ready for End-to-End Encrypted Chat
                  </h3>
                  <p className="text-xs text-[#787774] dark:text-[#9B9A97] leading-relaxed">
                    Choose an online peer from the left sidebar to request a 1-on-1 DataChannel, or create an instant 5-peer Group Chat Room with a 6-digit join code and QR invitation.
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSidebarTab('group');
                      createRoom('chat', `${alias}'s Group Room`).then((res) => {
                        if (res.ok) setActiveChatMode('group');
                      });
                    }}
                    className="px-4 py-2 text-xs font-semibold rounded-md bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90"
                  >
                    Create Instant Group Room
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate('/chat/nearby')}
                    className="px-4 py-2 text-xs font-medium rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] text-[#37352F] dark:text-[#E3E2E0] hover:bg-[#F7F6F3] dark:hover:bg-[#2A2A2A]"
                  >
                    Discover Nearby Peers on Map
                  </button>
                </div>
              </div>
            ) : activeMessages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center text-xs text-[#787774] dark:text-[#9B9A97] max-w-md mx-auto py-12">
                Encrypted WebRTC DataChannel session ready. Type a message or attach a file below — messages are encrypted with AES-GCM-256 in browser memory and never stored on the server.
              </div>
            ) : (
              activeMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.direction === 'outgoing' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div
                    className={`max-w-lg rounded-md px-4 py-2.5 text-sm ${
                      msg.direction === 'outgoing'
                        ? 'bg-[#37352F] text-white dark:bg-[#2383E2]'
                        : 'bg-[#F7F6F3] dark:bg-[#252525] border border-[#E3E2DE] dark:border-[#2F2F2F] text-[#37352F] dark:text-white'
                    }`}
                  >
                    {activeChatMode === 'group' && msg.direction === 'incoming' && (
                      <div className="text-[11px] font-semibold opacity-75 mb-0.5">
                        {msg.senderAlias}
                      </div>
                    )}
                    <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                    {msg.attachment && (
                      <div className="mt-2 pt-2 border-t border-current/20 text-xs flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Paperclip className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{msg.attachment.name}</span>
                          <span className="font-mono tabular-nums">
                            ({formatBytes(msg.attachment.size)})
                          </span>
                        </div>
                        {msg.attachment.downloadUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              saveReceivedFile(
                                msg.attachment!.downloadUrl!,
                                msg.attachment!.name
                              )
                            }
                            className="px-2 py-0.5 rounded bg-black/20 hover:bg-black/30 text-[11px] font-semibold underline whitespace-nowrap shrink-0"
                          >
                            Save File
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[#787774] tabular-nums">
                    <span>{formatTimeShort(msg.timestamp)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{msg.encrypted ? 'AES-GCM-256' : 'DTLS'}</span>
                    {msg.direction === 'outgoing' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{msg.deliveryState}</span>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
            {isRemoteTyping && (
              <div className="text-xs text-[#787774] italic">Peer is typing...</div>
            )}
            <div ref={logEndRef} />
          </div>

          {/* Emoji Picker Strip */}
          {showEmojis && (
            <div className="px-4 py-2 border-t border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center gap-2 bg-[#F7F6F3] dark:bg-[#191919]">
              {QUICK_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setDraft((prev) => prev + em)}
                  aria-label={`Insert emoji ${em}`}
                  className="p-1.5 text-base hover:bg-[#E3E2DE] dark:hover:bg-[#2F2F2F] rounded"
                >
                  {em}
                </button>
              ))}
            </div>
          )}

          {/* Staged P2P Attachment Preview */}
          {attachedFile && (
            <div className="px-4 py-2 border-t border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#191919] flex items-center justify-between text-xs">
              <span className="truncate text-[#37352F] dark:text-[#E3E2E0]">
                P2P Attachment ready: <strong>{attachedFile.name}</strong> (
                {formatBytes(attachedFile.size)})
              </span>
              <button
                type="button"
                onClick={() => setAttachedFile(null)}
                aria-label="Remove attached file"
                className="text-[#787774] hover:text-red-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Bottom Message Composer Bar */}
          <form
            onSubmit={handleSendMessage}
            className="p-3.5 border-t border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3]/60 dark:bg-[#191919]/60 flex items-center gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              onChange={(e) => {
                if (e.target.files?.[0]) {
                  setAttachedFile(e.target.files[0]);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => setShowEmojis((prev) => !prev)}
              aria-label="Toggle emoji picker"
              className="p-2 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
            >
              <Smile className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach file for P2P transfer"
              className="p-2 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#787774] hover:text-[#37352F] dark:hover:text-white"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={draft}
              disabled={!canSendMessages}
              onChange={(e) => {
                setDraft(e.target.value);
                notifyTyping(e.target.value.length > 0, activeChatMode === 'group');
              }}
              placeholder={
                canSendMessages
                  ? 'Type an end-to-end encrypted message...'
                  : 'Select an online peer or create a group room on the left to message...'
              }
              className="flex-1 px-3.5 py-2 text-sm rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#37352F] dark:text-white disabled:opacity-50 focus:outline-none focus:ring-1 focus:ring-[#37352F]"
            />
            <button
              type="submit"
              disabled={!canSendMessages || (!draft.trim() && !attachedFile)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  );
}

export function NearbyPeopleView() {
  const {
    nearbyPeers,
    nearbyOptedIn,
    selfNearbyCoords,
    enableNearbyVisibility,
    disableNearbyVisibility,
    purgeSessionAndRotateKeys,
    sendChatConnectionRequest,
    peerId,
  } = useShareFlow();

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);

  const [geoError, setGeoError] = useState<string | null>(null);
  const [requestStatus, setRequestStatus] = useState<string | null>(null);
  const [optingIn, setOptingIn] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // Automatically revert to Invisible Mode if the 5-minute TTL expires locally
  useEffect(() => {
    if (nearbyOptedIn && selfNearbyCoords && now >= selfNearbyCoords.expiresAt) {
      disableNearbyVisibility();
      setRequestStatus('Your 5-minute temporary location expired automatically. You are now in Invisible Mode.');
    }
  }, [disableNearbyVisibility, nearbyOptedIn, now, selfNearbyCoords]);

  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [37.7749, -122.4194],
      zoom: 3,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 14, // Cap zoom to neighborhood level so street-level inspection is impossible
    }).addTo(map);

    const layerGroup = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;
    markersLayerRef.current = layerGroup;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();

    for (const peer of nearbyPeers) {
      if (peer.expiresAt <= now) continue;
      const isSelf = peer.peerId === peerId;
      // Render an approximate 1.2km privacy circle rather than an exact pin
      const circle = L.circle([peer.approxLat, peer.approxLng], {
        radius: 1200,
        color: isSelf ? '#0d9488' : '#0284c7',
        fillColor: isSelf ? '#14b8a6' : '#38bdf8',
        fillOpacity: 0.25,
        weight: 2,
      });

      const distLabel =
        !isSelf && selfNearbyCoords
          ? formatApproximateDistanceKm(
              selfNearbyCoords.approxLat,
              selfNearbyCoords.approxLng,
              peer.approxLat,
              peer.approxLng
            )
          : 'Approximate ~1.2 km zone';

      const popupContainer = document.createElement('div');
      popupContainer.className = 'text-xs space-y-1.5';
      const titleEl = document.createElement('div');
      titleEl.className = 'font-semibold';
      titleEl.textContent = isSelf ? `${peer.alias} (You)` : peer.alias;
      const subEl = document.createElement('div');
      subEl.textContent = distLabel;
      popupContainer.appendChild(titleEl);
      popupContainer.appendChild(subEl);

      if (!isSelf) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = 'Send Chat Request';
        btn.className =
          'mt-1 px-2.5 py-1 rounded bg-teal-600 text-white text-[11px] font-semibold cursor-pointer';
        btn.onclick = () => {
          handleSendRequest(peer.peerId, peer.alias);
          circle.closePopup();
        };
        popupContainer.appendChild(btn);
      }

      circle.bindPopup(popupContainer);
      circle.addTo(layer);
    }

    if (selfNearbyCoords) {
      map.setView([selfNearbyCoords.approxLat, selfNearbyCoords.approxLng], 12);
    }
  }, [nearbyPeers, now, peerId, selfNearbyCoords]);

  const activeNearbyPeers = useMemo(
    () => nearbyPeers.filter((p) => p.expiresAt > now),
    [nearbyPeers, now]
  );

  const filteredNearbyPeers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return activeNearbyPeers;
    return activeNearbyPeers.filter(
      (p) =>
        p.alias.toLowerCase().includes(q) ||
        p.peerId.toLowerCase().includes(q) ||
        (p.statusNote && p.statusNote.toLowerCase().includes(q))
    );
  }, [activeNearbyPeers, searchQuery]);

  const handleOptIn = async () => {
    setGeoError(null);
    setRequestStatus(null);
    setOptingIn(true);
    const res = await enableNearbyVisibility();
    setOptingIn(false);
    if (!res.ok) {
      setGeoError(res.error || 'Could not enable nearby visibility.');
    } else {
      setRequestStatus(
        'Visible in approximate ~1.2 km neighborhood zone. Your coordinates are fuzzed and will auto-expire in 5 minutes.'
      );
    }
  };

  const handleInvisibleMode = async () => {
    setGeoError(null);
    await disableNearbyVisibility();
    setRequestStatus('Switched to Invisible Mode. Your approximate location was deleted from server memory.');
  };

  const handleDisconnectAndPurge = async () => {
    setGeoError(null);
    await purgeSessionAndRotateKeys();
    setRequestStatus(
      'Disconnected and purged temporary session. A fresh ephemeral peer identity was generated in Invisible Mode.'
    );
  };

  const handleRecenter = () => {
    const map = mapInstanceRef.current;
    if (!map) return;
    if (selfNearbyCoords) {
      map.setView([selfNearbyCoords.approxLat, selfNearbyCoords.approxLng], 12);
    } else if (activeNearbyPeers.length > 0) {
      map.setView([activeNearbyPeers[0].approxLat, activeNearbyPeers[0].approxLng], 10);
    } else {
      map.setView([37.7749, -122.4194], 3);
    }
  };

  const handleSendRequest = async (targetPeerId: string, targetAlias: string) => {
    setRequestStatus(null);
    setGeoError(null);
    const res = await sendChatConnectionRequest(targetPeerId, targetAlias);
    if (res.ok) {
      setRequestStatus(`Sent encrypted chat request to ${targetAlias}. Waiting for acceptance...`);
    } else {
      setGeoError(res.error || 'Failed to send chat request.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            CHAT / Nearby Discovery (Leaflet + OpenStreetMap) ·{' '}
            <span className="font-semibold text-teal-600 dark:text-teal-400">
              {nearbyOptedIn ? 'Visible (~1.2 km Grid)' : 'Invisible Mode (Location Hidden)'}
            </span>
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            Nearby Opt-In Peers
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Coordinates are pre-truncated in your browser and fuzzed on the server to a ~1.2 km privacy zone, never logged, and automatically deleted after 5 minutes.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleRecenter}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
          >
            <Compass className="w-3.5 h-3.5" />
            <span>Recenter Map</span>
          </button>

          {!nearbyOptedIn ? (
            <button
              type="button"
              disabled={optingIn}
              onClick={handleOptIn}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>{optingIn ? 'Requesting Browser Location...' : 'Opt In & Share Approximate Zone'}</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2.5">
              {selfNearbyCoords && (
                <span className="text-xs font-mono text-teal-600 dark:text-teal-400 tabular-nums">
                  Auto-deletes in {formatCountdown(selfNearbyCoords.expiresAt, now)}
                </span>
              )}
              <button
                type="button"
                disabled={optingIn}
                onClick={handleOptIn}
                className="px-3 py-2 text-xs font-medium rounded-lg border border-teal-500/40 text-teal-700 dark:text-teal-300 hover:bg-teal-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
              >
                Renew 5-Min TTL
              </button>
              <button
                type="button"
                onClick={handleInvisibleMode}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 transition-colors whitespace-nowrap shrink-0"
              >
                <EyeOff className="w-3.5 h-3.5" />
                <span>Invisible Mode (Hide Me)</span>
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleDisconnectAndPurge}
            className="px-3 py-2 text-xs font-medium rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 transition-colors whitespace-nowrap shrink-0"
          >
            Disconnect &amp; Purge
          </button>
        </div>
      </div>

      <IncomingChatRequestsBanner />

      {geoError && (
        <div
          role="alert"
          className="p-3.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300"
        >
          {geoError}
        </div>
      )}

      {requestStatus && (
        <div
          role="status"
          aria-live="polite"
          className="p-3.5 rounded-lg border border-teal-500/30 bg-teal-500/10 text-xs text-teal-800 dark:text-teal-300"
        >
          {requestStatus}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden bg-slate-100 dark:bg-slate-900 min-h-[420px] relative">
          <div
            ref={mapContainerRef}
            aria-label="Interactive OpenStreetMap showing approximate 1.2 kilometer privacy zones of nearby opted-in peers"
            className="w-full h-[420px] z-0"
          />
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Visible Nearby Peers ({filteredNearbyPeers.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                {nearbyOptedIn ? 'Opted In' : 'Invisible'}
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter nearby peers..."
                aria-label="Filter nearby peers by alias"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              />
            </div>

            {filteredNearbyPeers.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
                No peers have opted into Nearby mode right now. You are currently in{' '}
                <strong>{nearbyOptedIn ? 'Visible Mode' : 'Invisible Mode'}</strong>. Click "Opt In &amp; Share Approximate Zone" to appear on the map for 5 minutes.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-64 overflow-y-auto">
                {filteredNearbyPeers.map((peer) => {
                  const isSelf = peer.peerId === peerId;
                  const distanceText =
                    !isSelf && selfNearbyCoords
                      ? formatApproximateDistanceKm(
                          selfNearbyCoords.approxLat,
                          selfNearbyCoords.approxLng,
                          peer.approxLat,
                          peer.approxLng
                        )
                      : `~${peer.approxLat.toFixed(2)}°, ~${peer.approxLng.toFixed(2)}°`;

                  return (
                    <div
                      key={peer.peerId}
                      className="py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {peer.alias} {isSelf ? '(You)' : ''}
                        </div>
                        <div className="text-xs text-slate-500 font-mono tabular-nums">
                          {distanceText} · TTL {formatCountdown(peer.expiresAt, now)}
                        </div>
                      </div>

                      {!isSelf && (
                        <button
                          type="button"
                          onClick={() => handleSendRequest(peer.peerId, peer.alias)}
                          className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
                        >
                          Request Chat
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            Privacy Note: Exact GPS coordinates are pre-truncated in your browser and fuzzed on the server. Switching to Invisible Mode or disconnecting deletes your zone immediately.
          </div>
        </div>
      </div>
    </div>
  );
}

export function OnlinePeopleView() {
  const { onlinePeers, peerId, sendChatConnectionRequest, navigate } = useShareFlow();
  const [feedback, setFeedback] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'nearby'>('all');

  const filteredPeers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return onlinePeers.filter((peer) => {
      if (filterMode === 'nearby' && !peer.inNearbyMode) return false;
      if (!q) return true;
      return (
        peer.alias.toLowerCase().includes(q) ||
        peer.peerId.toLowerCase().includes(q) ||
        (peer.statusNote && peer.statusNote.toLowerCase().includes(q))
      );
    });
  }, [filterMode, onlinePeers, searchQuery]);

  const handleRequest = async (targetPeerId: string, targetAlias: string) => {
    setFeedback(null);
    const res = await sendChatConnectionRequest(targetPeerId, targetAlias);
    if (res.ok) {
      setFeedback(`Connection request sent to ${targetAlias}. Once accepted, your direct Private Chat will open.`);
    } else {
      setFeedback(res.error || 'Could not reach peer.');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            CHAT / Temporary Online Presence
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            Online Peers ({onlinePeers.length})
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Ephemeral session directory. No persistent user accounts, contact lists, or offline message delivery.
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/settings')}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
        >
          Change My Temporary Alias
        </button>
      </div>

      <IncomingChatRequestsBanner />

      {/* Search & Filter Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          <button
            type="button"
            onClick={() => setFilterMode('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filterMode === 'all'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            All Online Peers
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('nearby')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              filterMode === 'nearby'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            Nearby Map Opt-In Only
          </button>
        </div>

        <div className="relative min-w-[240px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search online peers by alias or ID..."
            aria-label="Search online peers"
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="p-3.5 rounded-lg border border-teal-500/30 bg-teal-500/10 text-xs text-teal-800 dark:text-teal-300"
        >
          {feedback}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
        {filteredPeers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No online peers match the current search filter.
          </div>
        ) : (
          filteredPeers.map((peer) => {
            const isSelf = peer.peerId === peerId;
            return (
              <div
                key={peer.peerId}
                className="p-4 flex flex-wrap items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {peer.alias} {isSelf ? '(You)' : ''}
                    </span>
                    <span aria-hidden="true" className="text-slate-400">·</span>
                    <span className="text-xs font-mono text-slate-500">{peer.peerId}</span>
                  </div>
                  <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                    <span>{peer.statusNote || 'Ready for direct P2P'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{peer.inNearbyMode ? 'Visible on Nearby Map' : 'Location hidden'}</span>
                    <span aria-hidden="true">·</span>
                    <span>ECDH P-256 Ready</span>
                  </div>
                </div>

                {!isSelf && (
                  <button
                    type="button"
                    onClick={() => handleRequest(peer.peerId, peer.alias)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Request E2EE Chat</span>
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function PrivateChatView() {
  const {
    activePrivatePeer,
    setActivePrivatePeer,
    messages,
    typingPeers,
    sendPrivateMessage,
    notifyTyping,
    navigate,
    e2eeFingerprint,
  } = useShareFlow();

  const [draft, setDraft] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [showEmojis, setShowEmojis] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const peerMessages = useMemo(
    () =>
      activePrivatePeer
        ? messages.filter((m) => !m.contextId && m.peerId === activePrivatePeer.peerId)
        : [],
    [activePrivatePeer, messages]
  );

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [peerMessages.length]);

  if (!activePrivatePeer) {
    return (
      <div className="space-y-6">
        <IncomingChatRequestsBanner />
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-4">
          <Lock className="w-8 h-8 text-teal-600 dark:text-teal-400 mx-auto" />
          <div className="space-y-1">
            <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
              No Active Private Chat Session
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Select an online peer from the Online People or Nearby People directory and send a chat request. Once accepted, your direct AES-GCM-256 encrypted DataChannel opens here.
            </p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/chat/online')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            >
              Browse Online People
            </button>
            <button
              type="button"
              onClick={() => navigate('/chat/nearby')}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            >
              Open Nearby Map
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isPeerTyping = Boolean(typingPeers[activePrivatePeer.peerId]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() && !attachedFile) return;
    const textToSend = draft.trim() || (attachedFile ? `Shared file: ${attachedFile.name}` : '');
    const fileToSend = attachedFile || undefined;
    setDraft('');
    setAttachedFile(null);
    notifyTyping(false, false);
    await sendPrivateMessage(textToSend, fileToSend);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <div className="text-xs text-teal-600 dark:text-teal-400 font-medium">
            End-to-End Encrypted 1-on-1 DataChannel · Local Key {e2eeFingerprint}
          </div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            {activePrivatePeer.alias}{' '}
            <span className="text-xs font-mono font-normal text-slate-500">
              ({activePrivatePeer.peerId})
            </span>
          </h1>
        </div>

        <button
          type="button"
          onClick={() => setActivePrivatePeer(null)}
          className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
        >
          End Chat Session
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[500px]">
        <div
          role="log"
          aria-live="polite"
          aria-label="Encrypted chat message history"
          className="flex-1 overflow-y-auto p-5 space-y-3"
        >
          {peerMessages.length === 0 ? (
            <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
              Direct WebRTC DataChannel active. Messages are encrypted with AES-GCM-256 in browser memory and never logged on the signaling server.
            </div>
          ) : (
            peerMessages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${
                  msg.direction === 'outgoing' ? 'items-end' : 'items-start'
                }`}
              >
                <div
                  className={`max-w-md rounded-xl px-4 py-2.5 text-sm ${
                    msg.direction === 'outgoing'
                      ? 'bg-teal-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                  }`}
                >
                  <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                  {msg.attachment && (
                    <div className="mt-2 pt-2 border-t border-white/20 text-xs flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Paperclip className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{msg.attachment.name}</span>
                        <span className="font-mono tabular-nums">
                          ({formatBytes(msg.attachment.size)})
                        </span>
                      </div>
                      {msg.attachment.downloadUrl && (
                        <button
                          type="button"
                          onClick={() =>
                            saveReceivedFile(msg.attachment!.downloadUrl!, msg.attachment!.name)
                          }
                          className="px-2 py-0.5 rounded bg-black/20 hover:bg-black/30 text-[11px] font-semibold underline whitespace-nowrap shrink-0"
                        >
                          Save File
                        </button>
                      )}
                    </div>
                  )}
                </div>
                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                  <span>{formatTimeShort(msg.timestamp)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{msg.encrypted ? 'E2EE' : 'DTLS'}</span>
                  {msg.direction === 'outgoing' && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{msg.deliveryState}</span>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
          {isPeerTyping && (
            <div className="text-xs text-teal-600 dark:text-teal-400 italic">
              {activePrivatePeer.alias} is typing...
            </div>
          )}
          <div ref={logEndRef} />
        </div>

        {/* Emoji Bar */}
        {showEmojis && (
          <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-slate-50 dark:bg-slate-950">
            {QUICK_EMOJIS.map((em) => (
              <button
                key={em}
                type="button"
                onClick={() => setDraft((prev) => prev + em)}
                aria-label={`Insert emoji ${em}`}
                className="p-1.5 text-base hover:bg-slate-200 dark:hover:bg-slate-800 rounded"
              >
                {em}
              </button>
            ))}
          </div>
        )}

        {attachedFile && (
          <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-xs">
            <span className="truncate text-slate-700 dark:text-slate-300">
              P2P Attachment ready: <strong>{attachedFile.name}</strong> ({formatBytes(attachedFile.size)})
            </span>
            <button
              type="button"
              onClick={() => setAttachedFile(null)}
              aria-label="Remove attached file"
              className="text-slate-400 hover:text-red-500"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <form
          onSubmit={handleSend}
          className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
        >
          <input
            ref={fileInputRef}
            type="file"
            onChange={(e) => {
              if (e.target.files?.[0]) {
                setAttachedFile(e.target.files[0]);
                e.target.value = '';
              }
            }}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            title="Attach file via WebRTC DataChannel"
            aria-label="Attach file"
          >
            <Paperclip className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowEmojis((prev) => !prev)}
            className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            title="Toggle Emoji Picker"
            aria-label="Toggle Emoji Picker"
          >
            <Smile className="w-4 h-4" />
          </button>
          <input
            type="text"
            value={draft}
            aria-label="Encrypted message input"
            onChange={(e) => {
              setDraft(e.target.value);
              notifyTyping(e.target.value.length > 0, false);
            }}
            placeholder="Write an end-to-end encrypted message..."
            className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Send</span>
          </button>
        </form>
      </div>
    </div>
  );
}

export function GroupChatRoomView() {
  const {
    activeChatRoom,
    createRoom,
    resolveRoomJoinRequest,
    removeRoomParticipant,
    closeRoom,
    messages,
    typingPeers,
    sendGroupRoomMessage,
    notifyTyping,
    peerId,
    navigate,
  } = useShareFlow();

  const [roomNameInput, setRoomNameInput] = useState('Encrypted Team Standup');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState('');
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [showEmojis, setShowEmojis] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const logEndRef = useRef<HTMLDivElement | null>(null);

  const roomMessages = useMemo(
    () =>
      activeChatRoom
        ? messages.filter((m) => m.contextId === activeChatRoom.roomId)
        : [],
    [activeChatRoom, messages]
  );

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [roomMessages.length]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    const res = await createRoom('chat', roomNameInput);
    setCreating(false);
    if (!res.ok) {
      setError(res.error || 'Could not create Group Chat room.');
    }
  };

  if (!activeChatRoom) {
    return (
      <div className="max-w-2xl space-y-6">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            CHAT / Create Encrypted Group Room
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            Create Temporary Group Chat Room
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Maximum 5 participants initially. Owner approval required for every join request. Pairwise AES-GCM-256 encrypted messages and P2P attachments over WebRTC DataChannels.
          </p>
        </div>

        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
        >
          <div>
            <label
              htmlFor="chat-room-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Group Room Name
            </label>
            <input
              id="chat-room-name"
              type="text"
              required
              minLength={2}
              maxLength={48}
              value={roomNameInput}
              onChange={(e) => setRoomNameInput(e.target.value)}
              className="mt-1.5 w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={() => navigate('/chat/join-room')}
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
            >
              Have a code? Join existing Group Room
            </button>
            <button
              type="submit"
              disabled={creating}
              className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
            >
              {creating ? 'Creating Room...' : 'Create Group Chat Room'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  const isOwner = activeChatRoom.ownerPeerId === peerId;
  const inviteUrl = `${window.location.origin}/connect/${activeChatRoom.code}`;

  const handleSendGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.trim() && !attachedFile) return;
    const textToSend = draft.trim() || (attachedFile ? `Shared file: ${attachedFile.name}` : '');
    const fileToSend = attachedFile || undefined;
    setDraft('');
    setAttachedFile(null);
    notifyTyping(false, true);
    await sendGroupRoomMessage(textToSend, fileToSend);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Group Chat Room · Code <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{activeChatRoom.code}</span> · {activeChatRoom.participants.length} / {activeChatRoom.maxParticipants} participants
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            {activeChatRoom.roomName}
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {isOwner ? (
            <button
              type="button"
              onClick={() => closeRoom(activeChatRoom.roomId)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 whitespace-nowrap shrink-0"
            >
              Close Room & Clear Session
            </button>
          ) : (
            <button
              type="button"
              onClick={() => removeRoomParticipant(activeChatRoom.roomId, peerId)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
            >
              Leave Room
            </button>
          )}
        </div>
      </div>

      <QrCodeDisplay
        value={inviteUrl}
        codeDisplay={activeChatRoom.code}
        label="Group Chat Invite QR"
      />

      {isOwner && activeChatRoom.pendingRequests.length > 0 && (
        <div
          role="region"
          aria-label="Pending group chat room requests"
          className="rounded-xl border border-teal-500/40 bg-teal-500/5 p-5 space-y-3"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pending Room Approval Requests ({activeChatRoom.pendingRequests.length})
          </h3>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {activeChatRoom.pendingRequests.map((req) => (
              <div key={req.requestId} className="py-2 flex items-center justify-between gap-4">
                <div>
                  <span className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {req.alias}
                  </span>
                  <span className="ml-2 text-xs font-mono text-slate-500">({req.peerId})</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      resolveRoomJoinRequest(activeChatRoom.roomId, req.peerId, true)
                    }
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      resolveRoomJoinRequest(activeChatRoom.roomId, req.peerId, false)
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-stretch">
        <div className="lg:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col h-[460px]">
          <div
            role="log"
            aria-live="polite"
            aria-label="Group chat message history"
            className="flex-1 overflow-y-auto p-5 space-y-3"
          >
            {roomMessages.length === 0 ? (
              <div className="h-full flex items-center justify-center text-center text-xs text-slate-500 dark:text-slate-400">
                Pairwise E2EE Group Chat active. Messages are encrypted per member over WebRTC DataChannels.
              </div>
            ) : (
              roomMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.direction === 'outgoing' ? 'items-end' : 'items-start'
                  }`}
                >
                  <div className="text-[11px] font-medium text-slate-500 mb-0.5">
                    {msg.senderAlias}
                  </div>
                  <div
                    className={`max-w-md rounded-xl px-4 py-2.5 text-sm ${
                      msg.direction === 'outgoing'
                        ? 'bg-teal-600 text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    <div className="whitespace-pre-wrap break-words">{msg.text}</div>
                    {msg.attachment && (
                      <div className="mt-2 pt-2 border-t border-white/20 text-xs flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Paperclip className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{msg.attachment.name}</span>
                          <span className="font-mono tabular-nums">
                            ({formatBytes(msg.attachment.size)})
                          </span>
                        </div>
                        {msg.attachment.downloadUrl && (
                          <button
                            type="button"
                            onClick={() =>
                              saveReceivedFile(msg.attachment!.downloadUrl!, msg.attachment!.name)
                            }
                            className="px-2 py-0.5 rounded bg-black/20 hover:bg-black/30 text-[11px] font-semibold underline whitespace-nowrap shrink-0"
                          >
                            Save File
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                    <span>{formatTimeShort(msg.timestamp)}</span>
                    <span aria-hidden="true">·</span>
                    <span>E2EE Mesh</span>
                    {msg.direction === 'outgoing' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{msg.deliveryState}</span>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
            {activeChatRoom.participants
              .filter((p) => p.peerId !== peerId && typingPeers[p.peerId])
              .map((p) => (
                <div key={p.peerId} className="text-xs text-teal-600 dark:text-teal-400 italic">
                  {p.alias} is typing...
                </div>
              ))}
            <div ref={logEndRef} />
          </div>

          {showEmojis && (
            <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2 bg-slate-50 dark:bg-slate-950">
              {QUICK_EMOJIS.map((em) => (
                <button
                  key={em}
                  type="button"
                  onClick={() => setDraft((prev) => prev + em)}
                  aria-label={`Insert emoji ${em}`}
                  className="p-1.5 text-base hover:bg-slate-200 dark:hover:bg-slate-800 rounded"
                >
                  {em}
                </button>
              ))}
            </div>
          )}

          {attachedFile && (
            <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 flex items-center justify-between text-xs">
              <span className="truncate">
                Attachment: <strong>{attachedFile.name}</strong> ({formatBytes(attachedFile.size)})
              </span>
              <button
                type="button"
                onClick={() => setAttachedFile(null)}
                aria-label="Remove group attachment"
                className="text-slate-400 hover:text-red-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <form
            onSubmit={handleSendGroup}
            className="p-3 border-t border-slate-200 dark:border-slate-800 flex items-center gap-2"
          >
            <input
              ref={fileInputRef}
              type="file"
              onChange={(e) => {
                if (e.target.files?.[0]) {
                  setAttachedFile(e.target.files[0]);
                  e.target.value = '';
                }
              }}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
              aria-label="Attach P2P file"
            >
              <Paperclip className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setShowEmojis((prev) => !prev)}
              className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
              title="Toggle Emoji Picker"
              aria-label="Toggle Emoji Picker"
            >
              <Smile className="w-4 h-4" />
            </button>
            <input
              type="text"
              value={draft}
              aria-label="Group encrypted message input"
              onChange={(e) => {
                setDraft(e.target.value);
                notifyTyping(e.target.value.length > 0, true);
              }}
              placeholder="Send E2EE message to all approved room members..."
              className="flex-1 px-3.5 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Send</span>
            </button>
          </form>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Participants ({activeChatRoom.participants.length} / 5)
            </h3>
            <Users className="w-4 h-4 text-slate-400" />
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {activeChatRoom.participants.map((p) => (
              <div
                key={p.peerId}
                className="py-2.5 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {p.alias} {p.peerId === peerId ? '(You)' : ''}
                  </div>
                  <div className="text-xs text-slate-500 capitalize">
                    {p.role} · <span className="font-mono">{p.peerId.slice(0, 11)}</span>
                  </div>
                </div>

                {isOwner && p.peerId !== peerId && (
                  <button
                    type="button"
                    onClick={() => removeRoomParticipant(activeChatRoom.roomId, p.peerId)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-600"
                    title="Remove member"
                    aria-label={`Remove ${p.alias}`}
                  >
                    <UserMinus className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
