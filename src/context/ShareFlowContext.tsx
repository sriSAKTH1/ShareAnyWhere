import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { io, Socket } from 'socket.io-client';
import {
  FileMetadata,
  IceServerConfig,
  MAX_TOTAL_SHARE_BYTES,
  NearbyPeerView,
  OnlinePeerView,
  QuickShareSessionView,
  RoomSessionView,
  sanitizeFileName,
} from '../shared/contracts';
import {
  EphemeralIdentityKeys,
  generateEphemeralIdentityKeys,
} from '../services/cryptoService';
import {
  DecryptedChatMessage,
  PeerConnectionState,
  TransferProgressItem,
  WebRTCManager,
} from '../services/webrtcManager';
import { requestCoarseBrowserLocation } from '../utils/geolocation';
import {
  AdvertisingConfig,
  DEFAULT_ADVERTISING_CONFIG,
} from '../components/AdvertisingLayout';

export type AppRoute =
  | '/'
  | '/share'
  | '/share/quick'
  | '/share/create-room'
  | '/share/join-room'
  | '/share/transfer'
  | '/chat'
  | '/chat/nearby'
  | '/chat/online'
  | '/chat/private'
  | '/chat/create-room'
  | '/chat/join-room'
  | `/connect/${string}`
  | '/settings';

export interface IncomingChatRequest {
  requestId: string;
  fromPeerId: string;
  fromAlias: string;
  fromPublicKeyJwk?: Record<string, unknown>;
  requestedAt: number;
}

export interface StagedFileEntry {
  meta: FileMetadata;
  file: File;
}

interface ShareFlowContextValue {
  route: string;
  navigate: (path: AppRoute | string) => void;
  theme: 'dark' | 'light';
  toggleTheme: () => void;

  // Advertising Layout & Visibility Configuration
  adConfig: AdvertisingConfig;
  updateAdConfig: (patch: Partial<AdvertisingConfig>) => void;
  toggleAdsEnabled: () => void;

  // Signaling & Ephemeral Identity
  socketConnected: boolean;
  peerId: string;
  alias: string;
  statusNote: string;
  updateAliasAndNote: (newAlias: string, newNote?: string) => void;
  e2eeFingerprint: string;
  turnConfigured: boolean;
  iceConfig: IceServerConfig;
  purgeSessionAndRotateKeys: () => Promise<void>;

  // File Selection & Quick Share
  stagedFiles: StagedFileEntry[];
  fileValidationError: string | null;
  addFilesToSelection: (fileList: FileList | File[]) => void;
  removeStagedFile: (fileId: string) => void;
  clearStagedFiles: () => void;
  quickShareSession: QuickShareSessionView | null;
  createQuickShareSession: () => Promise<{ ok: boolean; error?: string }>;
  joinQuickShareByCode: (code: string) => Promise<{ ok: boolean; error?: string }>;
  respondQuickShareApproval: (approved: boolean) => Promise<void>;
  startQuickShareTransfer: () => Promise<void>;
  closeQuickShareSession: () => void;

  // Share Rooms & Group Chat Rooms
  activeShareRoom: RoomSessionView | null;
  activeChatRoom: RoomSessionView | null;
  roomPendingApproval: { roomId: string; roomName: string; kind: 'share' | 'chat' } | null;
  createRoom: (kind: 'share' | 'chat', roomName: string) => Promise<{ ok: boolean; error?: string }>;
  requestJoinRoom: (code: string, expectedKind?: 'share' | 'chat') => Promise<{ ok: boolean; error?: string }>;
  resolveRoomJoinRequest: (roomId: string, targetPeerId: string, approved: boolean) => Promise<void>;
  removeRoomParticipant: (roomId: string, targetPeerId: string) => Promise<void>;
  closeRoom: (roomId: string) => Promise<void>;
  announceFilesInShareRoom: () => Promise<{ ok: boolean; error?: string }>;
  sendRoomFilesToPeer: (targetPeerId: string) => Promise<void>;

  // WebRTC Transfers & Connections
  peerConnections: PeerConnectionState[];
  transfers: TransferProgressItem[];
  cancelTransfer: (transferId: string) => void;
  lastErrorBanner: string | null;
  dismissErrorBanner: () => void;

  // Nearby & Online People
  onlinePeers: OnlinePeerView[];
  nearbyPeers: NearbyPeerView[];
  nearbyOptedIn: boolean;
  selfNearbyCoords: { approxLat: number; approxLng: number; expiresAt: number } | null;
  enableNearbyVisibility: () => Promise<{ ok: boolean; error?: string }>;
  disableNearbyVisibility: () => Promise<void>;

  // Private & Group Chat
  incomingChatRequests: IncomingChatRequest[];
  activePrivatePeer: { peerId: string; alias: string } | null;
  setActivePrivatePeer: (peer: { peerId: string; alias: string } | null) => void;
  sendChatConnectionRequest: (targetPeerId: string, targetAlias: string) => Promise<{ ok: boolean; error?: string }>;
  respondToChatRequest: (req: IncomingChatRequest, accepted: boolean) => Promise<void>;
  messages: DecryptedChatMessage[];
  typingPeers: Record<string, boolean>;
  sendPrivateMessage: (text: string, attachmentFile?: File) => Promise<void>;
  sendGroupRoomMessage: (text: string, attachmentFile?: File) => Promise<void>;
  notifyTyping: (isTyping: boolean, isGroup?: boolean) => void;
}

const ShareFlowContext = createContext<ShareFlowContextValue | null>(null);

export function ShareFlowProvider({ children }: { children: React.ReactNode }) {
  const [route, setRoute] = useState<string>(() => window.location.pathname || '/');
  const [theme, setTheme] = useState<'dark' | 'light'>('light');
  const [adConfig, setAdConfig] = useState<AdvertisingConfig>(DEFAULT_ADVERTISING_CONFIG);

  const [socketConnected, setSocketConnected] = useState(false);
  const [peerId, setPeerId] = useState<string>('');
  const [alias, setAlias] = useState<string>(() => {
    const adjectives = ['Swift', 'Silent', 'Solar', 'Alpine', 'Cobalt', 'Vortex', 'Aether', 'Quartz'];
    const nouns = ['Falcon', 'Node', 'Relay', 'Signal', 'Beacon', 'Vector', 'Prism', 'Orbit'];
    const adj = adjectives[Math.floor(Math.random() * adjectives.length)];
    const noun = nouns[Math.floor(Math.random() * nouns.length)];
    const num = Math.floor(10 + Math.random() * 89);
    return `${adj}-${noun}-${num}`;
  });
  const [statusNote, setStatusNote] = useState<string>('Ready for direct P2P');
  const [e2eeFingerprint, setE2eeFingerprint] = useState<string>('Generating...');
  const [turnConfigured, setTurnConfigured] = useState<boolean>(false);
  const [iceConfig, setIceConfig] = useState<IceServerConfig>({
    iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
    turnConfigured: false,
  });

  const [stagedFiles, setStagedFiles] = useState<StagedFileEntry[]>([]);
  const [fileValidationError, setFileValidationError] = useState<string | null>(null);
  const [quickShareSession, setQuickShareSession] = useState<QuickShareSessionView | null>(null);

  const [activeShareRoom, setActiveShareRoom] = useState<RoomSessionView | null>(null);
  const [activeChatRoom, setActiveChatRoom] = useState<RoomSessionView | null>(null);
  const [roomPendingApproval, setRoomPendingApproval] = useState<{
    roomId: string;
    roomName: string;
    kind: 'share' | 'chat';
  } | null>(null);

  const [peerConnections, setPeerConnections] = useState<PeerConnectionState[]>([]);
  const [transfers, setTransfers] = useState<TransferProgressItem[]>([]);
  const [lastErrorBanner, setLastErrorBanner] = useState<string | null>(null);

  const [onlinePeers, setOnlinePeers] = useState<OnlinePeerView[]>([]);
  const [nearbyPeers, setNearbyPeers] = useState<NearbyPeerView[]>([]);
  const [nearbyOptedIn, setNearbyOptedIn] = useState(false);
  const [selfNearbyCoords, setSelfNearbyCoords] = useState<{
    approxLat: number;
    approxLng: number;
    expiresAt: number;
  } | null>(null);

  const [incomingChatRequests, setIncomingChatRequests] = useState<IncomingChatRequest[]>([]);
  const [activePrivatePeer, setActivePrivatePeer] = useState<{ peerId: string; alias: string } | null>(null);
  const [messages, setMessages] = useState<DecryptedChatMessage[]>([]);
  const [typingPeers, setTypingPeers] = useState<Record<string, boolean>>({});

  const socketRef = useRef<Socket | null>(null);
  const webrtcRef = useRef<WebRTCManager | null>(null);
  const identityKeysRef = useRef<EphemeralIdentityKeys | null>(null);
  const stagedFilesRef = useRef<StagedFileEntry[]>([]);
  stagedFilesRef.current = stagedFiles;
  const aliasRef = useRef<string>(alias);
  aliasRef.current = alias;
  const statusNoteRef = useRef<string>(statusNote);
  statusNoteRef.current = statusNote;
  const routeRef = useRef<string>(route);
  routeRef.current = route;

  // Sync HTML dark class
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
    setRoute(path);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const initSession = useCallback(async () => {
    // Generate ephemeral in-memory ECDH P-256 keys
    const keys = await generateEphemeralIdentityKeys();
    identityKeysRef.current = keys;
    setE2eeFingerprint(keys.fingerprint);

    const socket = io({
      transports: ['websocket', 'polling'],
      reconnection: true,
    });
    socketRef.current = socket;

    socket.on('connect', () => {
      setSocketConnected(true);
    });

    socket.on('disconnect', () => {
      setSocketConnected(false);
    });

    socket.on('session:welcome', async (payload: { peerId: string; turnConfigured: boolean }) => {
      setPeerId(payload.peerId);
      setTurnConfigured(payload.turnConfigured);

      let fetchedIce: IceServerConfig = {
        iceServers: [{ urls: ['stun:stun.l.google.com:19302'] }],
        turnConfigured: payload.turnConfigured,
      };
      try {
        const res = await fetch(`/api/ice-config?peerId=${encodeURIComponent(payload.peerId)}`);
        if (res.ok) {
          fetchedIce = await res.json();
          setIceConfig(fetchedIce);
          setTurnConfigured(fetchedIce.turnConfigured);
        }
      } catch {
        // fallback to default STUN
      }

      webrtcRef.current?.disconnectAll();
      const manager = new WebRTCManager({
        socket,
        localPeerId: payload.peerId,
        localAlias: aliasRef.current,
        localPrivateKey: keys.keyPair.privateKey,
        localPublicKeyJwk: keys.publicKeyJwk,
        iceConfig: fetchedIce,
        onPeerStateChange: (states) => setPeerConnections([...states]),
        onTransferUpdate: (item) => {
          setTransfers((prev) => {
            const idx = prev.findIndex((t) => t.transferId === item.transferId);
            if (idx === -1) return [item, ...prev];
            const copy = [...prev];
            copy[idx] = item;
            return copy;
          });
          if (item.status === 'completed' && item.downloadUrl) {
            setMessages((prev) =>
              prev.map((m) =>
                m.attachment && m.attachment.fileId === item.fileId
                  ? {
                      ...m,
                      attachment: {
                        ...m.attachment,
                        downloadUrl: item.downloadUrl,
                      },
                    }
                  : m
              )
            );
          }
        },
        onChatMessage: (msg) => {
          setMessages((prev) => {
            if (prev.some((m) => m.id === msg.id)) return prev;
            return [...prev, msg];
          });
        },
        onMessageDeliveryAck: (messageId) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId ? { ...m, deliveryState: 'delivered' } : m
            )
          );
        },
        onTypingIndicator: (remotePeerId, isTyping) => {
          setTypingPeers((prev) => ({ ...prev, [remotePeerId]: isTyping }));
        },
        onConnectionError: (_remotePeerId, errMsg) => {
          setLastErrorBanner(errMsg);
        },
      });
      webrtcRef.current = manager;

      socket.emit('session:register_identity', {
        alias: aliasRef.current,
        statusNote: statusNoteRef.current,
        publicKeyJwk: keys.publicKeyJwk,
      });
    });

    socket.on('presence:online_list', (payload: { peers: OnlinePeerView[] }) => {
      setOnlinePeers(payload.peers);
      for (const p of payload.peers) {
        if (p.publicKeyJwk) {
          webrtcRef.current?.registerRemotePublicKey(p.peerId, p.alias, p.publicKeyJwk);
        }
      }
    });

    socket.on('nearby:peers_list', (payload: { peers: NearbyPeerView[] }) => {
      setNearbyPeers(payload.peers);
      const currentSelfId = socketIdOrPeerIdRef.current;
      if (currentSelfId) {
        const selfEntry = payload.peers.find((p) => p.peerId === currentSelfId);
        if (!selfEntry) {
          setNearbyOptedIn(false);
          setSelfNearbyCoords(null);
        }
      }
    });

    // Quick Share events
    socket.on('quickshare:approval_requested', (payload: { session: QuickShareSessionView }) => {
      setQuickShareSession(payload.session);
      if (payload.session.receiverPeerId && payload.session.receiverPublicKeyJwk) {
        webrtcRef.current?.registerRemotePublicKey(
          payload.session.receiverPeerId,
          payload.session.receiverAlias || 'Receiver',
          payload.session.receiverPublicKeyJwk
        );
      }
    });

    socket.on(
      'quickshare:approval_result',
      async (payload: { approved: boolean; session: QuickShareSessionView }) => {
        setQuickShareSession(payload.session);
        if (!payload.approved) {
          setLastErrorBanner('The sender declined your Quick Share connection request.');
          return;
        }
        if (payload.session.senderPublicKeyJwk) {
          await webrtcRef.current?.registerRemotePublicKey(
            payload.session.senderPeerId,
            payload.session.senderAlias,
            payload.session.senderPublicKeyJwk
          );
        }
        if (routeRef.current !== '/share') {
          navigate('/share/transfer');
        }
      }
    );

    socket.on('quickshare:updated', (payload: { session: QuickShareSessionView }) => {
      setQuickShareSession(payload.session);
    });

    socket.on('quickshare:expired', (payload: { sessionId: string; reason: string }) => {
      setQuickShareSession((prev) =>
        prev && prev.sessionId === payload.sessionId ? { ...prev, status: 'expired' } : prev
      );
      setLastErrorBanner(payload.reason);
    });

    socket.on('quickshare:peer_disconnected', (payload: { sessionId: string; reason: string }) => {
      setQuickShareSession(null);
      setLastErrorBanner(payload.reason);
    });

    // Room events
    socket.on('room:updated', async (payload: { room: RoomSessionView }) => {
      for (const part of payload.room.participants) {
        if (part.publicKeyJwk) {
          await webrtcRef.current?.registerRemotePublicKey(
            part.peerId,
            part.alias,
            part.publicKeyJwk
          );
        }
      }
      if (payload.room.kind === 'share') {
        setActiveShareRoom(payload.room);
      } else {
        setActiveChatRoom(payload.room);
      }
    });

    socket.on(
      'room:join_resolved',
      async (payload: {
        approved: boolean;
        room?: RoomSessionView;
        roomId?: string;
        error?: string;
      }) => {
        setRoomPendingApproval(null);
        if (!payload.approved || !payload.room) {
          setLastErrorBanner(payload.error || 'Join request declined by room owner.');
          return;
        }
        if (payload.room.kind === 'share') {
          setActiveShareRoom(payload.room);
          if (routeRef.current !== '/share') {
            navigate('/share/create-room');
          }
        } else {
          setActiveChatRoom(payload.room);
          if (routeRef.current !== '/chat') {
            navigate('/chat');
          }
        }
        // Establish mesh WebRTC connections with existing participants
        for (const p of payload.room.participants) {
          if (p.peerId !== socketIdOrPeerIdRef.current && p.publicKeyJwk) {
            await webrtcRef.current?.initiateConnection(
              p.peerId,
              p.alias,
              payload.room.roomId,
              p.publicKeyJwk
            );
          }
        }
      }
    );

    socket.on('room:kicked_or_left', (payload: { roomId: string; reason: string }) => {
      setActiveShareRoom((prev) => (prev?.roomId === payload.roomId ? null : prev));
      setActiveChatRoom((prev) => (prev?.roomId === payload.roomId ? null : prev));
      setLastErrorBanner(payload.reason);
    });

    socket.on('room:closed', (payload: { roomId: string; reason: string }) => {
      setActiveShareRoom((prev) => (prev?.roomId === payload.roomId ? null : prev));
      setActiveChatRoom((prev) => (prev?.roomId === payload.roomId ? null : prev));
      setLastErrorBanner(payload.reason);
    });

    // Direct Chat requests
    socket.on('chat:incoming_request', (payload: IncomingChatRequest) => {
      if (payload.fromPublicKeyJwk) {
        webrtcRef.current?.registerRemotePublicKey(
          payload.fromPeerId,
          payload.fromAlias,
          payload.fromPublicKeyJwk
        );
      }
      setIncomingChatRequests((prev) => [
        payload,
        ...prev.filter((r) => r.fromPeerId !== payload.fromPeerId),
      ]);
    });

    socket.on(
      'chat:request_resolved',
      async (payload: {
        requestId: string;
        fromPeerId: string;
        fromAlias: string;
        fromPublicKeyJwk?: Record<string, unknown>;
        accepted: boolean;
      }) => {
        if (!payload.accepted) {
          setLastErrorBanner(`${payload.fromAlias} declined your chat request.`);
          return;
        }
        await webrtcRef.current?.initiateConnection(
          payload.fromPeerId,
          payload.fromAlias,
          undefined,
          payload.fromPublicKeyJwk
        );
        setActivePrivatePeer({ peerId: payload.fromPeerId, alias: payload.fromAlias });
        if (routeRef.current !== '/chat' && routeRef.current !== '/chat/private') {
          navigate('/chat');
        }
      }
    );

    // WebRTC Offer/Answer/ICE
    socket.on('webrtc:signal', async (payload) => {
      await webrtcRef.current?.handleIncomingSignal(payload);
    });

    socket.on('peer:disconnected', (payload: { peerId: string }) => {
      webrtcRef.current?.disconnectPeer(payload.peerId);
    });
  }, [alias, navigate, statusNote]);

  const socketIdOrPeerIdRef = useRef<string>('');
  socketIdOrPeerIdRef.current = peerId;

  useEffect(() => {
    initSession();
    const hb = setInterval(() => {
      socketRef.current?.emit('session:heartbeat');
    }, 20_000);
    return () => {
      clearInterval(hb);
      webrtcRef.current?.disconnectAll();
      socketRef.current?.disconnect();
    };
  }, [initSession]);

  const updateAliasAndNote = useCallback(
    (newAlias: string, newNote?: string) => {
      const cleanAlias = newAlias.trim().slice(0, 32) || alias;
      const cleanNote = (newNote ?? statusNote).trim().slice(0, 60);
      setAlias(cleanAlias);
      setStatusNote(cleanNote);
      webrtcRef.current?.updateIdentity(peerId, cleanAlias);
      socketRef.current?.emit('session:register_identity', {
        alias: cleanAlias,
        statusNote: cleanNote,
        publicKeyJwk: identityKeysRef.current?.publicKeyJwk,
      });
    },
    [alias, peerId, statusNote]
  );

  const purgeSessionAndRotateKeys = useCallback(async () => {
    webrtcRef.current?.disconnectAll();
    socketRef.current?.disconnect();

    // Revoke any object URLs held in browser memory
    for (const t of transfers) {
      if (t.downloadUrl) {
        URL.revokeObjectURL(t.downloadUrl);
      }
    }

    setStagedFiles([]);
    setQuickShareSession(null);
    setActiveShareRoom(null);
    setActiveChatRoom(null);
    setRoomPendingApproval(null);
    setTransfers([]);
    setMessages([]);
    setIncomingChatRequests([]);
    setActivePrivatePeer(null);
    setNearbyOptedIn(false);
    setSelfNearbyCoords(null);
    setLastErrorBanner(null);

    await initSession();
  }, [initSession, transfers]);

  // --- QUICK SHARE ---
  const createQuickShareSession = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    if (stagedFilesRef.current.length === 0) {
      return { ok: false, error: 'Select at least one file before generating a transfer code.' };
    }
    if (!socketRef.current || !socketRef.current.connected) {
      return { ok: false, error: 'Signaling server is connecting. Please try again in a moment.' };
    }
    return new Promise((resolve) => {
      socketRef.current?.emit(
        'quickshare:create',
        {
          files: stagedFilesRef.current.map((e) => e.meta),
          senderAlias: aliasRef.current,
          senderPublicKeyJwk: identityKeysRef.current?.publicKeyJwk,
        },
        (res: { ok: boolean; session?: QuickShareSessionView; error?: string }) => {
          if (res.ok && res.session) {
            setQuickShareSession(res.session);
            resolve({ ok: true });
          } else {
            resolve({ ok: false, error: res.error || 'Could not create Quick Share session.' });
          }
        }
      );
    });
  }, []);

  // --- FILE SELECTION & VALIDATION (5 GB MAX) + AUTO-TRIGGER P2P SESSION ---
  const addFilesToSelection = useCallback(
    (fileList: FileList | File[]) => {
      setFileValidationError(null);
      const incoming = Array.from(fileList);
      if (incoming.length === 0) return;

      const prev = stagedFilesRef.current;
      const currentTotal = prev.reduce((sum, item) => sum + item.meta.size, 0);
      const addedTotal = incoming.reduce((sum, f) => sum + f.size, 0);

      if (currentTotal + addedTotal > MAX_TOTAL_SHARE_BYTES) {
        setFileValidationError(
          `Total selection exceeds the 5.00 GB limit. Current + selected = ${(
            (currentTotal + addedTotal) /
            (1024 * 1024 * 1024)
          ).toFixed(2)} GB.`
        );
        return;
      }

      const nextEntries: StagedFileEntry[] = [...prev];
      for (const file of incoming) {
        const safeName = sanitizeFileName(file.name);
        const duplicate = nextEntries.some(
          (e) => e.meta.name === safeName && e.meta.size === file.size
        );
        if (!duplicate) {
          nextEntries.push({
            file,
            meta: {
              id: crypto.randomUUID(),
              name: safeName,
              size: file.size,
              type: file.type || 'application/octet-stream',
              lastModified: file.lastModified,
            },
          });
        }
      }

      stagedFilesRef.current = nextEntries;
      setStagedFiles(nextEntries);

      // Automatically trigger local P2P transfer session when files are selected/dropped
      if (nextEntries.length > 0 && socketRef.current?.connected) {
        createQuickShareSession();
      }
    },
    [createQuickShareSession]
  );

  const removeStagedFile = useCallback(
    (fileId: string) => {
      const nextEntries = stagedFilesRef.current.filter((item) => item.meta.id !== fileId);
      stagedFilesRef.current = nextEntries;
      setStagedFiles(nextEntries);
      setFileValidationError(null);
      if (nextEntries.length === 0) {
        setQuickShareSession(null);
      } else if (socketRef.current?.connected) {
        createQuickShareSession();
      }
    },
    [createQuickShareSession]
  );

  const clearStagedFiles = useCallback(() => {
    stagedFilesRef.current = [];
    setStagedFiles([]);
    setQuickShareSession(null);
    setFileValidationError(null);
  }, []);

  const joinQuickShareByCode = useCallback(
    async (code: string): Promise<{ ok: boolean; error?: string }> => {
      return new Promise((resolve) => {
        socketRef.current?.emit(
          'quickshare:join_by_code',
          {
            code: code.trim(),
            receiverAlias: alias,
            receiverPublicKeyJwk: identityKeysRef.current?.publicKeyJwk,
          },
          (res: { ok: boolean; session?: QuickShareSessionView; error?: string }) => {
            if (res.ok && res.session) {
              setQuickShareSession(res.session);
              resolve({ ok: true });
            } else {
              resolve({ ok: false, error: res.error || 'Unable to join with that code.' });
            }
          }
        );
      });
    },
    [alias]
  );

  const startQuickShareTransfer = useCallback(async () => {
    if (!quickShareSession || !quickShareSession.receiverPeerId) return;
    socketRef.current?.emit('quickshare:update_state', {
      sessionId: quickShareSession.sessionId,
      status: 'transferring',
    });

    try {
      await webrtcRef.current?.initiateConnection(
        quickShareSession.receiverPeerId,
        quickShareSession.receiverAlias || 'Receiver',
        quickShareSession.sessionId,
        quickShareSession.receiverPublicKeyJwk
      );

      for (const entry of stagedFilesRef.current) {
        await webrtcRef.current?.sendFileToPeer(
          quickShareSession.receiverPeerId,
          entry.file,
          entry.meta,
          quickShareSession.sessionId
        );
      }

      socketRef.current?.emit('quickshare:update_state', {
        sessionId: quickShareSession.sessionId,
        status: 'completed',
      });
    } catch (err) {
      setLastErrorBanner(
        err instanceof Error ? err.message : 'Direct P2P file transfer failed.'
      );
    }
  }, [quickShareSession]);

  const respondQuickShareApproval = useCallback(
    async (approved: boolean) => {
      if (!quickShareSession) return;
      socketRef.current?.emit(
        'quickshare:respond_approval',
        {
          sessionId: quickShareSession.sessionId,
          approved,
        },
        async (res: { ok: boolean; session?: QuickShareSessionView; error?: string }) => {
          if (res.ok && res.session) {
            setQuickShareSession(res.session);
            if (approved && res.session.receiverPeerId) {
              if (routeRef.current !== '/share') {
                navigate('/share/transfer');
              }
              try {
                // Automatically initiate WebRTC DataChannel and stream chunks
                await webrtcRef.current?.initiateConnection(
                  res.session.receiverPeerId,
                  res.session.receiverAlias || 'Receiver',
                  res.session.sessionId,
                  res.session.receiverPublicKeyJwk
                );
                for (const entry of stagedFilesRef.current) {
                  await webrtcRef.current?.sendFileToPeer(
                    res.session.receiverPeerId,
                    entry.file,
                    entry.meta,
                    res.session.sessionId
                  );
                }
                socketRef.current?.emit('quickshare:update_state', {
                  sessionId: res.session.sessionId,
                  status: 'completed',
                });
              } catch (err) {
                setLastErrorBanner(
                  err instanceof Error ? err.message : 'Direct P2P file transfer failed.'
                );
              }
            }
          } else if (res.error) {
            setLastErrorBanner(res.error);
          }
        }
      );
    },
    [navigate, quickShareSession]
  );

  const closeQuickShareSession = useCallback(() => {
    if (quickShareSession) {
      socketRef.current?.emit('quickshare:update_state', {
        sessionId: quickShareSession.sessionId,
        status: 'closed',
      });
    }
    setQuickShareSession(null);
  }, [quickShareSession]);

  // --- ROOMS (SHARE ROOMS & GROUP CHAT ROOMS) ---
  const createRoom = useCallback(
    async (
      kind: 'share' | 'chat',
      roomName: string
    ): Promise<{ ok: boolean; error?: string }> => {
      return new Promise((resolve) => {
        socketRef.current?.emit(
          'room:create',
          {
            kind,
            roomName,
            ownerAlias: alias,
            publicKeyJwk: identityKeysRef.current?.publicKeyJwk,
          },
          (res: { ok: boolean; room?: RoomSessionView; error?: string }) => {
            if (res.ok && res.room) {
              if (kind === 'share') {
                setActiveShareRoom(res.room);
              } else {
                setActiveChatRoom(res.room);
              }
              resolve({ ok: true });
            } else {
              resolve({ ok: false, error: res.error || 'Failed to create room.' });
            }
          }
        );
      });
    },
    [alias]
  );

  const requestJoinRoom = useCallback(
    async (code: string): Promise<{ ok: boolean; error?: string }> => {
      return new Promise((resolve) => {
        socketRef.current?.emit(
          'room:request_join',
          {
            code: code.trim().toUpperCase(),
            alias,
            publicKeyJwk: identityKeysRef.current?.publicKeyJwk,
          },
          (res: {
            ok: boolean;
            status?: string;
            roomId?: string;
            roomName?: string;
            kind?: 'share' | 'chat';
            error?: string;
          }) => {
            if (res.ok && res.roomId && res.roomName && res.kind) {
              setRoomPendingApproval({
                roomId: res.roomId,
                roomName: res.roomName,
                kind: res.kind,
              });
              resolve({ ok: true });
            } else {
              resolve({ ok: false, error: res.error || 'Could not request room join.' });
            }
          }
        );
      });
    },
    [alias]
  );

  const resolveRoomJoinRequest = useCallback(
    async (roomId: string, targetPeerId: string, approved: boolean) => {
      socketRef.current?.emit(
        'room:resolve_join',
        { roomId, targetPeerId, approved },
        async (res: { ok: boolean; room?: RoomSessionView; error?: string }) => {
          if (res.ok && res.room && approved) {
            const target = res.room.participants.find((p) => p.peerId === targetPeerId);
            if (target) {
              await webrtcRef.current?.initiateConnection(
                target.peerId,
                target.alias,
                roomId,
                target.publicKeyJwk
              );
            }
          } else if (res.error) {
            setLastErrorBanner(res.error);
          }
        }
      );
    },
    []
  );

  const removeRoomParticipant = useCallback(async (roomId: string, targetPeerId: string) => {
    socketRef.current?.emit('room:remove_participant', { roomId, targetPeerId });
    if (targetPeerId === peerId) {
      setActiveShareRoom((prev) => (prev?.roomId === roomId ? null : prev));
      setActiveChatRoom((prev) => (prev?.roomId === roomId ? null : prev));
    } else {
      webrtcRef.current?.disconnectPeer(targetPeerId);
    }
  }, [peerId]);

  const closeRoom = useCallback(async (roomId: string) => {
    socketRef.current?.emit('room:close', { roomId });
    setActiveShareRoom((prev) => (prev?.roomId === roomId ? null : prev));
    setActiveChatRoom((prev) => (prev?.roomId === roomId ? null : prev));
  }, []);

  const announceFilesInShareRoom = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    if (!activeShareRoom) return { ok: false, error: 'Not in an active Share Room.' };
    return new Promise((resolve) => {
      socketRef.current?.emit(
        'room:announce_files',
        {
          roomId: activeShareRoom.roomId,
          files: stagedFilesRef.current.map((f) => f.meta),
        },
        (res: { ok: boolean; room?: RoomSessionView; error?: string }) => {
          if (res.ok && res.room) {
            setActiveShareRoom(res.room);
            resolve({ ok: true });
          } else {
            resolve({ ok: false, error: res.error });
          }
        }
      );
    });
  }, [activeShareRoom]);

  const sendRoomFilesToPeer = useCallback(
    async (targetPeerId: string) => {
      if (!activeShareRoom) return;
      const target = activeShareRoom.participants.find((p) => p.peerId === targetPeerId);
      if (!target) return;

      try {
        await webrtcRef.current?.initiateConnection(
          target.peerId,
          target.alias,
          activeShareRoom.roomId,
          target.publicKeyJwk
        );
        for (const entry of stagedFilesRef.current) {
          await webrtcRef.current?.sendFileToPeer(
            target.peerId,
            entry.file,
            entry.meta,
            activeShareRoom.roomId
          );
        }
      } catch (err) {
        setLastErrorBanner(
          err instanceof Error ? err.message : 'Failed to stream files to room peer.'
        );
      }
    },
    [activeShareRoom]
  );

  // --- NEARBY DISCOVERY ---
  const enableNearbyVisibility = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    const geoRes = await requestCoarseBrowserLocation();
    if (!geoRes.ok) {
      setNearbyOptedIn(false);
      setSelfNearbyCoords(null);
      return { ok: false, error: geoRes.error };
    }

    return new Promise((resolve) => {
      socketRef.current?.emit(
        'nearby:opt_in',
        {
          alias,
          lat: geoRes.coarseLat,
          lng: geoRes.coarseLng,
          statusNote,
          publicKeyJwk: identityKeysRef.current?.publicKeyJwk,
        },
        (res: {
          ok: boolean;
          self?: NearbyPeerView;
          peers?: NearbyPeerView[];
          error?: string;
        }) => {
          if (res.ok && res.self) {
            setNearbyOptedIn(true);
            setSelfNearbyCoords({
              approxLat: res.self.approxLat,
              approxLng: res.self.approxLng,
              expiresAt: res.self.expiresAt,
            });
            if (res.peers) setNearbyPeers(res.peers);
            resolve({ ok: true });
          } else {
            resolve({ ok: false, error: res.error || 'Could not enable nearby presence.' });
          }
        }
      );
    });
  }, [alias, statusNote]);

  const disableNearbyVisibility = useCallback(async () => {
    return new Promise<void>((resolve) => {
      socketRef.current?.emit('nearby:opt_out', {}, () => {
        setNearbyOptedIn(false);
        setSelfNearbyCoords(null);
        resolve();
      });
    });
  }, []);

  // --- PRIVATE & GROUP CHAT ---
  const sendChatConnectionRequest = useCallback(
    async (targetPeerId: string, _targetAlias: string): Promise<{ ok: boolean; error?: string }> => {
      return new Promise((resolve) => {
        socketRef.current?.emit(
          'chat:request_peer',
          {
            targetPeerId,
            senderAlias: alias,
            senderPublicKeyJwk: identityKeysRef.current?.publicKeyJwk,
          },
          (res: { ok: boolean; requestId?: string; error?: string }) => {
            if (res.ok) {
              resolve({ ok: true });
            } else {
              resolve({ ok: false, error: res.error || 'Unable to send chat request.' });
            }
          }
        );
      });
    },
    [alias]
  );

  const respondToChatRequest = useCallback(
    async (req: IncomingChatRequest, accepted: boolean) => {
      setIncomingChatRequests((prev) => prev.filter((r) => r.requestId !== req.requestId));
      socketRef.current?.emit('chat:respond_peer', {
        requestId: req.requestId,
        targetPeerId: req.fromPeerId,
        accepted,
        responderAlias: alias,
        responderPublicKeyJwk: identityKeysRef.current?.publicKeyJwk,
      });

      if (accepted) {
        if (req.fromPublicKeyJwk) {
          await webrtcRef.current?.registerRemotePublicKey(
            req.fromPeerId,
            req.fromAlias,
            req.fromPublicKeyJwk
          );
        }
        setActivePrivatePeer({ peerId: req.fromPeerId, alias: req.fromAlias });
        if (routeRef.current !== '/chat' && routeRef.current !== '/chat/private') {
          navigate('/chat');
        }
      }
    },
    [alias, navigate]
  );

  const sendPrivateMessage = useCallback(
    async (text: string, attachmentFile?: File) => {
      if (!activePrivatePeer) return;
      try {
        let attachmentMeta: DecryptedChatMessage['attachment'] | undefined;
        if (attachmentFile) {
          const fileMeta: FileMetadata = {
            id: crypto.randomUUID(),
            name: sanitizeFileName(attachmentFile.name),
            size: attachmentFile.size,
            type: attachmentFile.type || 'application/octet-stream',
          };
          attachmentMeta = {
            fileId: fileMeta.id,
            name: fileMeta.name,
            size: fileMeta.size,
          };
          webrtcRef.current?.sendFileToPeer(activePrivatePeer.peerId, attachmentFile, fileMeta);
        }

        const msg = await webrtcRef.current?.sendEncryptedChatMessage(
          activePrivatePeer.peerId,
          text,
          undefined,
          attachmentMeta
        );
        if (msg) {
          setMessages((prev) => [...prev, msg]);
        }
      } catch (err) {
        setLastErrorBanner(
          err instanceof Error ? err.message : 'Unable to send encrypted message.'
        );
      }
    },
    [activePrivatePeer]
  );

  const sendGroupRoomMessage = useCallback(
    async (text: string, attachmentFile?: File) => {
      if (!activeChatRoom) return;
      const otherParticipants = activeChatRoom.participants.filter((p) => p.peerId !== peerId);
      if (otherParticipants.length === 0) {
        setLastErrorBanner('No other approved participants are in this group chat room yet.');
        return;
      }

      const sharedMsgId = crypto.randomUUID();
      let sharedFileMeta: FileMetadata | undefined;
      let sharedAttachmentMeta: DecryptedChatMessage['attachment'] | undefined;

      if (attachmentFile) {
        sharedFileMeta = {
          id: crypto.randomUUID(),
          name: sanitizeFileName(attachmentFile.name),
          size: attachmentFile.size,
          type: attachmentFile.type || 'application/octet-stream',
        };
        sharedAttachmentMeta = {
          fileId: sharedFileMeta.id,
          name: sharedFileMeta.name,
          size: sharedFileMeta.size,
        };
      }

      let recordedLocal = false;
      for (const participant of otherParticipants) {
        try {
          if (attachmentFile && sharedFileMeta) {
            webrtcRef.current?.sendFileToPeer(
              participant.peerId,
              attachmentFile,
              sharedFileMeta,
              activeChatRoom.roomId
            );
          }

          const msg = await webrtcRef.current?.sendEncryptedChatMessage(
            participant.peerId,
            text,
            activeChatRoom.roomId,
            sharedAttachmentMeta,
            sharedMsgId
          );
          if (msg && !recordedLocal) {
            recordedLocal = true;
            setMessages((prev) => [...prev, msg]);
          }
        } catch (err) {
          setLastErrorBanner(
            err instanceof Error ? err.message : `Failed to deliver to ${participant.alias}`
          );
        }
      }
    },
    [activeChatRoom, peerId]
  );

  const notifyTyping = useCallback(
    (isTyping: boolean, isGroup = false) => {
      if (isGroup && activeChatRoom) {
        for (const p of activeChatRoom.participants) {
          if (p.peerId !== peerId) {
            webrtcRef.current?.sendTypingState(p.peerId, isTyping, activeChatRoom.roomId);
          }
        }
      } else if (activePrivatePeer) {
        webrtcRef.current?.sendTypingState(activePrivatePeer.peerId, isTyping);
      }
    },
    [activeChatRoom, activePrivatePeer, peerId]
  );

  const cancelTransfer = useCallback((transferId: string) => {
    webrtcRef.current?.cancelTransfer(transferId);
  }, []);

  const dismissErrorBanner = useCallback(() => {
    setLastErrorBanner(null);
  }, []);

  const updateAdConfig = useCallback((patch: Partial<AdvertisingConfig>) => {
    setAdConfig((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleAdsEnabled = useCallback(() => {
    setAdConfig((prev) => ({ ...prev, enabled: !prev.enabled }));
  }, []);

  return (
    <ShareFlowContext.Provider
      value={{
        route,
        navigate,
        theme,
        toggleTheme,
        adConfig,
        updateAdConfig,
        toggleAdsEnabled,
        socketConnected,
        peerId,
        alias,
        statusNote,
        updateAliasAndNote,
        e2eeFingerprint,
        turnConfigured,
        iceConfig,
        purgeSessionAndRotateKeys,
        stagedFiles,
        fileValidationError,
        addFilesToSelection,
        removeStagedFile,
        clearStagedFiles,
        quickShareSession,
        createQuickShareSession,
        joinQuickShareByCode,
        respondQuickShareApproval,
        startQuickShareTransfer,
        closeQuickShareSession,
        activeShareRoom,
        activeChatRoom,
        roomPendingApproval,
        createRoom,
        requestJoinRoom,
        resolveRoomJoinRequest,
        removeRoomParticipant,
        closeRoom,
        announceFilesInShareRoom,
        sendRoomFilesToPeer,
        peerConnections,
        transfers,
        cancelTransfer,
        lastErrorBanner,
        dismissErrorBanner,
        onlinePeers,
        nearbyPeers,
        nearbyOptedIn,
        selfNearbyCoords,
        enableNearbyVisibility,
        disableNearbyVisibility,
        incomingChatRequests,
        activePrivatePeer,
        setActivePrivatePeer,
        sendChatConnectionRequest,
        respondToChatRequest,
        messages,
        typingPeers,
        sendPrivateMessage,
        sendGroupRoomMessage,
        notifyTyping,
      }}
    >
      {children}
    </ShareFlowContext.Provider>
  );
}

export function useShareFlow(): ShareFlowContextValue {
  const ctx = useContext(ShareFlowContext);
  if (!ctx) {
    throw new Error('useShareFlow must be used within a ShareFlowProvider');
  }
  return ctx;
}
