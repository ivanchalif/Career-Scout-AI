import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";

export type Theme = "light" | "dark";

export const THEME_STORAGE_KEY = "career-scout-theme";

export function readStoredTheme(storage?: Pick<Storage, "getItem"> | null): Theme {
  try {
    const stored = storage ? storage.getItem(THEME_STORAGE_KEY) : localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {}
  return "dark";
}

export function applyThemeToDocument(theme: Theme, root: HTMLElement | null = typeof document !== "undefined" ? document.documentElement : null): void {
  if (!root) return;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

type ThemeContextValue = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(() => readStoredTheme());

  useEffect(() => {
    applyThemeToDocument(theme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {}
  }, [theme]);

  const setTheme = (next: Theme) => setThemeState(next);
  const toggleTheme = () => setThemeState((prev) => (prev === "dark" ? "light" : "dark"));

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return ctx;
}

export function ThemeToggle({
  compact = false,
  className = "",
  testId = "theme-toggle",
}: {
  compact?: boolean;
  className?: string;
  testId?: string;
}) {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";
  const label = isDark ? "Switch to light mode" : "Switch to dark mode";

  return (
    <Button
      type="button"
      variant="ghost"
      size={compact ? "icon" : "default"}
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      data-testid={testId}
      className={
        compact
          ? `h-9 w-9 text-muted-foreground hover:text-foreground ${className}`
          : `w-full flex items-center gap-3 justify-start px-3 py-2.5 h-auto text-sidebar-foreground/75 hover:text-sidebar-foreground hover:bg-sidebar-accent/50 ${className}`
      }
    >
      {isDark ? <Sun className="w-5 h-5 shrink-0" aria-hidden="true" /> : <Moon className="w-5 h-5 shrink-0" aria-hidden="true" />}
      {!compact && <span className="text-sm font-medium whitespace-nowrap">{isDark ? "Light mode" : "Dark mode"}</span>}
    </Button>
  );
}
