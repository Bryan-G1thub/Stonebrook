"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";

const STORAGE_KEY = "turbo-theme";

type ThemeValue = {
  dark: boolean;
  toggle: () => void;
};

const ThemeContext = createContext<ThemeValue | null>(null);

export function useTurboTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTurboTheme must be used inside TurboThemeProvider");
  return value;
}

export function TurboThemeProvider({ children }: { children: ReactNode }) {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    const next = saved === "dark";
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    return () => {
      document.documentElement.classList.remove("dark");
    };
  }, []);

  const toggle = () => {
    setDark((prev) => {
      const next = !prev;
      window.localStorage.setItem(STORAGE_KEY, next ? "dark" : "light");
      document.documentElement.classList.toggle("dark", next);
      return next;
    });
  };

  return (
    <ThemeContext.Provider value={{ dark, toggle }}>
      <div className="turbo-app">{children}</div>
    </ThemeContext.Provider>
  );
}

export function ThemeToggle() {
  const { dark, toggle } = useTurboTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light mode" : "Switch to night mode"}
      className="turbo-icon flex size-10 items-center justify-center rounded-full"
    >
      {dark ? (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3v1.5M12 19.5V21M4.2 4.2l1.1 1.1M18.7 18.7l1.1 1.1M3 12h1.5M19.5 12H21M4.2 19.8l1.1-1.1M18.7 5.3l1.1-1.1" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M16.5 13.5A6.5 6.5 0 0 1 10.5 4 7 7 0 1 0 20 13.2a6.4 6.4 0 0 1-3.5.3Z" />
        </svg>
      )}
    </button>
  );
}
