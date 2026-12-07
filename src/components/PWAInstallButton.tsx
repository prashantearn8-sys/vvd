/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from "react";
import {
  Download,
  X,
  Share,
  PlusSquare,
  Monitor,
  Smartphone,
  WifiOff,
  CheckCircle2,
  ExternalLink,
} from "lucide-react";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { useToast } from "../context/ToastContext";
import BrandLogo from "./BrandLogo";

interface PWAInstallButtonProps {
  variant?: "button" | "footer-link";
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ variant = "button" }) => {
  const { isInstallable, isInstalled, isIOS, isMacSafari, isFirefox, isInIframe, install } =
    usePWAInstall();
  const { showToast } = useToast();
  const [showGuide, setShowGuide] = useState(false);
  const [showReadyBanner, setShowReadyBanner] = useState(false);

  // If the user opened this tab from the iframe "Open in Browser to Install" link (?install=1),
  // surface a 1-click native install banner as soon as the browser exposes beforeinstallprompt.
  useEffect(() => {
    if (typeof window === "undefined" || isInstalled || isInIframe) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("install") === "1" && isInstallable) {
      setShowReadyBanner(true);
      params.delete("install");
      const nextSearch = params.toString();
      const nextUrl =
        window.location.pathname + (nextSearch ? `?${nextSearch}` : "") + window.location.hash;
      window.history.replaceState({}, "", nextUrl);
    }
  }, [isInstallable, isInstalled, isInIframe]);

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

  const standaloneInstallUrl = useMemo(() => {
    if (typeof window === "undefined") return "/?install=1";
    try {
      const url = new URL(window.location.href);
      url.searchParams.set("install", "1");
      return url.toString();
    } catch {
      return "/?install=1";
    }
  }, []);

  // Hide completely when already running as an installed standalone PWA
  if (isInstalled) {
    return null;
  }

  const triggerNativeInstall = async () => {
    const result = await install();
    if (result === "accepted") {
      setShowReadyBanner(false);
      setShowGuide(false);
      showToast("MONO-TRANSCODER installed to your device!", "success");
      return;
    }
    if (result === "dismissed") {
      // User dismissed the native browser install dialog — respect their choice without nagging
      setShowReadyBanner(false);
      return;
    }
    // Native beforeinstallprompt was not available (e.g. iframe preview, Safari, or Firefox)
    setShowGuide(true);
  };

  return (
    <>
      {variant === "footer-link" ? (
        <button
          type="button"
          id="footer-pwa-install-button"
          onClick={triggerNativeInstall}
          aria-label="Download and Install MONO-TRANSCODER App"
          title={
            isInstallable
              ? "Click to open browser install dialog"
              : "Install MONO-TRANSCODER as an offline desktop or mobile app"
          }
          className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 transition-colors cursor-pointer font-mono"
        >
          <Download className="w-3 h-3 shrink-0" />
          <span>Install App</span>
        </button>
      ) : (
        <button
          type="button"
          id="pwa-install-button"
          onClick={triggerNativeInstall}
          aria-label="Download and Install MONO-TRANSCODER App"
          title={
            isInstallable
              ? "Click to open browser install dialog"
              : "Install MONO-TRANSCODER as an offline desktop or mobile app"
          }
          className="h-8 sm:h-9 px-2 sm:px-3 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 hover:text-emerald-200 border border-emerald-500/40 hover:border-emerald-400 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer transition-all duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95 shrink-0 font-mono text-[11px] font-bold uppercase"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">INSTALL APP</span>
        </button>
      )}

      {/* 1-Click Native Install Prompt Banner (shown after opening standalone browser tab with ?install=1) */}
      {showReadyBanner && isInstallable && (
        <div className="fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md bg-zinc-950 border border-emerald-500/50 rounded-xl p-3.5 shadow-2xl flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <BrandLogo size={34} className="w-8 h-8 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-bold text-white truncate">Install MONO-TRANSCODER</p>
              <p className="text-[10px] font-mono text-emerald-400 truncate">
                Ready for 1-click browser install
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={triggerNativeInstall}
              className="px-3 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-mono text-[11px] font-bold uppercase rounded-lg cursor-pointer transition-colors"
            >
              Install
            </button>
            <button
              type="button"
              onClick={() => setShowReadyBanner(false)}
              aria-label="Dismiss install banner"
              className="p-2 rounded-lg text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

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
                <BrandLogo size={38} className="w-9 h-9" />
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
                <span>Instant Shell</span>
              </div>
            </div>

            {isInIframe ? (
              <div className="bg-black border border-zinc-800 rounded-lg p-4 space-y-3 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <ExternalLink className="w-4 h-4 text-emerald-400" />
                  <span>Open in Browser to Trigger Install Popup</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Browsers block the native install popup inside embedded preview frames. Open the
                  app in its own Chrome, Edge, or Safari tab to launch the native browser install
                  dialog.
                </p>
                <a
                  href={standaloneInstallUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setShowGuide(false)}
                  className="w-full min-h-[44px] px-4 py-2.5 bg-emerald-500 hover:bg-emerald-400 text-black font-mono text-xs font-bold uppercase rounded-lg flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-4 h-4 shrink-0" />
                  <span>Open App in New Tab</span>
                </a>
              </div>
            ) : isIOS ? (
              <div className="bg-black border border-zinc-800 rounded-lg p-3.5 space-y-2.5 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <Smartphone className="w-4 h-4 text-emerald-400" />
                  <span>Install on iPhone / iPad (Safari)</span>
                </div>
                <ol className="space-y-2 text-[11px] text-zinc-400 list-decimal list-inside leading-relaxed">
                  <li>
                    Tap the{" "}
                    <strong className="text-white inline-flex items-center gap-1">
                      <Share className="w-3 h-3 inline" /> Share
                    </strong>{" "}
                    button in the Safari toolbar.
                  </li>
                  <li>
                    Scroll down and tap{" "}
                    <strong className="text-white inline-flex items-center gap-1">
                      <PlusSquare className="w-3 h-3 inline" /> Add to Home Screen
                    </strong>
                    .
                  </li>
                  <li>
                    Tap <strong className="text-white">Add</strong> to install MONO-TRANSCODER as an
                    app.
                  </li>
                </ol>
              </div>
            ) : isMacSafari ? (
              <div className="bg-black border border-zinc-800 rounded-lg p-3.5 space-y-2.5 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <Monitor className="w-4 h-4 text-emerald-400" />
                  <span>Install on Mac (Safari)</span>
                </div>
                <ol className="space-y-2 text-[11px] text-zinc-400 list-decimal list-inside leading-relaxed">
                  <li>
                    Click <strong className="text-white">File</strong> in the Safari menu bar (or
                    the <strong className="text-white">Share</strong> button).
                  </li>
                  <li>
                    Choose <strong className="text-white">Add to Dock…</strong>
                  </li>
                  <li>
                    Click <strong className="text-white">Add</strong> to launch MONO-TRANSCODER from
                    your Dock.
                  </li>
                </ol>
              </div>
            ) : isFirefox ? (
              <div className="bg-black border border-zinc-800 rounded-lg p-3.5 space-y-2.5 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <Monitor className="w-4 h-4 text-emerald-400" />
                  <span>Install on Firefox</span>
                </div>
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  On Android Firefox, open the menu <strong className="text-white">⋮</strong> and
                  tap <strong className="text-white">Install</strong>. On Desktop, open this page in
                  Chrome or Edge for one-click app installation.
                </p>
              </div>
            ) : (
              <div className="bg-black border border-zinc-800 rounded-lg p-3.5 space-y-2.5 text-xs font-mono text-zinc-300">
                <div className="flex items-center gap-2 text-white font-bold uppercase text-[11px]">
                  <Monitor className="w-4 h-4 text-emerald-400" />
                  <span>Install from Your Browser</span>
                </div>
                <ol className="space-y-2 text-[11px] text-zinc-400 list-decimal list-inside leading-relaxed">
                  <li>
                    In Chrome, Edge, or Brave, click the{" "}
                    <strong className="text-white">Install icon</strong> on the right side of the
                    address bar (or open the browser menu <strong className="text-white">⋮</strong>{" "}
                    → <strong className="text-white">Cast, save, and share</strong> →{" "}
                    <strong className="text-white">Install page as app</strong>).
                  </li>
                  <li>
                    On Android, open the browser menu <strong className="text-white">⋮</strong> and
                    tap <strong className="text-white">Install app</strong>.
                  </li>
                </ol>
              </div>
            )}

            <div className="pt-1 flex justify-end gap-2">
              {isInstallable && (
                <button
                  type="button"
                  onClick={triggerNativeInstall}
                  className="px-4 py-2 bg-emerald-500 text-black hover:bg-emerald-400 rounded-lg text-xs font-mono font-bold uppercase cursor-pointer transition-colors"
                >
                  Install Now
                </button>
              )}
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
