/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from "react";
import { Download, X, Share, PlusSquare, Monitor, Smartphone, WifiOff, CheckCircle2 } from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { useToast } from "../context/ToastContext";

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInIframe, install } = usePWAInstall();
  const { showToast } = useToast();
  const [showGuide, setShowGuide] = useState(false);

  useEffect(() => {
    if (!showGuide) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowGuide(false);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [showGuide]);

  // Hide completely when already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        showToast("MONO-TRANSCODER installed to your device!", "success");
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        id="header-pwa-install-button"
        onClick={handleClick}
        aria-label="Download and Install MONO-TRANSCODER App"
        title="Install MONO-TRANSCODER as an offline desktop or mobile app"
        className="h-8 sm:h-9 px-2 sm:px-3 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 hover:text-emerald-200 border border-emerald-500/40 hover:border-emerald-400 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 shrink-0 font-mono text-[11px] font-bold uppercase"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">INSTALL APP</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-modal-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="bg-zinc-950 border-2 border-zinc-800 rounded-xl max-w-md w-full p-5 sm:p-6 space-y-4 shadow-2xl text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-zinc-800 pb-3">
              <div className="flex items-center gap-2.5">
                <img
                  src="/pwa-192x192.png"
                  alt="MONO-TRANSCODER App Icon"
                  className="w-9 h-9 rounded-lg border border-emerald-500/40 shrink-0"
                />
                <div>
                  <h2
                    id="pwa-install-modal-title"
                    className="text-sm sm:text-base font-bold text-white font-sans leading-tight"
                  >
                    Install MONO-TRANSCODER
                  </h2>
                  <p className="text-[10px] font-mono text-emerald-400 uppercase">
                    Offline Desktop &amp; Mobile App
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close Install Guide"
                className="p-1.5 rounded-lg border border-zinc-800 hover:border-white text-zinc-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
              <div className="bg-black border border-zinc-800 rounded-lg p-2.5 flex items-center gap-2 text-zinc-300">
                <WifiOff className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Works Offline</span>
              </div>
              <div className="bg-black border border-zinc-800 rounded-lg p-2.5 flex items-center gap-2 text-zinc-300">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Zero Uploads</span>
              </div>
            </div>

            {isIOS ? (
              <div className="bg-black border border-zinc-800 rounded-lg p-3.5 space-y-2.5 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                  <span>Install on iPhone / iPad (Safari)</span>
                </div>
                <ol className="space-y-2 text-[11px] text-zinc-400 list-decimal list-inside leading-relaxed">
                  <li>
                    Tap the <strong className="text-white inline-flex items-center gap-1"><Share className="w-3 h-3 inline" /> Share</strong> button in the Safari toolbar.
                  </li>
                  <li>
                    Scroll down and tap <strong className="text-white inline-flex items-center gap-1"><PlusSquare className="w-3 h-3 inline" /> Add to Home Screen</strong>.
                  </li>
                  <li>
                    Tap <strong className="text-white">Add</strong> to launch MONO-TRANSCODER as a standalone app.
                  </li>
                </ol>
              </div>
            ) : (
              <div className="bg-black border border-zinc-800 rounded-lg p-3.5 space-y-2.5 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <Monitor className="w-4 h-4 text-emerald-400" />
                  <span>Install on Desktop or Android</span>
                </div>
                {isInIframe ? (
                  <p className="text-[11px] text-amber-300/90 leading-relaxed">
                    You are currently viewing the app inside an embedded preview frame. Open this app directly in a standalone Chrome, Edge, or Safari tab to trigger one-click installation.
                  </p>
                ) : null}
                <ol className="space-y-2 text-[11px] text-zinc-400 list-decimal list-inside leading-relaxed">
                  <li>
                    In Chrome or Edge, click the <strong className="text-white">Install icon</strong> on the right side of the address bar (or open the browser menu <strong className="text-white">⋮</strong>).
                  </li>
                  <li>
                    Select <strong className="text-white">Install MONO-TRANSCODER</strong> (or <strong className="text-white">Add to Home screen</strong> on Android).
                  </li>
                  <li>
                    Launch directly from your Desktop, Dock, or Home Screen—even without internet.
                  </li>
                </ol>
              </div>
            )}

            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 bg-white text-black hover:bg-zinc-200 rounded-lg text-xs font-mono font-bold uppercase cursor-pointer transition-colors"
              >
                GOT IT
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default PWAInstallButton;
