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

let pendingThemeSwitchRaf: number | null = null;

function clearThemeSwitchingFlag(root: HTMLElement) {
  pendingThemeSwitchRaf = null;
  root.removeAttribute("data-theme-switching");
}

function applyThemeToDocument(theme: ThemePolarity) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const previousTheme = root.getAttribute("data-theme");
  const isThemeSwitch = previousTheme !== theme;

  if (isThemeSwitch) {
    root.setAttribute("data-theme-switching", "true");
  }

  root.setAttribute("data-theme", theme);
  document.cookie = `${COOKIE_KEY}=${theme}; Path=/; Max-Age=31536000; SameSite=Lax`;

  if (!isThemeSwitch) {
    return;
  }

  // Force synchronous reflow while transition-duration is 0ms so surfaces, text,
  // and transition-colors controls switch polarity atomically without mid-fade contrast loss.
  void root.offsetHeight;

  if (
    typeof window !== "undefined" &&
    typeof window.requestAnimationFrame === "function"
  ) {
    if (
      pendingThemeSwitchRaf !== null &&
      typeof window.cancelAnimationFrame === "function"
    ) {
      window.cancelAnimationFrame(pendingThemeSwitchRaf);
    }
    pendingThemeSwitchRaf = window.requestAnimationFrame(() => {
      clearThemeSwitchingFlag(root);
    });
  } else {
    clearThemeSwitchingFlag(root);
  }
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
