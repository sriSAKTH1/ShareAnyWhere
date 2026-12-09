import React from 'react';
import { ChevronRight, ShieldAlert } from 'lucide-react';
import { useShareFlow } from '../context/ShareFlowContext';

const ROUTE_LABELS: Record<string, { module?: { label: string; path: string }; current: string }> = {
  '/': { current: 'Overview' },
  '/share': { current: 'SHARE' },
  '/share/quick': {
    module: { label: 'SHARE', path: '/share' },
    current: 'Quick Share',
  },
  '/share/create-room': {
    module: { label: 'SHARE', path: '/share' },
    current: 'Share Rooms',
  },
  '/share/join-room': {
    module: { label: 'SHARE', path: '/share' },
    current: 'Join with Code or QR',
  },
  '/share/transfer': {
    module: { label: 'SHARE', path: '/share' },
    current: 'Transfers',
  },
  '/chat': { current: 'CHAT' },
  '/chat/nearby': {
    module: { label: 'CHAT', path: '/chat' },
    current: 'Nearby Map',
  },
  '/chat/online': {
    module: { label: 'CHAT', path: '/chat' },
    current: 'Online Peers',
  },
  '/chat/private': {
    module: { label: 'CHAT', path: '/chat' },
    current: 'Private Chat',
  },
  '/chat/create-room': {
    module: { label: 'CHAT', path: '/chat' },
    current: 'Group Room',
  },
  '/chat/join-room': {
    module: { label: 'CHAT', path: '/chat' },
    current: 'Join Group',
  },
  '/settings': { current: 'Settings' },
};

export function WorkspaceBreadcrumbs() {
  const { route, navigate } = useShareFlow();

  const meta = route.startsWith('/connect/')
    ? {
        module: { label: 'SHARE', path: '/share' },
        current: `Connect (${route.replace('/connect/', '')})`,
      }
    : ROUTE_LABELS[route] || { current: 'Overview' };

  return (
    <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-[#E3E2DE] dark:border-[#2F2F2F] text-xs">
      <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-[#787774] dark:text-[#9B9A97]">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="hover:text-[#37352F] dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] rounded px-1 py-0.5 transition-colors"
        >
          ShareAnyWhere
        </button>

        {meta.module && (
          <>
            <ChevronRight className="w-3.5 h-3.5 text-[#787774] shrink-0" aria-hidden="true" />
            <button
              type="button"
              onClick={() => navigate(meta.module!.path)}
              className="hover:text-[#37352F] dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] rounded px-1 py-0.5 transition-colors"
            >
              {meta.module.label}
            </button>
          </>
        )}

        <ChevronRight className="w-3.5 h-3.5 text-[#787774] shrink-0" aria-hidden="true" />
        <span
          aria-current="page"
          className="font-semibold text-[#37352F] dark:text-white px-1 py-0.5"
        >
          {meta.current}
        </span>
      </nav>
    </div>
  );
}

export function SignalingOfflineNotice() {
  const { socketConnected } = useShareFlow();
  if (socketConnected) return null;

  return (
    <div
      role="alert"
      className="rounded-md border border-amber-500/40 bg-amber-500/10 p-4 flex items-start gap-3 text-xs text-amber-900 dark:text-amber-200"
    >
      <ShieldAlert className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
      <div className="space-y-1">
        <div className="font-semibold">
          Reconnecting to ShareAnyWhere network...
        </div>
        <p className="text-amber-800/90 dark:text-amber-300/90 leading-relaxed">
          File selection and local workspace controls remain available while establishing a live peer signaling connection.
        </p>
      </div>
    </div>
  );
}
