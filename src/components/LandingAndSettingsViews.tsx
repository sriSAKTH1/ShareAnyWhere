import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  MessageSquare,
  Monitor,
  Moon,
  RefreshCw,
  Share2,
  Smartphone,
  Sun,
  Tablet,
} from 'lucide-react';
import { useShareFlow } from '../context/ShareFlowContext';
import { IncomingChatRequestsBanner } from './ChatModuleViews';

/**
 * Default Main View (/):
 * Displays the Notion-style ShareAnyWhere header ("ShareAnyWhere" / "Share files easily")
 * and the two primary options: SHARE and CHAT.
 * Clicking SHARE or CHAT opens the respective full-page module in the main content area.
 */
export function LandingView() {
  const { navigate, adConfig } = useShareFlow();

  const isMobileMode = adConfig.viewportMode === 'mobile';

  return (
    <div className="space-y-6">
      <IncomingChatRequestsBanner />

      {/* Notion-Style Main Container with the two primary options: SHARE and CHAT */}
      <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] p-6 sm:p-10 space-y-8">
        {/* Header: ShareAnyWhere / Share files easily / SHARE · CHAT */}
        <div className="text-center max-w-xl mx-auto space-y-2">
          <div className="text-xs font-semibold tracking-widest text-[#787774] dark:text-[#9B9A97]">
            SHARE · CHAT
          </div>

          <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#37352F] dark:text-[#FFFFFFCF]">
            ShareAnyWhere
          </h1>

          <p className="text-sm sm:text-base text-[#787774] dark:text-[#9B9A97]">
            Share files easily
          </p>
        </div>

        {/* Two Primary Options: SHARE and CHAT */}
        <div
          className={`grid gap-5 max-w-3xl mx-auto ${
            isMobileMode ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
          }`}
        >
          {/* Option 1: SHARE */}
          <button
            type="button"
            onClick={() => navigate('/share')}
            data-testid="main-option-share"
            className="group rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] hover:bg-[#EFECE6] dark:hover:bg-[#2C2C2C] hover:border-[#37352F] dark:hover:border-[#9B9A97] p-6 sm:p-8 text-left transition-all flex flex-col justify-between space-y-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F]"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-md border border-[#E3E2DE] dark:border-[#373737] bg-white dark:bg-[#202020] flex items-center justify-center text-[#37352F] dark:text-white">
                <Share2 className="w-5 h-5" />
              </div>

              <div>
                <h2 className="text-2xl font-bold tracking-tight text-[#37352F] dark:text-white">
                  SHARE
                </h2>
                <p className="mt-1.5 text-xs sm:text-sm text-[#787774] dark:text-[#9B9A97] leading-relaxed">
                  Direct peer-to-peer file sharing up to 5 GB with 6-digit codes, QR scanning, and 5-peer Share Rooms.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center justify-between text-xs font-semibold text-[#37352F] dark:text-white">
              <span>Open SHARE</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>

          {/* Option 2: CHAT */}
          <button
            type="button"
            onClick={() => navigate('/chat')}
            data-testid="main-option-chat"
            className="group rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] hover:bg-[#EFECE6] dark:hover:bg-[#2C2C2C] hover:border-[#37352F] dark:hover:border-[#9B9A97] p-6 sm:p-8 text-left transition-all flex flex-col justify-between space-y-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#37352F]"
          >
            <div className="space-y-3">
              <div className="w-10 h-10 rounded-md border border-[#E3E2DE] dark:border-[#373737] bg-white dark:bg-[#202020] flex items-center justify-center text-[#37352F] dark:text-white">
                <MessageSquare className="w-5 h-5" />
              </div>

              <div>
                <h2 className="text-2xl font-bold tracking-tight text-[#37352F] dark:text-white">
                  CHAT
                </h2>
                <p className="mt-1.5 text-xs sm:text-sm text-[#787774] dark:text-[#9B9A97] leading-relaxed">
                  End-to-end encrypted private and group chat, online peer directory, and nearby discovery map.
                </p>
              </div>
            </div>

            <div className="pt-4 border-t border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center justify-between text-xs font-semibold text-[#37352F] dark:text-white">
              <span>Open CHAT</span>
              <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
            </div>
          </button>
        </div>
      </div>
    </div>
  );
}

export function SettingsView() {
  const {
    alias,
    statusNote,
    updateAliasAndNote,
    purgeSessionAndRotateKeys,
    nearbyOptedIn,
    disableNearbyVisibility,
    theme,
    toggleTheme,
    adConfig,
    updateAdConfig,
    toggleAdsEnabled,
  } = useShareFlow();

  const [aliasInput, setAliasInput] = useState(alias);
  const [noteInput, setNoteInput] = useState(statusNote);
  const [savedBanner, setSavedBanner] = useState(false);
  const [purging, setPurging] = useState(false);

  const handleSaveIdentity = (e: React.FormEvent) => {
    e.preventDefault();
    updateAliasAndNote(aliasInput, noteInput);
    setSavedBanner(true);
    setTimeout(() => setSavedBanner(false), 2000);
  };

  const handlePurge = async () => {
    setPurging(true);
    await purgeSessionAndRotateKeys();
    setPurging(false);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="border-b border-[#E3E2DE] dark:border-[#2F2F2F] pb-4">
        <div className="text-xs text-[#787774] dark:text-[#9B9A97]">
          ShareAnyWhere Preferences
        </div>
        <h1 className="mt-1 text-2xl font-bold text-[#37352F] dark:text-[#FFFFFFCF]">
          Identity, Appearance & Advertising Controls
        </h1>
        <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
          Manage your display name, switch between Light and Dark themes, configure advertisement visibility, or clear your current session.
        </p>
      </div>

      {/* Appearance & Theme Switcher */}
      <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-[#37352F] dark:text-[#FFFFFFCF]">
            Workspace Appearance
          </h2>
          <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97]">
            Switch between Warm Paper (Light) and Charcoal (Dark).
          </p>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#252525] text-[#37352F] dark:text-white hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A] transition-colors whitespace-nowrap shrink-0"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-4 h-4 text-amber-400" />
              <span>Switch to Light Mode</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4 text-[#37352F]" />
              <span>Switch to Dark Mode</span>
            </>
          )}
        </button>
      </div>

      {/* Temporary Alias Form */}
      <form
        onSubmit={handleSaveIdentity}
        className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] p-5 space-y-4"
      >
        <h2 className="text-base font-semibold text-[#37352F] dark:text-[#FFFFFFCF]">
          Display Name & Presence Note
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="alias-input"
              className="block text-xs font-medium text-[#37352F] dark:text-[#E3E2E0]"
            >
              Display Name (2–32 chars)
            </label>
            <input
              id="alias-input"
              type="text"
              required
              minLength={2}
              maxLength={32}
              value={aliasInput}
              onChange={(e) => setAliasInput(e.target.value)}
              className="mt-1.5 w-full px-3 py-2 text-sm rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#191919] text-[#37352F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#37352F]"
            />
          </div>

          <div>
            <label
              htmlFor="note-input"
              className="block text-xs font-medium text-[#37352F] dark:text-[#E3E2E0]"
            >
              Status Note (Optional)
            </label>
            <input
              id="note-input"
              type="text"
              maxLength={60}
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              className="mt-1.5 w-full px-3 py-2 text-sm rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F7F6F3] dark:bg-[#191919] text-[#37352F] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#37352F]"
            />
          </div>
        </div>

        <div className="flex items-center justify-end pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90 whitespace-nowrap shrink-0"
          >
            {savedBanner ? <Check className="w-3.5 h-3.5" /> : null}
            <span>{savedBanner ? 'Saved' : 'Save Profile'}</span>
          </button>
        </div>
      </form>

      {/* Responsive Advertising Layout & Visibility Controls */}
      <div className="rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-white dark:bg-[#202020] p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="text-base font-semibold text-[#37352F] dark:text-[#FFFFFFCF]">
              Advertising Layout Preferences
            </h2>
            <p className="mt-0.5 text-xs text-[#787774] dark:text-[#9B9A97] leading-relaxed">
              Configure or disable responsive advertisement containers across Desktop (160 × 600 sidebars + 728 × 90 bottom banner), Tablet (728 × 90 bottom banner), and Mobile (320 × 50 or 320 × 100 fixed footer banner).
            </p>
          </div>

          <button
            type="button"
            onClick={toggleAdsEnabled}
            data-testid="toggle-all-ads-btn"
            className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              adConfig.enabled
                ? 'bg-[#37352F] text-white dark:bg-[#2383E2] hover:opacity-90'
                : 'border border-[#E3E2DE] dark:border-[#2F2F2F] text-[#37352F] dark:text-[#E3E2E0] hover:bg-[#F1F1EF] dark:hover:bg-[#2A2A2A]'
            }`}
          >
            <span>
              {adConfig.enabled
                ? 'Advertisements: Enabled'
                : 'Advertisements: Disabled'}
            </span>
          </button>
        </div>

        {/* Viewport Layout Switcher (Auto / Desktop / Tablet / Mobile) */}
        <div className="p-3.5 rounded-md bg-[#F7F6F3] dark:bg-[#252525] border border-[#E3E2DE] dark:border-[#2F2F2F] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-[#37352F] dark:text-white">
              Responsive Breakpoint Mode
            </div>
            <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97]">
              Auto adapts to screen size, or preview Desktop, Tablet, or Mobile layout directly
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-[#E9E9E7] dark:bg-[#191919]">
            <button
              type="button"
              onClick={() => updateAdConfig({ viewportMode: 'auto' })}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                adConfig.viewportMode === 'auto'
                  ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              Auto
            </button>
            <button
              type="button"
              onClick={() => updateAdConfig({ viewportMode: 'desktop' })}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                adConfig.viewportMode === 'desktop'
                  ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Desktop</span>
            </button>
            <button
              type="button"
              onClick={() => updateAdConfig({ viewportMode: 'tablet' })}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                adConfig.viewportMode === 'tablet'
                  ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              <Tablet className="w-3.5 h-3.5" />
              <span>Tablet</span>
            </button>
            <button
              type="button"
              onClick={() => updateAdConfig({ viewportMode: 'mobile' })}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-medium transition-colors ${
                adConfig.viewportMode === 'mobile'
                  ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                  : 'text-[#787774] dark:text-[#9B9A97]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Mobile</span>
            </button>
          </div>
        </div>

        <div className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {/* Desktop 160x600 Left & Right Sidebars */}
          <div className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#37352F] dark:text-white">
                Left & Right Sidebar Ads (160 × 600)
              </div>
              <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97]">
                Desktop 3-column layout
              </div>
            </div>
            <button
              type="button"
              disabled={!adConfig.enabled}
              onClick={() =>
                updateAdConfig({ showDesktopSidebars: !adConfig.showDesktopSidebars })
              }
              className="px-3 py-1.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] font-medium text-[#37352F] dark:text-[#E3E2E0] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {adConfig.showDesktopSidebars ? 'Shown' : 'Hidden'}
            </button>
          </div>

          {/* Desktop & Tablet 728x90 Bottom Banner */}
          <div className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#37352F] dark:text-white">
                Bottom Banner Ad (728 × 90)
              </div>
              <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97]">
                Desktop & tablet footer banner
              </div>
            </div>
            <button
              type="button"
              disabled={!adConfig.enabled}
              onClick={() => updateAdConfig({ showBottomBanner: !adConfig.showBottomBanner })}
              className="px-3 py-1.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] font-medium text-[#37352F] dark:text-[#E3E2E0] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {adConfig.showBottomBanner ? 'Shown' : 'Hidden'}
            </button>
          </div>

          {/* Mobile Fixed Bottom Banner Toggle */}
          <div className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#37352F] dark:text-white">
                Mobile Fixed Footer Ad
              </div>
              <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97]">
                Fixed bottom bar with safe-area padding
              </div>
            </div>
            <button
              type="button"
              disabled={!adConfig.enabled}
              onClick={() =>
                updateAdConfig({ showMobileFixedBanner: !adConfig.showMobileFixedBanner })
              }
              className="px-3 py-1.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] font-medium text-[#37352F] dark:text-[#E3E2E0] disabled:opacity-40 whitespace-nowrap shrink-0"
            >
              {adConfig.showMobileFixedBanner ? 'Shown' : 'Hidden'}
            </button>
          </div>

          {/* Mobile Banner Size Selector (320x50 vs 320x100) */}
          <div className="p-3.5 rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] flex items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-[#37352F] dark:text-white">
                Mobile Footer Ad Size
              </div>
              <div className="mt-0.5 text-[#787774] dark:text-[#9B9A97] font-mono tabular-nums">
                Active: {adConfig.mobileBannerSize.replace('x', ' × ')}
              </div>
            </div>
            <div className="flex items-center gap-1 p-1 rounded-md bg-[#F1F1EF] dark:bg-[#191919]">
              <button
                type="button"
                disabled={!adConfig.enabled || !adConfig.showMobileFixedBanner}
                onClick={() => updateAdConfig({ mobileBannerSize: '320x50' })}
                className={`px-2.5 py-1 rounded font-mono text-[11px] font-medium transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${
                  adConfig.mobileBannerSize === '320x50'
                    ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                    : 'text-[#787774] dark:text-[#9B9A97]'
                }`}
              >
                320×50
              </button>
              <button
                type="button"
                disabled={!adConfig.enabled || !adConfig.showMobileFixedBanner}
                onClick={() => updateAdConfig({ mobileBannerSize: '320x100' })}
                className={`px-2.5 py-1 rounded font-mono text-[11px] font-medium transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${
                  adConfig.mobileBannerSize === '320x100'
                    ? 'bg-white dark:bg-[#2A2A2A] text-[#37352F] dark:text-white shadow-xs'
                    : 'text-[#787774] dark:text-[#9B9A97]'
                }`}
              >
                320×100
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Session Reset & Privacy Controls */}
      <div className="rounded-md border border-red-500/30 bg-white dark:bg-[#202020] p-5 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-[#37352F] dark:text-[#FFFFFFCF]">
            Clear Session & Reset Keys
          </h2>
          <p className="mt-1 text-xs text-[#787774] dark:text-[#9B9A97]">
            Disconnects active peer sessions, clears in-memory files and chat messages, disables nearby map visibility, and generates a fresh session identity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={purging}
            onClick={handlePurge}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md bg-red-600 text-white hover:bg-red-500 disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${purging ? 'animate-spin' : ''}`} />
            <span>{purging ? 'Clearing Session...' : 'Clear Session Now'}</span>
          </button>

          {nearbyOptedIn && (
            <button
              type="button"
              onClick={disableNearbyVisibility}
              className="px-4 py-2 text-xs font-medium rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] text-[#37352F] dark:text-[#E3E2E0] whitespace-nowrap shrink-0"
            >
              Turn Off Nearby Visibility
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
