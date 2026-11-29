import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export type ClientPlatform = 'windows' | 'android' | 'ios' | 'macos' | 'linux' | 'other';

export interface PWADiagnostics {
  manifestLoaded: boolean;
  hasIdAndUrls: boolean;
  hasStandaloneDisplay: boolean;
  has192Icon: boolean;
  has512Icon: boolean;
  hasMaskableIcon: boolean;
  hasAppleTouchIcon: boolean;
  hasShortcuts: boolean;
  serviceWorkerSupported: boolean;
  serviceWorkerActive: boolean;
  serviceWorkerScope: string | null;
  cacheSupported: boolean;
  secureContext: boolean;
  isStandaloneInstalled: boolean;
}

function detectPlatform(): ClientPlatform {
  if (typeof navigator === 'undefined') return 'other';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  if (/windows|win32|win64/.test(ua)) return 'windows';
  if (/macintosh|mac os x/.test(ua)) return 'macos';
  if (/linux/.test(ua)) return 'linux';
  return 'other';
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [platform] = useState<ClientPlatform>(() => detectPlatform());
  const isIOS = platform === 'ios';
  const isAndroid = platform === 'android';
  const isWindows = platform === 'windows';
  const isInIframe = (() => {
    try {
      return typeof window !== 'undefined' && window.self !== window.top;
    } catch {
      return true;
    }
  })();

  const [diagnostics, setDiagnostics] = useState<PWADiagnostics>({
    manifestLoaded: false,
    hasIdAndUrls: false,
    hasStandaloneDisplay: false,
    has192Icon: false,
    has512Icon: false,
    hasMaskableIcon: false,
    hasAppleTouchIcon: false,
    hasShortcuts: false,
    serviceWorkerSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
    serviceWorkerActive: false,
    serviceWorkerScope: null,
    cacheSupported: typeof window !== 'undefined' && 'caches' in window,
    secureContext: typeof window !== 'undefined' ? window.isSecureContext : false,
    isStandaloneInstalled: false,
  });

  const runDiagnostics = useCallback(async () => {
    const isStandalone =
      (typeof window.matchMedia === 'function' &&
        window.matchMedia('(display-mode: standalone)').matches) ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const hasAppleTouchIcon = Boolean(
      document.querySelector('link[rel="apple-touch-icon"][href*="apple-touch-icon.png"]')
    );

    let swActive = false;
    let swScope: string | null = null;
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          swActive = Boolean(reg.active || reg.waiting || reg.installing || navigator.serviceWorker.controller);
          swScope = reg.scope || '/';
        }
      } catch {
        // Ignore SW inspection errors
      }
    }

    let manifestLoaded = false;
    let hasIdAndUrls = false;
    let hasStandaloneDisplay = false;
    let has192Icon = false;
    let has512Icon = false;
    let hasMaskableIcon = false;
    let hasShortcuts = false;

    try {
      const manifestLink = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute('href') || '/manifest.webmanifest';
      const resp = await fetch(manifestLink, { cache: 'no-store' });
      if (resp.ok) {
        const manifest = (await resp.json()) as {
          id?: string;
          start_url?: string;
          scope?: string;
          display?: string;
          icons?: Array<{ sizes?: string; purpose?: string }>;
          shortcuts?: unknown[];
        };
        manifestLoaded = true;
        hasIdAndUrls = Boolean(manifest.id && manifest.start_url && manifest.scope);
        hasStandaloneDisplay = manifest.display === 'standalone';
        const icons = Array.isArray(manifest.icons) ? manifest.icons : [];
        has192Icon = icons.some((i) => String(i.sizes || '').includes('192x192'));
        has512Icon = icons.some((i) => String(i.sizes || '').includes('512x512') && String(i.purpose || 'any').includes('any'));
        hasMaskableIcon = icons.some((i) => String(i.sizes || '').includes('512x512') && String(i.purpose || '').includes('maskable'));
        hasShortcuts = Array.isArray(manifest.shortcuts) && manifest.shortcuts.length > 0;
      }
    } catch {
      // Ignore manifest fetch failure offline
    }

    setDiagnostics({
      manifestLoaded,
      hasIdAndUrls,
      hasStandaloneDisplay,
      has192Icon,
      has512Icon,
      hasMaskableIcon,
      hasAppleTouchIcon,
      hasShortcuts,
      serviceWorkerSupported: 'serviceWorker' in navigator,
      serviceWorkerActive: swActive,
      serviceWorkerScope: swScope,
      cacheSupported: 'caches' in window,
      secureContext: window.isSecureContext,
      isStandaloneInstalled: isStandalone,
    });
  }, []);

  useEffect(() => {
    void runDiagnostics();

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      void runDiagnostics();
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, [runDiagnostics]);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      await runDiagnostics();
      return true;
    }
    return false;
  };

  const refreshPWAStatus = async () => {
    if ('serviceWorker' in navigator) {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update();
      } catch {
        // Ignore
      }
    }
    await runDiagnostics();
  };

  return {
    isInstallable: !!deferredPrompt,
    isInstalled,
    isIOS,
    isAndroid,
    isWindows,
    isInIframe,
    platform,
    diagnostics,
    install,
    refreshPWAStatus,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}
