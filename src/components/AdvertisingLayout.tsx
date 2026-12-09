import React from 'react';
import { EyeOff } from 'lucide-react';

export type MobileAdBannerSize = '320x50' | '320x100';
export type AdLayoutViewportMode = 'auto' | 'desktop' | 'tablet' | 'mobile';

export interface AdvertisingConfig {
  /** Master switch allowing all advertisements to be enabled or disabled */
  enabled: boolean;
  /** Desktop left & right 160x600 skyscraper rails */
  showDesktopSidebars: boolean;
  /** Desktop & tablet 728x90 bottom leaderboard banner */
  showBottomBanner: boolean;
  /** Mobile fixed bottom banner (320x50 or 320x100) */
  showMobileFixedBanner: boolean;
  /** Mobile banner dimension preset: default 320x50, optional 320x100 */
  mobileBannerSize: MobileAdBannerSize;
  /** Responsive breakpoint mode: 'auto' uses CSS media queries, or lock to 'desktop' | 'tablet' | 'mobile' to inspect each layout */
  viewportMode: AdLayoutViewportMode;
}

export const DEFAULT_ADVERTISING_CONFIG: AdvertisingConfig = {
  enabled:
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_ADS_ENABLED === 'false'
      ? false
      : true,
  showDesktopSidebars: true,
  showBottomBanner: true,
  showMobileFixedBanner: true,
  mobileBannerSize: '320x50',
  viewportMode: 'auto',
};

export type AdSlotVariant =
  | 'desktop-left-160x600'
  | 'desktop-right-160x600'
  | 'bottom-leaderboard-728x90'
  | 'mobile-banner-320x50'
  | 'mobile-banner-320x100';

interface AdSlotPlaceholderProps {
  variant: AdSlotVariant;
  slotId: string;
  titleLabel: string;
  dimensionsLabel: string;
  widthPx: number;
  heightPx: number;
  subtitleLabel?: string;
  className?: string;
  onDisableAds?: () => void;
}

/**
 * Notion-Style CLS-Safe Advertisement Placeholder Container.
 * Reserves exact dimensions upfront (160×600, 728×90, 320×50, or 320×100)
 * so loading or connecting a real ad provider never causes layout shift.
 * Clearly labeled as "Advertisement" and never displays fake commercial ads.
 */
export function AdSlotPlaceholder({
  variant,
  slotId,
  titleLabel,
  dimensionsLabel,
  widthPx,
  heightPx,
  subtitleLabel,
  className = '',
  onDisableAds,
}: AdSlotPlaceholderProps) {
  const isSkyscraper = widthPx === 160 && heightPx === 600;
  const isMobileCompact = heightPx === 50;

  return (
    <aside
      aria-label={`Advertisement (${titleLabel} ${dimensionsLabel})`}
      data-ad-slot={slotId}
      data-ad-variant={variant}
      data-ad-dimensions={`${widthPx}x${heightPx}`}
      className={`select-none shrink-0 overflow-hidden rounded-md border border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#F1F1EF] dark:bg-[#202020] text-[#37352F] dark:text-[#E3E2E0] transition-colors ${className}`}
      style={{
        width: isSkyscraper ? `${widthPx}px` : '100%',
        maxWidth: `${widthPx}px`,
        height: `${heightPx}px`,
        minHeight: `${heightPx}px`,
      }}
    >
      {isSkyscraper ? (
        /* 160 × 600 Notion-style Vertical Skyscraper Block */
        <div className="w-full h-full flex flex-col justify-between p-3 text-center">
          <div className="flex items-center justify-between border-b border-[#E3E2DE] dark:border-[#2F2F2F] pb-1.5 text-[10px] text-[#787774] dark:text-[#9B9A97]">
            <span className="font-medium">Advertisement</span>
            {onDisableAds && (
              <button
                type="button"
                onClick={onDisableAds}
                title="Hide advertisements"
                className="hover:text-[#37352F] dark:hover:text-white focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#37352F]"
              >
                Hide
              </button>
            )}
          </div>

          <div className="my-auto space-y-2 px-1">
            <div className="text-sm font-semibold tracking-tight text-[#37352F] dark:text-[#FFFFFFCF]">
              {titleLabel}
            </div>
            <div className="font-mono text-xs text-[#787774] dark:text-[#9B9A97] tabular-nums">
              {dimensionsLabel}
            </div>
            <div className="pt-2 text-[11px] text-[#787774] dark:text-[#9B9A97] leading-snug">
              Placeholder slot
            </div>
          </div>

          <div className="pt-1.5 border-t border-[#E3E2DE] dark:border-[#2F2F2F] text-[10px] font-mono text-[#787774] dark:text-[#9B9A97] tabular-nums">
            CLS-locked · {widthPx}×{heightPx}
          </div>
        </div>
      ) : isMobileCompact ? (
        /* 320 × 50 Notion-style Fixed Footer Ad Block */
        <div className="w-full h-full px-3 py-1 flex items-center justify-between gap-2">
          <div className="min-w-0 flex items-center gap-2">
            <span className="text-[10px] font-semibold text-[#787774] dark:text-[#9B9A97] shrink-0">
              Advertisement
            </span>
            <span className="text-[#D3D1CB] dark:text-[#3F3F3F]" aria-hidden="true">
              ·
            </span>
            <span className="text-xs font-semibold text-[#37352F] dark:text-[#FFFFFFCF] truncate">
              {titleLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] text-[#787774] dark:text-[#9B9A97] tabular-nums">
              {dimensionsLabel}
            </span>
            {onDisableAds && (
              <button
                type="button"
                onClick={onDisableAds}
                title="Hide advertisements"
                className="p-1 rounded hover:bg-[#E3E2DE]/60 dark:hover:bg-[#2F2F2F] text-[#787774] dark:text-[#9B9A97]"
                aria-label="Hide advertisement"
              >
                <EyeOff className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      ) : (
        /* 728 × 90 Bottom Leaderboard or 320 × 100 Large Mobile Banner Block */
        <div className="w-full h-full px-4 py-2.5 flex flex-col justify-between">
          <div className="flex items-center justify-between text-[10px] text-[#787774] dark:text-[#9B9A97] border-b border-[#E3E2DE] dark:border-[#2F2F2F] pb-1">
            <span className="font-medium">Advertisement</span>
            <span className="font-mono tabular-nums">CLS-locked · {widthPx}×{heightPx}</span>
          </div>

          <div className="flex items-center justify-between gap-3 my-auto">
            <div className="flex items-baseline gap-2 min-w-0">
              <span className="text-sm font-semibold text-[#37352F] dark:text-[#FFFFFFCF] truncate">
                {titleLabel}
              </span>
              <span className="text-[#787774] dark:text-[#9B9A97]" aria-hidden="true">
                ·
              </span>
              <span className="font-mono text-xs font-medium text-[#787774] dark:text-[#9B9A97] tabular-nums shrink-0">
                {dimensionsLabel}
              </span>
              {subtitleLabel && (
                <span className="hidden sm:inline text-xs text-[#787774] dark:text-[#9B9A97] truncate">
                  — {subtitleLabel}
                </span>
              )}
            </div>

            {onDisableAds && (
              <button
                type="button"
                onClick={onDisableAds}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[#D3D1CB] dark:border-[#373737] bg-white dark:bg-[#252525] text-[#37352F] dark:text-[#E3E2E0] hover:bg-[#F7F6F3] dark:hover:bg-[#2F2F2F] transition-colors whitespace-nowrap shrink-0"
              >
                <EyeOff className="w-3 h-3" />
                <span>Hide Ads</span>
              </button>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}

/**
 * Desktop Left or Right Skyscraper Rail (160 × 600).
 * Hidden on Mobile (<768px) and Tablet (768px–1279px) in 'auto' mode;
 * visible on Desktop (xl >= 1280px) or when viewportMode === 'desktop'.
 */
export function DesktopSkyscraperAdRail({
  side,
  viewportMode = 'auto',
  onDisableAds,
}: {
  side: 'left' | 'right';
  viewportMode?: AdLayoutViewportMode;
  onDisableAds?: () => void;
}) {
  if (viewportMode === 'mobile' || viewportMode === 'tablet') {
    return null;
  }

  const visibilityClass =
    viewportMode === 'desktop' ? 'flex' : 'hidden xl:flex';

  return (
    <div
      className={`${visibilityClass} w-[160px] shrink-0 flex-col items-center`}
      data-testid={`desktop-ad-rail-${side}`}
    >
      <div className="sticky top-20 w-[160px] h-[600px] min-h-[600px]">
        <AdSlotPlaceholder
          variant={side === 'left' ? 'desktop-left-160x600' : 'desktop-right-160x600'}
          slotId={`shareflow-desktop-${side}-160x600`}
          titleLabel={side === 'left' ? 'Left Ad' : 'Right Ad'}
          dimensionsLabel="160 × 600"
          widthPx={160}
          heightPx={600}
          onDisableAds={onDisableAds}
        />
      </div>
    </div>
  );
}

/**
 * Desktop & Tablet Bottom Banner (Bottom Ad · 728 × 90).
 * Shown on Tablet and Desktop (md >= 768px), hidden on Mobile (< 768px).
 */
export function DesktopTabletBottomBannerAd({
  viewportMode = 'auto',
  onDisableAds,
}: {
  viewportMode?: AdLayoutViewportMode;
  onDisableAds?: () => void;
}) {
  if (viewportMode === 'mobile') {
    return null;
  }

  const visibilityClass =
    viewportMode === 'desktop' || viewportMode === 'tablet'
      ? 'flex'
      : 'hidden md:flex';

  return (
    <div
      className={`${visibilityClass} w-full justify-center pt-4`}
      data-testid="desktop-tablet-bottom-ad"
    >
      <div className="w-full max-w-[728px] h-[90px] min-h-[90px] flex justify-center">
        <AdSlotPlaceholder
          variant="bottom-leaderboard-728x90"
          slotId="shareflow-bottom-728x90"
          titleLabel="Bottom Ad"
          dimensionsLabel="728 × 90"
          subtitleLabel="Placeholder container"
          widthPx={728}
          heightPx={90}
          onDisableAds={onDisableAds}
        />
      </div>
    </div>
  );
}

/**
 * Mobile Fixed Bottom Advertisement Banner (Fixed footer ad · 320 × 50 default, optional 320 × 100).
 * Visible on Mobile viewports (< 768px, md:hidden) or when viewportMode === 'mobile'.
 * Respects mobile safe-area insets and never overlaps controls when paired with mobile bottom padding.
 */
export function MobileFixedBottomBannerAd({
  size = '320x50',
  viewportMode = 'auto',
  onDisableAds,
}: {
  size?: MobileAdBannerSize;
  viewportMode?: AdLayoutViewportMode;
  onDisableAds?: () => void;
}) {
  if (viewportMode === 'desktop' || viewportMode === 'tablet') {
    return null;
  }

  const heightPx = size === '320x100' ? 100 : 50;
  const dimensionsLabel = size === '320x100' ? '320 × 100' : '320 × 50';
  const visibilityClass = viewportMode === 'mobile' ? 'block' : 'md:hidden';

  return (
    <div
      role="region"
      aria-label="Mobile bottom advertisement bar"
      data-testid="mobile-fixed-bottom-ad"
      className={`${visibilityClass} fixed bottom-0 inset-x-0 z-30 border-t border-[#E3E2DE] dark:border-[#2F2F2F] bg-[#FFFFFF]/95 dark:bg-[#191919]/95 backdrop-blur px-2 pt-1.5`}
      style={{
        paddingBottom: 'calc(0.375rem + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div
        className="mx-auto w-full max-w-[320px] flex justify-center"
        style={{
          height: `${heightPx}px`,
          minHeight: `${heightPx}px`,
        }}
      >
        <AdSlotPlaceholder
          variant={size === '320x100' ? 'mobile-banner-320x100' : 'mobile-banner-320x50'}
          slotId={`shareflow-mobile-${size}`}
          titleLabel="Fixed footer ad"
          dimensionsLabel={dimensionsLabel}
          widthPx={320}
          heightPx={heightPx}
          onDisableAds={onDisableAds}
        />
      </div>
    </div>
  );
}
