"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";

interface PrivacyModeContextValue {
  isPrivacyMode: boolean;
  setPrivacyMode: (enabled: boolean) => void;
  togglePrivacyMode: () => void;
}

const PrivacyModeContext = createContext<PrivacyModeContextValue>({
  isPrivacyMode: false,
  setPrivacyMode: () => {},
  togglePrivacyMode: () => {},
});

const STORAGE_KEY = "portfolio_privacy_mode";
const COOKIE_KEY = "ui_privacy";
const PRIVACY_EVENT = "portfolio:privacy-change";

function applyPrivacyAttribute(enabled: boolean) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-privacy", enabled ? "on" : "off");
  document.cookie = `${COOKIE_KEY}=${enabled ? "true" : "false"}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function subscribePrivacy(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => onStoreChange();
  window.addEventListener("storage", handler);
  window.addEventListener(PRIVACY_EVENT, handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener(PRIVACY_EVENT, handler);
  };
}

export function PrivacyModeProvider({
  initialPrivacyMode = false,
  syncToServer = true,
  children,
}: {
  initialPrivacyMode?: boolean;
  syncToServer?: boolean;
  children: React.ReactNode;
}) {
  const isPrivacyMode = useSyncExternalStore<boolean>(
    subscribePrivacy,
    () => {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved === "true" || saved === "false") {
          return saved === "true";
        }
      } catch {
        // Ignore storage restrictions
      }
      return initialPrivacyMode;
    },
    () => initialPrivacyMode
  );

  useEffect(() => {
    applyPrivacyAttribute(isPrivacyMode);
  }, [isPrivacyMode]);

  const setPrivacyMode = useCallback(
    (enabled: boolean) => {
      applyPrivacyAttribute(enabled);
      try {
        window.localStorage.setItem(STORAGE_KEY, String(enabled));
      } catch {
        // Ignore storage restrictions
      }
      if (typeof window !== "undefined") {
        window.dispatchEvent(new Event(PRIVACY_EVENT));
      }
      if (syncToServer && typeof fetch === "function") {
        void fetch("/api/auth/preferences", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ privacyMode: enabled }),
        }).catch(() => {});
      }
    },
    [syncToServer]
  );

  const togglePrivacyMode = useCallback(() => {
    setPrivacyMode(!isPrivacyMode);
  }, [isPrivacyMode, setPrivacyMode]);

  return (
    <PrivacyModeContext.Provider
      value={{ isPrivacyMode, setPrivacyMode, togglePrivacyMode }}
    >
      {children}
    </PrivacyModeContext.Provider>
  );
}

export function usePrivacyMode() {
  return useContext(PrivacyModeContext);
}
