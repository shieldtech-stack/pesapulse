"use client";

import { useEffect, useState } from "react";

/** Chrome/Edge fire this instead of the standard Event when the app is installable. */
type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * Registers the service worker and shows an "Install app" button whenever the
 * browser reports the PWA can be installed (Android Chrome, desktop Chrome/Edge).
 * Renders nothing when installs are not available, e.g. iOS Safari.
 */
export default function PwaClient() {
  const [installEvent, setInstallEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) {
      const register = () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {
          /* installation still works without the worker on browsers that allow it */
        });
      };
      if (document.readyState === "complete") register();
      else window.addEventListener("load", register, { once: true });
    }

    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setInstallEvent(null);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (!installEvent || installed || dismissed) return null;

  return (
    <div className="fixed bottom-4 right-4 z-50 flex items-center gap-1 rounded-full bg-emerald-500 pl-4 pr-1.5 py-1.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/25 print:hidden">
      <button
        type="button"
        onClick={async () => {
          const event = installEvent;
          setInstallEvent(null);
          await event.prompt();
          await event.userChoice;
        }}
      >
        Install app
      </button>
      <button
        type="button"
        aria-label="Dismiss install prompt"
        onClick={() => setDismissed(true)}
        className="rounded-full px-2 py-0.5 text-slate-900/70 hover:text-slate-950"
      >
        ×
      </button>
    </div>
  );
}
