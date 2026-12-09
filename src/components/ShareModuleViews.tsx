import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Download,
  FileText,
  FolderPlus,
  QrCode,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  UserCheck,
  UserMinus,
  Users,
  X,
} from 'lucide-react';
import { useShareFlow } from '../context/ShareFlowContext';
import { MAX_TOTAL_SHARE_BYTES } from '../shared/contracts';
import { formatBytes, formatCountdown } from '../utils/formatters';
import {
  extractCodeFromQrPayload,
  QrCodeDisplay,
  QrCodeScannerModal,
} from './QrCodeTools';
import { saveReceivedFile } from '../services/webrtcManager';

type FileCategoryFilter = 'all' | 'media' | 'docs' | 'other';

function classifyMime(type: string, name: string): FileCategoryFilter {
  const lower = (type + ' ' + name).toLowerCase();
  if (
    lower.includes('image') ||
    lower.includes('video') ||
    lower.includes('audio') ||
    /\.(png|jpg|jpeg|webp|gif|svg|mp4|mov|mp3|wav)$/.test(lower)
  ) {
    return 'media';
  }
  if (
    lower.includes('text') ||
    lower.includes('pdf') ||
    lower.includes('json') ||
    lower.includes('markdown') ||
    /\.(txt|md|pdf|doc|docx|csv|json|ts|tsx|js|html|css)$/.test(lower)
  ) {
    return 'docs';
  }
  return 'other';
}

export function FileDropzonePanel() {
  const {
    stagedFiles,
    fileValidationError,
    addFilesToSelection,
    removeStagedFile,
    clearStagedFiles,
  } = useShareFlow();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<FileCategoryFilter>('all');

  const totalBytes = stagedFiles.reduce((acc, f) => acc + f.meta.size, 0);
  const usagePercent = Math.min(100, (totalBytes / MAX_TOTAL_SHARE_BYTES) * 100);
  const remainingBytes = Math.max(0, MAX_TOTAL_SHARE_BYTES - totalBytes);

  const filteredFiles = useMemo(() => {
    return stagedFiles.filter((entry) => {
      const matchesQuery =
        !searchQuery.trim() ||
        entry.meta.name.toLowerCase().includes(searchQuery.trim().toLowerCase());
      const matchesCat =
        categoryFilter === 'all' ||
        classifyMime(entry.meta.type, entry.meta.name) === categoryFilter;
      return matchesQuery && matchesCat;
    });
  }, [categoryFilter, searchQuery, stagedFiles]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFilesToSelection(e.dataTransfer.files);
    }
  };

  return (
    <div className="space-y-5">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
        role="button"
        tabIndex={0}
        aria-label="Drag and drop files here or press Enter to browse files up to 5 gigabytes"
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        className={`cursor-pointer rounded-md border-2 border-dashed p-8 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] ${
          isDragging
            ? 'border-[#37352F] dark:border-white bg-[#EFECE6] dark:bg-[#2A2A2A]'
            : 'border-[#D3D1CB] dark:border-[#373737] bg-[#F7F6F3] dark:bg-[#252525] hover:border-[#37352F] dark:hover:border-[#9B9A97]'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          aria-label="File selection input"
          onChange={(e) => {
            if (e.target.files) {
              addFilesToSelection(e.target.files);
              e.target.value = '';
            }
          }}
          className="hidden"
        />
        <div className="mx-auto w-11 h-11 rounded-md border border-[#E3E2DE] dark:border-[#373737] bg-white dark:bg-[#202020] flex items-center justify-center text-[#37352F] dark:text-white">
          <Upload className="w-5 h-5" />
        </div>
        <h3 className="mt-3 text-base font-semibold text-[#37352F] dark:text-white">
          Select or drag files to share
        </h3>
        <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
          Multiple files supported · Up to 5.00 GB total ({formatBytes(remainingBytes)} available)
        </p>

        <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
          <span className="px-4 py-1.5 text-xs font-semibold rounded-md bg-[#37352F] text-white dark:bg-[#2383E2]">
            Browse Files
          </span>
        </div>
      </div>

      {fileValidationError && (
        <div
          role="alert"
          className="p-3.5 rounded-md border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
        >
          {fileValidationError}
        </div>
      )}

      {stagedFiles.length > 0 && (
        <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h4 className="text-sm font-semibold text-[#37352F] dark:text-white">
                Selected Files
              </h4>
              <div className="mt-0.5 flex items-center gap-2 text-xs text-[#787774] dark:text-[#9B9A97] tabular-nums">
                <span>{stagedFiles.length} file{stagedFiles.length === 1 ? '' : 's'}</span>
                <span aria-hidden="true">·</span>
                <span>{formatBytes(totalBytes)} / 5.00 GB</span>
                <span aria-hidden="true">·</span>
                <span>{usagePercent.toFixed(2)}% used</span>
              </div>
            </div>

            <button
              type="button"
              onClick={clearStagedFiles}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#787774] dark:text-[#9B9A97] hover:text-red-600 dark:hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] transition-colors whitespace-nowrap shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clear All</span>
            </button>
          </div>

          <div
            role="progressbar"
            aria-valuenow={Math.round(usagePercent)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="5 GB file selection capacity usage"
            className="h-1.5 w-full rounded-full bg-[#E9E9E7] dark:bg-[#2F2F2F] overflow-hidden"
          >
            <div
              className="h-full bg-[#37352F] dark:bg-[#2383E2] transition-transform origin-left"
              style={{ transform: `scaleX(${Math.max(0.01, usagePercent / 100)})` }}
            />
          </div>

          {/* Filter & Search Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1 p-1 bg-[#E9E9E7] dark:bg-[#191919] rounded-md overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All Files' },
                  { id: 'docs', label: 'Documents' },
                  { id: 'media', label: 'Media' },
                  { id: 'other', label: 'Other' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCategoryFilter(tab.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    categoryFilter === tab.id
                      ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                      : 'text-[#787774] dark:text-[#9B9A97] hover:text-[#37352F] dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#787774] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter files..."
                aria-label="Filter staged files by filename"
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#37352F] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#37352F]"
              />
            </div>
          </div>

          <div className="divide-y divide-[#E3E2DE] dark:divide-[#2F2F2F] max-h-64 overflow-y-auto">
            {filteredFiles.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#787774] dark:text-[#9B9A97]">
                No files match the current filter.
              </div>
            ) : (
              filteredFiles.map((entry) => {
                const wasSanitized = entry.file.name !== entry.meta.name;
                return (
                  <div
                    key={entry.meta.id}
                    className="py-2.5 flex items-center justify-between gap-4 text-sm"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <FileText className="w-4 h-4 text-[#787774] shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium text-[#37352F] dark:text-white truncate">
                          {entry.meta.name}
                        </div>
                        <div className="text-xs text-[#787774] dark:text-[#9B9A97] flex flex-wrap items-center gap-2 tabular-nums">
                          <span>{formatBytes(entry.meta.size)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{entry.meta.type || 'application/octet-stream'}</span>
                          {wasSanitized && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-teal-600 dark:text-teal-400">
                                Filename sanitized
                              </span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => removeStagedFile(entry.meta.id)}
                      className="p-1.5 rounded-md text-[#787774] hover:text-red-600 dark:hover:text-red-400 hover:bg-white dark:hover:bg-[#202020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] shrink-0"
                      aria-label={`Remove ${entry.meta.name}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function ShareHubView() {
  const {
    stagedFiles,
    quickShareSession,
    createQuickShareSession,
    respondQuickShareApproval,
    closeQuickShareSession,
    joinQuickShareByCode,
    requestJoinRoom,
    activeShareRoom,
    transfers,
    cancelTransfer,
    peerId,
  } = useShareFlow();

  const [activeTab, setActiveTab] = useState<'send-receive' | 'rooms' | 'transfers'>(
    'send-receive'
  );
  const [creatingCode, setCreatingCode] = useState(false);
  const [joinCodeInput, setJoinCodeInput] = useState('');
  const [joining, setJoining] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleGenerateQuickCode = async () => {
    setFeedback(null);
    setCreatingCode(true);
    const res = await createQuickShareSession();
    setCreatingCode(false);
    if (!res.ok) {
      setFeedback(res.error || 'Could not generate 6-digit transfer code.');
    }
  };

  useEffect(() => {
    if (activeShareRoom && activeTab === 'send-receive' && !quickShareSession) {
      setActiveTab('rooms');
    }
  }, [activeShareRoom, activeTab, quickShareSession]);

  const handleJoinByCode = async (codeToJoin: string) => {
    const clean = extractCodeFromQrPayload(codeToJoin)
      .replace(/[^A-Z0-9]/gi, '')
      .toUpperCase()
      .slice(0, 8);
    if (clean.length < 6) {
      setFeedback('Please enter a valid 6-digit Quick Share code or 6-character Room code.');
      return;
    }
    setFeedback(null);
    setJoining(true);
    if (/^[0-9]{6}$/.test(clean)) {
      const qsRes = await joinQuickShareByCode(clean);
      if (qsRes.ok) {
        setJoining(false);
        setJoinCodeInput('');
        setFeedback('Connected to Quick Share session. Waiting for sender approval.');
        return;
      }
    }
    const roomRes = await requestJoinRoom(clean, 'share');
    setJoining(false);
    if (roomRes.ok) {
      setJoinCodeInput('');
      setActiveTab('rooms');
      setFeedback('Join request sent to Share Room owner. Waiting for approval.');
    } else {
      setFeedback(roomRes.error || 'Code not found or expired.');
    }
  };

  const isSender = quickShareSession ? quickShareSession.senderPeerId === peerId : true;
  const joinUrl = quickShareSession
    ? `${window.location.origin}/connect/${quickShareSession.code}`
    : '';

  return (
    <div className="space-y-4">
      {feedback && (
        <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] px-4 py-2.5 flex items-center justify-between text-xs text-[#37352F] dark:text-[#E3E2E0]">
          <span>{feedback}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-[#787774] hover:text-[#37352F] dark:hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Full-Page Notion-Style Share Workspace */}
      <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] overflow-hidden min-h-[680px] flex flex-col">
        {/* Top Share Header & Mode Switcher */}
        <div className="px-5 py-4 border-b border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#1C1C1C] flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-[#787774] dark:text-[#9B9A97]">
              SHARE · Direct Peer-to-Peer File Transfer (Up to 5 GB)
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-[#37352F] dark:text-white">
              File Sharing Workspace
            </h1>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-md bg-[#E9E9E7] dark:bg-[#252525] text-xs font-medium">
            <button
              type="button"
              onClick={() => setActiveTab('send-receive')}
              className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap ${
                activeTab === 'send-receive'
                  ? 'bg-white dark:bg-[#2F2F2F] text-[#37352F] dark:text-white font-semibold shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              Send & Receive (Quick Share)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('rooms')}
              className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap ${
                activeTab === 'rooms'
                  ? 'bg-white dark:bg-[#2F2F2F] text-[#37352F] dark:text-white font-semibold shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              Share Rooms {activeShareRoom ? `(${activeShareRoom.code})` : '(Up to 5 Peers)'}
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('transfers')}
              className={`px-3 py-1.5 rounded transition-colors whitespace-nowrap ${
                activeTab === 'transfers'
                  ? 'bg-white dark:bg-[#2F2F2F] text-[#37352F] dark:text-white font-semibold shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              Transfers ({transfers.length})
            </button>
          </div>
        </div>

        {/* Full-Page Body */}
        <div className="flex-1 p-5 sm:p-6">
          {activeTab === 'send-receive' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 7 Columns: Send Files (Drag & Drop + 6-Digit Code & QR Generator) */}
              <div className="lg:col-span-7 space-y-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#37352F] dark:text-white">
                    1. Send Files (Up to 5.00 GB)
                  </h2>
                  <button
                    type="button"
                    disabled={stagedFiles.length === 0 || creatingCode}
                    onClick={handleGenerateQuickCode}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>
                      {creatingCode
                        ? 'Generating Code...'
                        : quickShareSession
                        ? 'Regenerate 6-Digit Code'
                        : 'Generate 6-Digit Code & QR'}
                    </span>
                  </button>
                </div>

                <FileDropzonePanel />

                {/* Active Quick Share Session Card (6-Digit Code, QR, 10m Countdown & Explicit Approval) */}
                {quickShareSession && (
                  <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="text-xs font-semibold text-[#787774] dark:text-[#9B9A97]">
                          {isSender
                            ? 'One-Time 6-Digit Transfer Code (10-Minute Waiting Window)'
                            : `Connected to Sender ${quickShareSession.senderAlias}`}
                        </div>
                        <div className="mt-1 flex items-center gap-3">
                          <span className="text-2xl font-mono font-bold tracking-widest text-[#37352F] dark:text-white tabular-nums">
                            {quickShareSession.code}
                          </span>
                          <span className="text-xs font-mono text-[#787774] tabular-nums">
                            Expires in {formatCountdown(quickShareSession.expiresAt, now)}
                          </span>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={closeQuickShareSession}
                        className="px-3 py-1.5 text-xs font-medium rounded border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#37352F] dark:text-white"
                      >
                        Cancel Session
                      </button>
                    </div>

                    {isSender && (
                      <QrCodeDisplay
                        value={joinUrl}
                        codeDisplay={quickShareSession.code}
                        label="Scan QR or Enter 6-Digit Code on Receiver"
                      />
                    )}

                    {/* Receiver Approval Prompt for Sender */}
                    {isSender &&
                      quickShareSession.status === 'approval_pending' &&
                      quickShareSession.receiverAlias && (
                        <div className="p-4 rounded-md border border-teal-500/40 bg-teal-500/10 flex flex-wrap items-center justify-between gap-3">
                          <div className="text-xs">
                            <div className="font-bold text-[#37352F] dark:text-white">
                              Receiver Requesting Approval: {quickShareSession.receiverAlias}
                            </div>
                            <div className="text-[#787774] dark:text-[#9B9A97]">
                              Approve to establish WebRTC DataChannel and start streaming 256 KB chunks.
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => respondQuickShareApproval(true)}
                              className="inline-flex items-center gap-1 px-3.5 py-1.5 text-xs font-semibold rounded bg-teal-600 text-white hover:bg-teal-500"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Approve & Send</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => respondQuickShareApproval(false)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020]"
                            >
                              <UserMinus className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </div>
                        </div>
                      )}
                  </div>
                )}
              </div>

              {/* Right 5 Columns: Receive Files (6-Digit Code / QR Scanner) + Live Transfer Stream Monitor */}
              <div className="lg:col-span-5 space-y-5">
                {/* Receive Card */}
                <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] p-5 space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-[#37352F] dark:text-white">
                      2. Receive Files (Code or QR)
                    </h2>
                    <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
                      Enter a sender’s 6-digit Quick Share or Share Room code, or scan their QR code.
                    </p>
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      handleJoinByCode(joinCodeInput);
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={joinCodeInput}
                      onChange={(e) =>
                        setJoinCodeInput(
                          e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 8)
                        )
                      }
                      placeholder="6-digit or room code"
                      aria-label="Enter 6-digit transfer code or room code"
                      className="flex-1 px-3.5 py-2 text-sm font-mono tracking-widest uppercase rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#37352F] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#37352F]"
                    />
                    <button
                      type="submit"
                      disabled={joining || joinCodeInput.length < 6}
                      className="px-4 py-2 text-xs font-semibold rounded-md bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
                    >
                      {joining ? 'Joining...' : 'Connect'}
                    </button>
                  </form>

                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    className="w-full py-2 px-3 text-xs font-medium rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-[#37352F] dark:text-white hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A] inline-flex items-center justify-center gap-2"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>Scan QR Code with Camera or Image</span>
                  </button>
                </div>

                {/* Live Transfers Stream Panel */}
                <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-[#37352F] dark:text-white">
                      Active & Completed Transfers ({transfers.length})
                    </h3>
                    <span className="text-[11px] font-mono text-[#787774] tabular-nums">
                      256 KB Chunks · SHA-256
                    </span>
                  </div>

                  {transfers.length === 0 ? (
                    <div className="p-4 rounded border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] text-xs text-[#787774] dark:text-[#9B9A97]">
                      No transfers started yet. Stage files on the left and generate a 6-digit code, or enter a sender’s 6-digit code above to begin streaming.
                    </div>
                  ) : (
                    <div className="space-y-2.5 max-h-[360px] overflow-y-auto">
                      {transfers.map((item) => {
                        const pct =
                          item.fileSize > 0
                            ? Math.min(
                                100,
                                Math.round((item.bytesTransferred / item.fileSize) * 100)
                              )
                            : 100;
                        return (
                          <div
                            key={item.transferId}
                            className="p-3 rounded border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] space-y-2 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-[#37352F] dark:text-white truncate">
                                {item.fileName}
                              </span>
                              <span className="font-mono text-[11px] text-[#787774] tabular-nums shrink-0">
                                {pct}% · {item.status}
                              </span>
                            </div>

                            <div className="h-1.5 w-full rounded-full bg-[#E9E9E7] dark:bg-[#2F2F2F] overflow-hidden">
                              <div
                                className="h-full bg-[#37352F] dark:bg-[#2383E2]"
                                style={{ width: `${pct}%` }}
                              />
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#787774] tabular-nums">
                              <span>
                                {formatBytes(item.bytesTransferred)} / {formatBytes(item.fileSize)}
                              </span>
                              <div className="flex items-center gap-2">
                                {item.downloadUrl && item.status === 'completed' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      saveReceivedFile(item.downloadUrl!, item.fileName)
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#37352F] text-white dark:bg-[#2383E2] font-semibold"
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>Save File</span>
                                  </button>
                                )}
                                {(item.status === 'transferring' ||
                                  item.status === 'verifying') && (
                                  <button
                                    type="button"
                                    onClick={() => cancelTransfer(item.transferId)}
                                    className="text-red-600 hover:underline"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'rooms' && <ShareRoomView />}
          {activeTab === 'transfers' && <TransferMonitorView />}
        </div>
      </div>

      {scannerOpen && (
        <QrCodeScannerModal
          onClose={() => setScannerOpen(false)}
          onScanCode={(raw: string) => {
            setScannerOpen(false);
            const extracted = extractCodeFromQrPayload(raw);
            if (extracted) {
              setJoinCodeInput(extracted);
              handleJoinByCode(extracted);
            } else {
              setFeedback('No valid 6-digit ShareAnyWhere code found in QR payload.');
            }
          }}
        />
      )}
    </div>
  );
}

export function QuickShareView() {
  const {
    stagedFiles,
    quickShareSession,
    createQuickShareSession,
    respondQuickShareApproval,
    closeQuickShareSession,
    navigate,
    peerId,
  } = useShareFlow();

  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleGenerateCode = async () => {
    setError(null);
    setCreating(true);
    const res = await createQuickShareSession();
    setCreating(false);
    if (!res.ok) {
      setError(res.error || 'Could not generate transfer code.');
    }
  };

  const joinUrl = quickShareSession
    ? `${window.location.origin}/connect/${quickShareSession.code}`
    : '';

  const isSender = quickShareSession ? quickShareSession.senderPeerId === peerId : true;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            SHARE / Quick Share
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            Quick Share (One-Time Code & QR)
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            10-minute waiting timer applies only while waiting for the receiver. Once transfer starts, the timer never interrupts an active stream.
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => navigate('/share/join-room')}
            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
          >
            I Have a Code to Receive
          </button>
        </div>
      </div>

      {!quickShareSession && (
        <>
          <FileDropzonePanel />

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3">
            <button
              type="button"
              disabled={stagedFiles.length === 0 || creating}
              onClick={handleGenerateCode}
              className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
            >
              {creating ? 'Generating Cryptographic Code...' : 'Generate 6-Digit One-Time Code'}
            </button>
          </div>
        </>
      )}

      {quickShareSession && (
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Session Status · {quickShareSession.files.length} file{quickShareSession.files.length === 1 ? '' : 's'} ({formatBytes(quickShareSession.totalBytes)})
                </div>
                <h2 className="mt-1 text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {quickShareSession.status === 'waiting' && 'Waiting for Receiver Connection'}
                  {quickShareSession.status === 'approval_pending' && 'Receiver Requesting Approval'}
                  {quickShareSession.status === 'approved' && 'Approved — Establishing WebRTC DataChannel'}
                  {quickShareSession.status === 'transferring' && 'Direct P2P Transfer in Progress'}
                  {quickShareSession.status === 'completed' && 'Transfer Completed'}
                  {quickShareSession.status === 'expired' && 'Waiting Window Expired'}
                </h2>
              </div>

              <div className="flex items-center gap-4">
                {!quickShareSession.transferStarted && quickShareSession.status === 'waiting' && (
                  <div className="text-right">
                    <div className="text-xs text-slate-500 dark:text-slate-400">
                      Waiting Window Remaining
                    </div>
                    <div className="text-lg font-mono font-semibold text-teal-600 dark:text-teal-400 tabular-nums">
                      {formatCountdown(quickShareSession.expiresAt, now)}
                    </div>
                  </div>
                )}

                {quickShareSession.transferStarted && (
                  <div className="text-xs text-teal-600 dark:text-teal-400 font-medium">
                    Expiry timer locked (Transfer active)
                  </div>
                )}

                <button
                  type="button"
                  onClick={closeQuickShareSession}
                  className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
                >
                  Cancel Session
                </button>
              </div>
            </div>

            {isSender && quickShareSession.status === 'waiting' && (
              <QrCodeDisplay
                value={joinUrl}
                codeDisplay={quickShareSession.code}
                label="Quick Share Join QR Code"
              />
            )}

            {/* Explicit Sender Approval Prompt */}
            {isSender && quickShareSession.status === 'approval_pending' && (
              <div
                role="alert"
                className="rounded-xl border border-teal-500/40 bg-teal-500/5 p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-teal-600 dark:text-teal-400">
                      Explicit Sender Authorization Required
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-slate-100">
                      {quickShareSession.receiverAlias || 'Remote Peer'} entered your one-time join code
                    </h3>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      Peer ID: <span className="font-mono">{quickShareSession.receiverPeerId}</span> · Approving will open a direct WebRTC DataChannel and begin streaming {quickShareSession.files.length} file(s).
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => respondQuickShareApproval(true)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Approve & Start Direct Transfer</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => respondQuickShareApproval(false)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Reject Receiver</span>
                  </button>
                </div>
              </div>
            )}

            {!isSender && quickShareSession.status === 'approval_pending' && (
              <div
                role="status"
                aria-live="polite"
                className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-sm text-slate-700 dark:text-slate-300"
              >
                Connected to sender <span className="font-semibold">{quickShareSession.senderAlias}</span>. Waiting for the sender to explicitly approve the file transfer...
              </div>
            )}

            {/* File manifest summary */}
            <div className="border-t border-slate-200 dark:border-slate-800 pt-4">
              <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
                Session File Manifest
              </div>
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {quickShareSession.files.map((f) => (
                  <div key={f.id} className="py-2 flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                      {f.name}
                    </span>
                    <span className="text-slate-500 font-mono tabular-nums shrink-0">
                      {formatBytes(f.size)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function ShareRoomView() {
  const {
    activeShareRoom,
    createRoom,
    resolveRoomJoinRequest,
    removeRoomParticipant,
    closeRoom,
    announceFilesInShareRoom,
    sendRoomFilesToPeer,
    stagedFiles,
    peerId,
    navigate,
  } = useShareFlow();

  const [roomNameInput, setRoomNameInput] = useState('Design & Asset Drop');
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreating(true);
    const res = await createRoom('share', roomNameInput);
    setCreating(false);
    if (!res.ok) {
      setError(res.error || 'Could not create Share Room.');
    }
  };

  if (!activeShareRoom) {
    return (
      <div className="max-w-2xl space-y-6">
        <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            SHARE / Create Share Room
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            Create Temporary Share Room
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            Up to 5 participants maximum. All new members require explicit owner approval. Idle rooms automatically expire and purge all in-memory metadata.
          </p>
        </div>

        <form
          onSubmit={handleCreate}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
        >
          <div>
            <label
              htmlFor="share-room-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Temporary Room Title
            </label>
            <input
              id="share-room-name"
              type="text"
              required
              minLength={2}
              maxLength={48}
              value={roomNameInput}
              onChange={(e) => setRoomNameInput(e.target.value)}
              className="mt-1.5 w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
              placeholder="e.g. Sprint Build Artifacts"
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
              onClick={() => navigate('/share/join-room')}
              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded"
            >
              Already have a Room Code? Join existing room
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
            >
              <FolderPlus className="w-4 h-4" />
              <span>{creating ? 'Creating Room...' : 'Create Ephemeral Share Room'}</span>
            </button>
          </div>
        </form>
      </div>
    );
  }

  const isOwner = activeShareRoom.ownerPeerId === peerId;
  const inviteUrl = `${window.location.origin}/connect/${activeShareRoom.code}`;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Active Share Room · Code <span className="font-mono font-semibold text-slate-800 dark:text-slate-200">{activeShareRoom.code}</span> · {activeShareRoom.participants.length} / {activeShareRoom.maxParticipants} participants
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            {activeShareRoom.roomName}
          </h1>
        </div>

        <div className="flex items-center gap-3">
          {isOwner ? (
            <button
              type="button"
              onClick={() => closeRoom(activeShareRoom.roomId)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-500 transition-colors whitespace-nowrap shrink-0"
            >
              Close Room & Purge Session
            </button>
          ) : (
            <button
              type="button"
              onClick={() => removeRoomParticipant(activeShareRoom.roomId, peerId)}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
            >
              Leave Room
            </button>
          )}
        </div>
      </div>

      <QrCodeDisplay
        value={inviteUrl}
        codeDisplay={activeShareRoom.code}
        label="Share Room Invite QR"
      />

      {/* Owner Approval Queue */}
      {isOwner && activeShareRoom.pendingRequests.length > 0 && (
        <div
          role="region"
          aria-label="Pending member join requests"
          className="rounded-xl border border-teal-500/40 bg-teal-500/5 p-5 space-y-3"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Pending Member Join Requests ({activeShareRoom.pendingRequests.length})
          </h3>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {activeShareRoom.pendingRequests.map((req) => (
              <div
                key={req.requestId}
                className="py-2.5 flex items-center justify-between gap-4"
              >
                <div>
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {req.alias}
                  </div>
                  <div className="text-xs font-mono text-slate-500">
                    {req.peerId}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      resolveRoomJoinRequest(activeShareRoom.roomId, req.peerId, true)
                    }
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 whitespace-nowrap shrink-0"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      resolveRoomJoinRequest(activeShareRoom.roomId, req.peerId, false)
                    }
                    className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0"
                  >
                    Decline
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Participants & P2P File Push */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-stretch">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Approved Room Participants ({activeShareRoom.participants.length} / 5)
            </h3>
            <Users className="w-4 h-4 text-slate-400" />
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {activeShareRoom.participants.map((p) => (
              <div
                key={p.peerId}
                className="py-3 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                    {p.alias} {p.peerId === peerId ? '(You)' : ''}
                  </div>
                  <div className="text-xs text-slate-500 flex items-center gap-2">
                    <span className="capitalize">{p.role}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{p.peerId}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {p.peerId !== peerId && stagedFiles.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        sendRoomFilesToPeer(p.peerId);
                        navigate('/share/transfer');
                      }}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 whitespace-nowrap shrink-0"
                    >
                      Send {stagedFiles.length} File{stagedFiles.length === 1 ? '' : 's'}
                    </button>
                  )}

                  {isOwner && p.peerId !== peerId && (
                    <button
                      type="button"
                      onClick={() => removeRoomParticipant(activeShareRoom.roomId, p.peerId)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 dark:hover:text-red-400"
                      title="Remove participant"
                      aria-label={`Remove ${p.alias}`}
                    >
                      <UserMinus className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Announced File Manifests in Room
            </h3>
            {stagedFiles.length > 0 && (
              <button
                type="button"
                onClick={announceFilesInShareRoom}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                Announce My {stagedFiles.length} File(s)
              </button>
            )}
          </div>

          {activeShareRoom.sharedFilesManifest.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
              No file manifests announced yet. Select files below and click "Announce" or push directly to any participant.
            </p>
          ) : (
            <div className="space-y-3">
              {activeShareRoom.sharedFilesManifest.map((manifest) => (
                <div
                  key={manifest.ownerPeerId}
                  className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2"
                >
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    {manifest.ownerAlias}
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/60">
                    {manifest.files.map((f) => (
                      <div
                        key={f.id}
                        className="py-1 flex items-center justify-between text-xs"
                      >
                        <span className="text-slate-700 dark:text-slate-300 truncate">
                          {f.name}
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums shrink-0">
                          {formatBytes(f.size)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <FileDropzonePanel />
    </div>
  );
}

export function JoinShareOrRoomView({ defaultMode = 'share' }: { defaultMode?: 'share' | 'chat' }) {
  const {
    joinQuickShareByCode,
    requestJoinRoom,
    roomPendingApproval,
    quickShareSession,
  } = useShareFlow();

  const [codeInput, setCodeInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  const handleConnectCode = async (rawCode: string) => {
    const clean = extractCodeFromQrPayload(rawCode);
    setCodeInput(clean);
    setError(null);
    setLoading(true);

    // If 6 numeric digits, try Quick Share first, then fall back to Room
    if (/^[0-9]{6}$/.test(clean) && defaultMode === 'share') {
      const qsRes = await joinQuickShareByCode(clean);
      if (qsRes.ok) {
        setLoading(false);
        return;
      }
      setError(qsRes.error || 'Could not join Quick Share session.');
      setLoading(false);
      return;
    }

    const roomRes = await requestJoinRoom(clean);
    setLoading(false);
    if (!roomRes.ok) {
      setError(roomRes.error || 'Invalid or expired code.');
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      <div className="border-b border-slate-200 dark:border-slate-800 pb-5">
        <div className="text-xs text-slate-500 dark:text-slate-400">
          {defaultMode === 'share' ? 'SHARE / Join with Code or QR' : 'CHAT / Join Group Room'}
        </div>
        <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
          {defaultMode === 'share'
            ? 'Join Quick Share or Share Room'
            : 'Join Encrypted Group Chat Room'}
        </h1>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
          Enter a 6-digit Quick Share transfer code or a 6-character alphanumeric Room code, or scan a peer’s QR code.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleConnectCode(codeInput);
        }}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5"
      >
        <div>
          <label
            htmlFor="join-code-input"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            One-Time Transfer Code or Room Code
          </label>
          <div className="mt-1.5 flex items-center gap-3">
            <input
              id="join-code-input"
              type="text"
              required
              maxLength={12}
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder={defaultMode === 'share' ? 'e.g. 482910 or K9M4P2' : 'e.g. K9M4P2'}
              className="w-full px-4 py-2.5 text-lg font-mono tracking-widest uppercase rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-3 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
            >
              <QrCode className="w-4 h-4" />
              <span>Scan QR</span>
            </button>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {roomPendingApproval && (
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-lg border border-teal-500/30 bg-teal-500/5 text-xs text-slate-700 dark:text-slate-200 space-y-1"
          >
            <div className="font-semibold text-teal-600 dark:text-teal-400">
              Awaiting Room Owner Approval
            </div>
            <div>
              Your request to join <span className="font-semibold">{roomPendingApproval.roomName}</span> has been delivered. You will connect automatically once the owner approves.
            </div>
          </div>
        )}

        {quickShareSession && quickShareSession.status === 'approval_pending' && (
          <div
            role="status"
            aria-live="polite"
            className="p-4 rounded-lg border border-teal-500/30 bg-teal-500/5 text-xs text-slate-700 dark:text-slate-200 space-y-1"
          >
            <div className="font-semibold text-teal-600 dark:text-teal-400">
              Awaiting Sender Approval
            </div>
            <div>
              Connected to <span className="font-semibold">{quickShareSession.senderAlias}</span> ({quickShareSession.files.length} files, {formatBytes(quickShareSession.totalBytes)}). Waiting for sender confirmation...
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={loading || codeInput.trim().length < 6}
            className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
          >
            {loading ? 'Requesting Connection...' : 'Request Peer Connection'}
          </button>
        </div>
      </form>

      {scannerOpen && (
        <QrCodeScannerModal
          onClose={() => setScannerOpen(false)}
          onScanCode={(scanned) => {
            setScannerOpen(false);
            handleConnectCode(scanned);
          }}
        />
      )}
    </div>
  );
}

export function TransferMonitorView() {
  const { transfers, cancelTransfer, peerConnections, turnConfigured, navigate } = useShareFlow();
  const [filterTab, setFilterTab] = useState<'all' | 'sending' | 'receiving' | 'completed'>('all');

  const filteredTransfers = transfers.filter((t) => {
    if (filterTab === 'all') return true;
    if (filterTab === 'sending') return t.direction === 'sending';
    if (filterTab === 'receiving') return t.direction === 'receiving';
    if (filterTab === 'completed') return t.status === 'completed';
    return true;
  });

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-5">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            SHARE / Direct WebRTC DataChannel Monitor
          </div>
          <h1 className="mt-1 text-2xl font-bold text-slate-900 dark:text-slate-100">
            Active & Completed File Transfers
          </h1>
          <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
            256 KB chunk streaming · Buffered backpressure flow control · SHA-256 integrity verification · File System Access API saving
          </p>
        </div>

        {/* Segmented filter tabs */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'sending', label: 'Sending' },
              { id: 'receiving', label: 'Receiving' },
              { id: 'completed', label: 'Completed' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filterTab === tab.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Active WebRTC Transport Peers */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            WebRTC Peer Transport Links ({peerConnections.length})
          </h2>
          <span className="text-xs text-slate-500">
            {turnConfigured ? 'Direct P2P + Self-Hosted TURN Fallback Active' : 'Direct P2P Only (No TURN configured)'}
          </span>
        </div>

        {peerConnections.length === 0 ? (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            No active WebRTC peer transports open right now. Start a Quick Share or join a Share Room to establish a DataChannel.
          </p>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {peerConnections.map((pc) => (
              <div
                key={pc.peerId}
                className="py-2.5 flex flex-wrap items-center justify-between gap-4 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    {pc.alias}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-slate-500">{pc.peerId}</span>
                </div>
                <div className="flex items-center gap-3 text-slate-600 dark:text-slate-400">
                  <span>State: <strong className="text-slate-900 dark:text-slate-100">{pc.connectionState}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>{pc.usingTurnRelay ? 'TURN Relay' : 'Direct P2P'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{pc.e2eeVerified ? 'AES-GCM-256 E2EE' : 'DTLS Encrypted'}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Transfers table/cards */}
      {filteredTransfers.length === 0 ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-4">
          <div className="space-y-1">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              No File Transfers Matching Filter
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              Once a sender approves a Quick Share code or streams a file inside a Share Room, real-time 256 KB chunk progress and SHA-256 verification appear here.
            </p>
          </div>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/share/quick')}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 whitespace-nowrap shrink-0"
            >
              Start Quick Share
            </button>
            <button
              type="button"
              onClick={() => navigate('/share/join-room')}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
            >
              Receive Files with Code
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredTransfers.map((item) => {
            const pct =
              item.fileSize > 0
                ? Math.min(100, (item.bytesTransferred / item.fileSize) * 100)
                : 100;

            return (
              <div
                key={item.transferId}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.fileName}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className="capitalize">{item.direction}</span>
                      <span aria-hidden="true">·</span>
                      <span>Peer: {item.peerAlias}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatBytes(item.bytesTransferred)} / {formatBytes(item.fileSize)}</span>
                      {item.status === 'transferring' && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-teal-600 dark:text-teal-400">
                            {formatBytes(item.speedBytesPerSec)}/s
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 tabular-nums">
                      {pct.toFixed(1)}% · {item.status.toUpperCase()}
                    </span>

                    {item.status === 'transferring' && (
                      <button
                        type="button"
                        onClick={() => cancelTransfer(item.transferId)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 hover:bg-red-500/10 whitespace-nowrap shrink-0"
                      >
                        Cancel
                      </button>
                    )}

                    {item.status === 'completed' && item.downloadUrl && (
                      <button
                        type="button"
                        onClick={() => saveReceivedFile(item.downloadUrl!, item.fileName)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold rounded-lg bg-teal-600 text-white hover:bg-teal-500 whitespace-nowrap shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Save to Disk</span>
                      </button>
                    )}
                  </div>
                </div>

                <div
                  role="progressbar"
                  aria-valuenow={Math.round(pct)}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`Transfer progress for ${item.fileName}`}
                  className="h-2 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
                >
                  <div
                    className={`h-full transition-transform origin-left ${
                      item.status === 'failed' || item.status === 'cancelled'
                        ? 'bg-red-500'
                        : item.status === 'completed'
                        ? 'bg-emerald-500'
                        : 'bg-teal-500'
                    }`}
                    style={{ transform: `scaleX(${Math.max(0.01, pct / 100)})` }}
                  />
                </div>

                {item.integrityVerified && item.sha256 && (
                  <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-400 font-mono">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span className="truncate">SHA-256 Verified: {item.sha256}</span>
                  </div>
                )}

                {item.error && (
                  <div role="alert" className="text-xs text-red-600 dark:text-red-400">
                    {item.error}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ConnectByCodeRouteView({ code }: { code: string }) {
  const { joinQuickShareByCode, requestJoinRoom, navigate } = useShareFlow();
  const [statusMsg, setStatusMsg] = useState(`Connecting with code ${code}...`);
  const [error, setError] = useState<string | null>(null);
  const attemptedRef = useRef(false);

  useEffect(() => {
    if (attemptedRef.current) return;
    attemptedRef.current = true;

    async function run() {
      const clean = code.trim().toUpperCase();
      if (/^[0-9]{6}$/.test(clean)) {
        const res = await joinQuickShareByCode(clean);
        if (res.ok) {
          setStatusMsg('Joined Quick Share session. Waiting for sender approval...');
          navigate('/share/quick');
          return;
        }
        setError(res.error || 'Quick Share code expired or invalid.');
      } else {
        const res = await requestJoinRoom(clean);
        if (res.ok) {
          setStatusMsg('Join request sent to room owner. Waiting for approval...');
          navigate('/share/join-room');
          return;
        }
        setError(res.error || 'Room code expired or invalid.');
      }
    }

    run();
  }, [code, joinQuickShareByCode, navigate, requestJoinRoom]);

  return (
    <div className="max-w-lg mx-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
      <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
        Direct Code Connection ({code})
      </h1>
      <p className="text-xs text-slate-600 dark:text-slate-400">{statusMsg}</p>
      {error && (
        <div
          role="alert"
          className="p-3 rounded-lg border border-red-500/30 bg-red-500/10 text-xs text-red-700 dark:text-red-300"
        >
          {error}
        </div>
      )}
      <button
        type="button"
        onClick={() => navigate('/share/join-room')}
        className="px-4 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
      >
        Go to Manual Code Entry
      </button>
    </div>
  );
}
