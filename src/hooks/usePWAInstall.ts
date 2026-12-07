/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState, useCallback } from "react";

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
  prompt: () => Promise<void>;
}

export type InstallPromptResult = "accepted" | "dismissed" | "unavailable";

declare global {
  interface Window {
    __deferredPWAInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== "undefined" ? window.__deferredPWAInstallPrompt || null : null
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [isMacSafari, setIsMacSafari] = useState<boolean>(false);
  const [isFirefox, setIsFirefox] = useState<boolean>(false);
  const [isInIframe, setIsInIframe] = useState<boolean>(false);

  useEffect(() => {
    const checkStandalone = () => {
      const standalone =
        window.matchMedia("(display-mode: standalone)").matches ||
        window.matchMedia("(display-mode: window-controls-overlay)").matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true;
      setIsInstalled(standalone);
    };

    checkStandalone();

    const ua = window.navigator.userAgent;
    const uaLower = ua.toLowerCase();
    const iosDevice =
      /iphone|ipad|ipod/.test(uaLower) ||
      (uaLower.includes("mac") && "ontouchend" in document);
    const macSafari =
      !iosDevice &&
      /macintosh/.test(uaLower) &&
      /safari/.test(uaLower) &&
      !/chrome|chromium|crios|edg|opr|brave/.test(uaLower);
    const firefoxBrowser = /firefox|fxios/.test(uaLower);

    setIsIOS(iosDevice);
    setIsMacSafari(macSafari);
    setIsFirefox(firefoxBrowser);

    try {
      setIsInIframe(window.self !== window.top);
    } catch {
      setIsInIframe(true);
    }

    // Sync any prompt event captured before React mounted (from inline script in index.html)
    const syncGlobalPrompt = () => {
      if (window.__deferredPWAInstallPrompt) {
        setDeferredPrompt(window.__deferredPWAInstallPrompt);
      }
    };

    syncGlobalPrompt();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__deferredPWAInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      window.__deferredPWAInstallPrompt = null;
    };

    const displayModeQuery = window.matchMedia("(display-mode: standalone)");
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setIsInstalled(true);
      }
    };

    window.addEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
    window.addEventListener("pwa-prompt-available", syncGlobalPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    window.addEventListener("pwa-app-installed", handleAppInstalled);
    displayModeQuery.addEventListener?.("change", handleDisplayModeChange);

    return () => {
      window.removeEventListener("beforeinstallprompt", handleBeforeInstallPrompt);
      window.removeEventListener("pwa-prompt-available", syncGlobalPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
      window.removeEventListener("pwa-app-installed", handleAppInstalled);
      displayModeQuery.removeEventListener?.("change", handleDisplayModeChange);
    };
  }, []);

  const install = useCallback(async (): Promise<InstallPromptResult> => {
    const activePrompt = deferredPrompt || window.__deferredPWAInstallPrompt;
    if (!activePrompt) return "unavailable";

    // Clear reference before/after prompt since BeforeInstallPromptEvent is single-use
    try {
      await activePrompt.prompt();
      const { outcome } = await activePrompt.userChoice;
      setDeferredPrompt(null);
      window.__deferredPWAInstallPrompt = null;

      if (outcome === "accepted") {
        setIsInstalled(true);
        return "accepted";
      }
      return "dismissed";
    } catch {
      setDeferredPrompt(null);
      window.__deferredPWAInstallPrompt = null;
      return "unavailable";
    }
  }, [deferredPrompt]);

  const hasPrompt = !!(
    deferredPrompt ||
    (typeof window !== "undefined" && window.__deferredPWAInstallPrompt)
  );

  return {
    isInstallable: hasPrompt,
    isInstalled,
    isIOS,
    isMacSafari,
    isFirefox,
    isInIframe,
    install,
  };
}
