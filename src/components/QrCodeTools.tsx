import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { Upload, X, Check, Copy, Download } from 'lucide-react';

export function QrCodeDisplay({
  value,
  label,
  codeDisplay,
}: {
  value: string;
  label?: string;
  codeDisplay?: string;
}) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(value, {
      width: 240,
      margin: 2,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setDataUrl(url);
      })
      .catch(() => {
        // ignore
      });
    return () => {
      active = false;
    };
  }, [value]);

  const handleCopyUrl = () => {
    navigator.clipboard?.writeText(value);
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  const handleCopyCode = () => {
    if (!codeDisplay) return;
    navigator.clipboard?.writeText(codeDisplay);
    setCopiedCode(true);
    setTimeout(() => setCopiedCode(false), 1800);
  };

  const handleDownloadQr = () => {
    if (!dataUrl) return;
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = `shareanywhere-qr-${codeDisplay || 'invite'}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div
      role="region"
      aria-label={label || 'Session QR Code and Join Link'}
      className="flex flex-col sm:flex-row items-center gap-6 p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900"
    >
      <div className="flex flex-col items-center gap-2 shrink-0">
        <div className="w-44 h-44 rounded-lg bg-white p-2 border border-slate-200 flex items-center justify-center">
          {dataUrl ? (
            <img
              src={dataUrl}
              alt={label || 'Join QR Code'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          ) : (
            <div className="w-full h-full animate-pulse bg-slate-100 rounded" />
          )}
        </div>
        {dataUrl && (
          <button
            type="button"
            onClick={handleDownloadQr}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 rounded whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save QR PNG</span>
          </button>
        )}
      </div>

      <div className="flex-1 min-w-0 space-y-4 w-full">
        {codeDisplay && (
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">
              One-Time Join Code
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <span
                aria-label={`Join code ${codeDisplay.split('').join(' ')}`}
                className="text-3xl font-mono font-semibold tracking-widest text-slate-900 dark:text-slate-100 tabular-nums"
              >
                {codeDisplay}
              </span>
              <button
                type="button"
                onClick={handleCopyCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-colors whitespace-nowrap shrink-0"
              >
                {copiedCode ? <Check className="w-3.5 h-3.5 text-teal-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedCode ? 'Copied Code' : 'Copy Code'}</span>
              </button>
            </div>
          </div>
        )}

        <div>
          <label
            htmlFor={`connect-url-${codeDisplay || 'default'}`}
            className="block text-xs text-slate-500 dark:text-slate-400"
          >
            Direct Browser Connect Link
          </label>
          <div className="mt-1.5 flex items-center gap-2">
            <input
              id={`connect-url-${codeDisplay || 'default'}`}
              type="text"
              readOnly
              value={value}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
            <button
              type="button"
              onClick={handleCopyUrl}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 transition-opacity whitespace-nowrap shrink-0"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedUrl ? 'Copied' : 'Copy Link'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function QrCodeScannerModal({
  onScanCode,
  onClose,
}: {
  onScanCode: (extractedCodeOrUrl: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [scanningCamera, setScanningCamera] = useState(true);

  useEffect(() => {
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let animId = 0;
    let active = true;

    async function startCamera() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          setCameraError('Camera API unavailable in this browser context. Upload a QR screenshot below.');
          setScanningCamera(false);
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          tick();
        }
      } catch {
        setCameraError('Camera permission denied or device unavailable. You can upload a QR image below.');
        setScanningCamera(false);
      }
    }

    function tick() {
      if (!active) return;
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (video && canvas && video.readyState === video.HAVE_ENOUGH_DATA) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const qr = jsQR(imageData.data, imageData.width, imageData.height);
          if (qr && qr.data) {
            onScanCode(qr.data);
            return;
          }
        }
      }
      animId = requestAnimationFrame(tick);
    }

    startCamera();

    return () => {
      active = false;
      cancelAnimationFrame(animId);
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
      }
    };
  }, [onScanCode]);

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const qr = jsQR(imageData.data, imageData.width, imageData.height);
        URL.revokeObjectURL(objectUrl);
        if (qr && qr.data) {
          onScanCode(qr.data);
        } else {
          setCameraError('No valid QR code found in the selected image.');
        }
      }
    };
    img.src = objectUrl;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-scanner-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex items-center justify-between">
          <h3
            id="qr-scanner-modal-title"
            className="text-base font-semibold text-slate-900 dark:text-slate-100"
          >
            Scan ShareAnyWhere QR Code
          </h3>
          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
            aria-label="Close QR scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {scanningCamera && !cameraError && (
          <div className="relative overflow-hidden rounded-lg bg-slate-950 aspect-square flex items-center justify-center border border-slate-800">
            <video
              ref={videoRef}
              playsInline
              muted
              aria-label="Camera feed for QR code scanning"
              className="w-full h-full object-cover"
            />
            <canvas ref={canvasRef} className="hidden" />
            <div className="pointer-events-none absolute inset-10 border-2 border-teal-400/70 rounded-xl" />
          </div>
        )}

        {cameraError && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300"
          >
            {cameraError}
          </div>
        )}

        <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 focus-within:ring-2 focus-within:ring-teal-500 cursor-pointer transition-colors whitespace-nowrap shrink-0">
            <Upload className="w-3.5 h-3.5" />
            <span>Scan from Image File</span>
            <input
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              className="sr-only"
            />
          </label>

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium rounded-lg text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Extracts a 6-digit numeric Quick Share code or 6-character alphanumeric room code from a scanned QR string or URL.
 */
export function extractCodeFromQrPayload(raw: string): string {
  const trimmed = raw.trim();
  try {
    const url = new URL(trimmed);
    const parts = url.pathname.split('/').filter(Boolean);
    const connectIdx = parts.indexOf('connect');
    if (connectIdx !== -1 && parts[connectIdx + 1]) {
      return parts[connectIdx + 1].toUpperCase();
    }
    const codeParam = url.searchParams.get('code');
    if (codeParam) return codeParam.toUpperCase();
  } catch {
    // Not a URL, return raw code
  }
  return trimmed.toUpperCase();
}
