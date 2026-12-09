/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Activity,
  ArrowLeft,
  FolderPlus,
  Lock,
  MapPin,
  Menu,
  MessageSquare,
  Moon,
  QrCode,
  Share2,
  Sun,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { ShareFlowProvider, useShareFlow } from './context/ShareFlowContext';
import {
  ConnectByCodeRouteView,
  JoinShareOrRoomView,
  QuickShareView,
  ShareHubView,
  ShareRoomView,
  TransferMonitorView,
} from './components/ShareModuleViews';
import {
  ChatHubView,
  GroupChatRoomView,
  NearbyPeopleView,
  OnlinePeopleView,
  PrivateChatView,
} from './components/ChatModuleViews';
import { LandingView, SettingsView } from './components/LandingAndSettingsViews';
import {
  SignalingOfflineNotice,
  WorkspaceBreadcrumbs,
} from './components/ReusableUi';
import {
  DesktopSkyscraperAdRail,
  DesktopTabletBottomBannerAd,
  MobileFixedBottomBannerAd,
} from './components/AdvertisingLayout';

function ShareFlowShell() {
  const {
    route,
    navigate,
    theme,
    toggleTheme,
    adConfig,
    updateAdConfig,
    lastErrorBanner,
    dismissErrorBanner,
    transfers,
    incomingChatRequests,
  } = useShareFlow();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeTransfersCount = transfers.filter(
    (t) => t.status === 'transferring' || t.status === 'verifying'
  ).length;

  const isHomeRoute = route === '/' || route === '';
  const isShareModule = route.startsWith('/share') || route.startsWith('/connect/');
  const isChatModule = route.startsWith('/chat');

  const handleNav = (target: string) => {
    navigate(target);
    setMobileMenuOpen(false);
  };

  const handleDisableAdsQuick = () => {
    updateAdConfig({ enabled: false });
  };

  const renderRouteContent = () => {
    if (isHomeRoute) return <LandingView />;
    if (route === '/share') return <ShareHubView />;
    if (route === '/share/quick') return <QuickShareView />;
    if (route === '/share/create-room') return <ShareRoomView />;
    if (route === '/share/join-room') return <JoinShareOrRoomView defaultMode="share" />;
    if (route === '/share/transfer') return <TransferMonitorView />;
    if (route === '/chat') return <ChatHubView />;
    if (route === '/chat/nearby') return <NearbyPeopleView />;
    if (route === '/chat/online') return <OnlinePeopleView />;
    if (route === '/chat/private') return <PrivateChatView />;
    if (route === '/chat/create-room') return <GroupChatRoomView />;
    if (route === '/chat/join-room') return <JoinShareOrRoomView defaultMode="chat" />;
    if (route === '/settings') return <SettingsView />;
    if (route.startsWith('/connect/')) {
      const code = decodeURIComponent(route.replace('/connect/', '').split('/')[0] || '');
      return <ConnectByCodeRouteView code={code} />;
    }
    return <LandingView />;
  };

  const isMobilePreviewLocked = adConfig.viewportMode === 'mobile';
  const mobileFixedAdActive = adConfig.enabled && adConfig.showMobileFixedBanner;
  const mobileBottomPaddingClass = mobileFixedAdActive
    ? adConfig.mobileBannerSize === '320x100'
      ? isMobilePreviewLocked
        ? 'pb-36'
        : 'pb-36 md:pb-10'
      : isMobilePreviewLocked
      ? 'pb-24'
      : 'pb-24 md:pb-10'
    : 'pb-10';

  return (
    <div
      className={`min-h-screen flex flex-col bg-[#F7F6F3] text-[#37352F] dark:bg-[#191919] dark:text-[#FFFFFFCF] ${mobileBottomPaddingClass}`}
    >
      {/* Keyboard Accessibility Skip Link */}
      <a
        href="#main-workspace-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:rounded-md focus:bg-[#37352F] focus:text-white focus:text-xs focus:font-semibold"
      >
        Skip to main content
      </a>

      {/* Top Bar Contract: 3 zones separated by gap-8 in Notion Minimalist Style */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 px-6 py-3 border-b border-[#E9E9E7] dark:border-[#2F2F2F] bg-[#FFFFFF]/95 dark:bg-[#202020]/95 backdrop-blur">
        {/* Zone 1: Single text element wordmark */}
        <a
          href="/"
          onClick={(e) => {
            e.preventDefault();
            handleNav('/');
          }}
          className="text-base font-bold tracking-tight text-[#37352F] dark:text-[#FFFFFFCF] whitespace-nowrap shrink-0 font-display focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] dark:focus-visible:ring-white rounded"
        >
          ShareAnyWhere
        </a>

        {/* Zone 2: Clean single-line navigation links (SHARE · CHAT) */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-[#787774] dark:text-[#9B9A97]"
        >
          <a
            href="/share"
            onClick={(e) => {
              e.preventDefault();
              handleNav('/share');
            }}
            className={`hover:text-[#37352F] dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] rounded px-1 py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              isShareModule
                ? 'text-[#37352F] dark:text-white font-semibold underline decoration-[#37352F] dark:decoration-white underline-offset-4'
                : ''
            }`}
          >
            SHARE{activeTransfersCount > 0 ? ` (${activeTransfersCount})` : ''}
          </a>
          <a
            href="/chat"
            onClick={(e) => {
              e.preventDefault();
              handleNav('/chat');
            }}
            className={`hover:text-[#37352F] dark:hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] rounded px-1 py-0.5 transition-colors whitespace-nowrap shrink-0 ${
              isChatModule
                ? 'text-[#37352F] dark:text-white font-semibold underline decoration-[#37352F] dark:decoration-white underline-offset-4'
                : ''
            }`}
          >
            CHAT{incomingChatRequests.length > 0 ? ` (${incomingChatRequests.length})` : ''}
          </a>
        </nav>

        {/* Zone 3: Primary Action */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] text-[#37352F] dark:text-[#E3E2E0] hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A] transition-colors whitespace-nowrap shrink-0"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            <span>{theme === 'dark' ? 'Light' : 'Dark'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            className="md:hidden p-2 rounded-md border border-[#E9E9E7] dark:border-[#2F2F2F] text-[#37352F] dark:text-[#E3E2E0] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F]"
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        </div>
      </header>

      {/* Mobile Drawer Navigation: Strictly SHARE and CHAT */}
      {mobileMenuOpen && (
        <nav
          aria-label="Mobile navigation"
          className="md:hidden border-b border-[#E9E9E7] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] px-6 py-4 space-y-3"
        >
          <div className="grid grid-cols-2 gap-2 text-xs font-semibold">
            <button
              type="button"
              onClick={() => handleNav('/share')}
              className="p-3 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] text-left"
            >
              SHARE
            </button>
            <button
              type="button"
              onClick={() => handleNav('/chat')}
              className="p-3 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] text-left"
            >
              CHAT
            </button>
          </div>
          <div className="pt-2 border-t border-[#E9E9E7] dark:border-[#2F2F2F] flex items-center justify-between">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-2 text-xs font-medium text-[#787774] dark:text-[#9B9A97]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              <span>{theme === 'dark' ? 'Notion Light' : 'Notion Dark'}</span>
            </button>
          </div>
        </nav>
      )}

      {/* Contextual Module Bar: Shown ONLY after the user selects SHARE or CHAT (Hidden on Default Home View) */}
      {(isShareModule || isChatModule) && (
        <div className="border-b border-[#E9E9E7] dark:border-[#2F2F2F] bg-[#FFFFFF]/80 dark:bg-[#202020]/80 px-4 sm:px-6 py-2">
          <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 no-scrollbar">
              <button
                type="button"
                onClick={() => handleNav('/')}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md text-[#787774] dark:text-[#9B9A97] hover:text-[#37352F] dark:hover:text-white hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A] whitespace-nowrap shrink-0"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>SHARE · CHAT</span>
              </button>

              <span className="text-[#D3D1CB] dark:text-[#3F3F3F]" aria-hidden="true">
                |
              </span>

              {isShareModule && (
                <>
                  <ModulePillButton
                    active={route === '/share'}
                    onClick={() => handleNav('/share')}
                    icon={<Share2 className="w-3.5 h-3.5" />}
                    label="SHARE Home"
                  />
                  <ModulePillButton
                    active={route === '/share/quick'}
                    onClick={() => handleNav('/share/quick')}
                    icon={<Upload className="w-3.5 h-3.5" />}
                    label="Quick Share"
                  />
                  <ModulePillButton
                    active={route === '/share/create-room'}
                    onClick={() => handleNav('/share/create-room')}
                    icon={<FolderPlus className="w-3.5 h-3.5" />}
                    label="Share Rooms"
                  />
                  <ModulePillButton
                    active={route === '/share/join-room'}
                    onClick={() => handleNav('/share/join-room')}
                    icon={<QrCode className="w-3.5 h-3.5" />}
                    label="Join Code / QR"
                  />
                  <ModulePillButton
                    active={route === '/share/transfer'}
                    onClick={() => handleNav('/share/transfer')}
                    icon={<Activity className="w-3.5 h-3.5" />}
                    label={`Transfers${activeTransfersCount > 0 ? ` (${activeTransfersCount})` : ''}`}
                  />
                </>
              )}

              {isChatModule && (
                <>
                  <ModulePillButton
                    active={route === '/chat'}
                    onClick={() => handleNav('/chat')}
                    icon={<MessageSquare className="w-3.5 h-3.5" />}
                    label="CHAT Home"
                  />
                  <ModulePillButton
                    active={route === '/chat/nearby'}
                    onClick={() => handleNav('/chat/nearby')}
                    icon={<MapPin className="w-3.5 h-3.5" />}
                    label="Nearby Map"
                  />
                  <ModulePillButton
                    active={route === '/chat/online'}
                    onClick={() => handleNav('/chat/online')}
                    icon={<Users className="w-3.5 h-3.5" />}
                    label="Online Peers"
                  />
                  <ModulePillButton
                    active={route === '/chat/private'}
                    onClick={() => handleNav('/chat/private')}
                    icon={<Lock className="w-3.5 h-3.5" />}
                    label="Private Chat"
                  />
                  <ModulePillButton
                    active={route === '/chat/create-room'}
                    onClick={() => handleNav('/chat/create-room')}
                    icon={<Users className="w-3.5 h-3.5" />}
                    label="Group Room"
                  />
                  <ModulePillButton
                    active={route === '/chat/join-room'}
                    onClick={() => handleNav('/chat/join-room')}
                    icon={<QrCode className="w-3.5 h-3.5" />}
                    label="Join Group"
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Responsive Three-Column Desktop Layout + Centered Tablet/Mobile Workspace */}
      <div
        data-testid="shareflow-responsive-ad-grid"
        className={`flex-1 w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8 flex items-start justify-center gap-6 xl:gap-8 ${
          isMobilePreviewLocked ? 'max-w-[440px]' : 'max-w-[1440px]'
        }`}
      >
        {/* Column 1 (Desktop): Left Ad · 160 × 600 */}
        {adConfig.enabled && adConfig.showDesktopSidebars && (
          <DesktopSkyscraperAdRail
            side="left"
            viewportMode={adConfig.viewportMode}
            onDisableAds={handleDisableAdsQuick}
          />
        )}

        {/* Column 2 (Centre): ShareFlow Application Content + Bottom Ad · 728 × 90 */}
        <main
          id="main-workspace-content"
          tabIndex={-1}
          className={`flex-1 min-w-0 mx-auto w-full space-y-6 focus:outline-none ${
            isMobilePreviewLocked
              ? 'max-w-[390px]'
              : isHomeRoute
              ? 'max-w-4xl'
              : 'max-w-7xl'
          }`}
        >
          {!isHomeRoute && <WorkspaceBreadcrumbs />}
          <SignalingOfflineNotice />

          {lastErrorBanner && (
            <div
              role="alert"
              className="rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-3 flex items-center justify-between gap-4 text-xs text-amber-800 dark:text-amber-300"
            >
              <span>{lastErrorBanner}</span>
              <button
                type="button"
                onClick={dismissErrorBanner}
                className="p-1 rounded hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 shrink-0"
                aria-label="Dismiss notification"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {renderRouteContent()}

          {/* Desktop & Tablet Bottom Banner (Bottom Ad · 728 × 90) */}
          {adConfig.enabled && adConfig.showBottomBanner && (
            <DesktopTabletBottomBannerAd
              viewportMode={adConfig.viewportMode}
              onDisableAds={handleDisableAdsQuick}
            />
          )}
        </main>

        {/* Column 3 (Desktop): Right Ad · 160 × 600 */}
        {adConfig.enabled && adConfig.showDesktopSidebars && (
          <DesktopSkyscraperAdRail
            side="right"
            viewportMode={adConfig.viewportMode}
            onDisableAds={handleDisableAdsQuick}
          />
        )}
      </div>

      {/* Minimalist Production Footer */}
      <footer className="border-t border-[#E9E9E7] dark:border-[#2F2F2F] bg-[#FFFFFF]/80 dark:bg-[#202020]/80 px-6 py-4 text-xs text-[#787774] dark:text-[#9B9A97]">
        <div className="max-w-[1440px] mx-auto grid grid-cols-1 sm:grid-cols-3 items-center gap-3">
          <div className="text-center sm:text-left">
            © {new Date().getFullYear()} ShareAnyWhere · ZERO DATA STORED
          </div>
          <div className="text-center font-semibold text-[#37352F] dark:text-[#FFFFFFCF]">
            Powered BY niceTRY
          </div>
          <div className="flex items-center justify-center sm:justify-end gap-4">
            <button
              type="button"
              onClick={() => handleNav('/share')}
              className="hover:text-[#37352F] dark:hover:text-white transition-colors"
            >
              SHARE
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => handleNav('/chat')}
              className="hover:text-[#37352F] dark:hover:text-white transition-colors"
            >
              CHAT
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Fixed Footer Advertisement (ADVERTISEMENT · Fixed footer ad · 320 × 50) */}
      {mobileFixedAdActive && (
        <MobileFixedBottomBannerAd
          size={adConfig.mobileBannerSize}
          viewportMode={adConfig.viewportMode}
          onDisableAds={handleDisableAdsQuick}
        />
      )}
    </div>
  );
}

function ModulePillButton({
  active,
  onClick,
  icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F] transition-colors whitespace-nowrap shrink-0 ${
        active
          ? 'bg-[#37352F] text-white dark:bg-[#2F2F2F] dark:text-white font-semibold'
          : 'text-[#787774] dark:text-[#9B9A97] hover:text-[#37352F] dark:hover:text-white hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A]'
      }`}
    >
      {icon}
      <span>{label}</span>
    </button>
  );
}

export default function App() {
  return (
    <ShareFlowProvider>
      <ShareFlowShell />
    </ShareFlowProvider>
  );
}
