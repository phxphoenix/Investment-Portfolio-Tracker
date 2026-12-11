"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";

export type ThemePolarity = "dark" | "light";

interface ThemeContextValue {
  theme: ThemePolarity;
  setTheme: (theme: ThemePolarity) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: "dark",
  setTheme: () => {},
  toggleTheme: () => {},
});

const STORAGE_KEY = "portfolio_theme";
const COOKIE_KEY = "ui_theme";
const THEME_EVENT = "portfolio:theme-change";

function applyThemeToDocument(theme: ThemePolarity) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  document.cookie = `${COOKIE_KEY}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;
}

function subscribeTheme(onStoreChange: () => void) {
  if (typeof window === "undefined") return () => {};
  const handler = () => onStoreChange();
  window.addEventListener("storage", handler);
  window.addEventListener(THEME_EVENT, handler);
  return () => {
    window.removeEventListener("storage", handler);
    window.removeEventListener(THEME_EVENT, handler);
  };
}

export function ThemeProvider({
  initialTheme = "dark",
  children,
}: {
  initialTheme?: ThemePolarity;
  children: React.ReactNode;
}) {
  const theme = useSyncExternalStore<ThemePolarity>(
    subscribeTheme,
    () => {
      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved === "dark" || saved === "light") {
          return saved;
        }
      } catch {
        // Ignore storage restrictions
      }
      return initialTheme;
    },
    () => initialTheme
  );

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  const setTheme = useCallback((next: ThemePolarity) => {
    applyThemeToDocument(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access restrictions
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new Event(THEME_EVENT));
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "dark" ? "light" : "dark");
  }, [theme, setTheme]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
