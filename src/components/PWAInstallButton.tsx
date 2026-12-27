import React, { useState } from 'react';
import { Download, WifiOff, X } from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWA';

export const PWAInstallButton: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex items-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] text-[#F2F4F7] transition-colors hover:border-[#E59A2B] hover:text-[#E59A2B] whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-xs font-medium' : 'px-4 py-2 text-sm font-medium'
        }`}
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Install Offline App
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-2 rounded-md border border-[#39414F] bg-[#1D2129] px-3 py-1.5 text-xs font-medium text-[#F2F4F7] transition-colors hover:border-[#E59A2B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" aria-hidden="true" />
          Install on iOS
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-sm rounded-lg border border-[#2A303B] bg-[#16191F] p-6">
              <div className="flex items-start justify-between gap-4">
                <h3 className="text-base font-semibold text-[#F2F4F7]">Install KalaNode</h3>
                <button
                  type="button"
                  aria-label="Close install instructions"
                  onClick={() => setShowIOSGuide(false)}
                  className="rounded p-1 text-[#9CA6B4] hover:text-[#F2F4F7] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[#9CA6B4]">
                Open the Safari Share menu and choose <strong className="text-[#F2F4F7]">Add to Home Screen</strong> to launch KalaNode offline as a standalone studio app.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-md bg-[#E59A2B] px-4 py-2 text-sm font-semibold text-[#121212] hover:bg-[#F0AB42] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-4 z-40 flex items-center gap-2 rounded-md border border-[#E59A2B]/40 bg-[#1D2129] px-3 py-2 text-xs font-medium text-[#F2F4F7]"
    >
      <WifiOff className="h-3.5 w-3.5 text-[#E59A2B]" aria-hidden="true" />
      Offline mode active · Local synthesis and saved library ready
    </div>
  );
};
