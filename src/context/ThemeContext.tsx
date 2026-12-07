/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";

type Theme = "dark" | "light";

interface ThemeContextType {
  theme: Theme;
  toggleTheme: (e?: React.MouseEvent<HTMLElement>) => void;
  isSystemTheme: boolean;
  isTransitioning: boolean;
}

interface CelestialEffectState {
  id: number;
  targetTheme: Theme;
  x: number;
  y: number;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: "dark",
  toggleTheme: () => {},
  isSystemTheme: true,
  isTransitioning: false,
});

// Tasteful, airy starfield (16 delicate stars across upper/mid viewport)
const STAR_DOTS = Array.from({ length: 16 }, (_, i) => {
  const left = ((i * 41.3 + 9) % 90) + 5;
  const top = ((i * 21.7 + 7) % 68) + 6;
  const size = i % 4 === 0 ? 2.5 : 1.6;
  const colors = ["#ffffff", "#e0f2fe", "#c7d2fe"];
  const color = colors[i % colors.length];
  const delay = (i % 6) * 30;
  const dur = 460 + (i % 4) * 45;
  return { id: i, left, top, size, color, delay, dur };
});

// 5 crisp small 4-point sparkles
const SPARKLE_STARS = [
  { id: 0, left: 18, top: 16, size: 11, color: "#ffffff", delay: 40, dur: 520 },
  { id: 1, left: 48, top: 12, size: 10, color: "#e0f2fe", delay: 90, dur: 500 },
  { id: 2, left: 76, top: 20, size: 12, color: "#fef3c7", delay: 60, dur: 540 },
  { id: 3, left: 30, top: 44, size: 9, color: "#c7d2fe", delay: 110, dur: 490 },
  { id: 4, left: 68, top: 50, size: 10, color: "#e0f2fe", delay: 80, dur: 520 },
];

function applyThemeToDOM(nextTheme: Theme) {
  const root = document.documentElement;
  if (nextTheme === "light") {
    root.classList.remove("dark");
    root.classList.add("light");
    root.style.colorScheme = "light";
  } else {
    root.classList.remove("light");
    root.classList.add("dark");
    root.style.colorScheme = "dark";
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", nextTheme === "light" ? "#f5f3ee" : "#000000");
  }
}

const CelestialTransitionOverlay: React.FC<{ fx: CelestialEffectState }> = ({ fx }) => {
  const vars = {
    "--cx": `${fx.x}px`,
    "--cy": `${fx.y}px`,
  } as React.CSSProperties;

  if (fx.targetTheme === "dark") {
    return (
      <div className="celestial-overlay" style={vars} aria-hidden="true">
        <div className="celestial-night-tint" />
        <div className="celestial-moon-glow" />

        {STAR_DOTS.map((star) => (
          <span
            key={star.id}
            className="celestial-star-dot"
            style={
              {
                left: `${star.left}%`,
                top: `${star.top}%`,
                width: `${star.size}px`,
                height: `${star.size}px`,
                backgroundColor: star.color,
                boxShadow: `0 0 ${star.size * 2.5}px ${star.color}`,
                "--delay": `${star.delay}ms`,
                "--dur": `${star.dur}ms`,
              } as React.CSSProperties
            }
          />
        ))}

        {SPARKLE_STARS.map((sp) => (
          <svg
            key={sp.id}
            className="celestial-star-sparkle"
            width={sp.size}
            height={sp.size}
            viewBox="0 0 24 24"
            fill="none"
            style={
              {
                left: `${sp.left}%`,
                top: `${sp.top}%`,
                filter: `drop-shadow(0 0 4px ${sp.color})`,
                "--delay": `${sp.delay}ms`,
                "--dur": `${sp.dur}ms`,
              } as React.CSSProperties
            }
          >
            <path
              d="M12 2L14.2 9.8L22 12L14.2 14.2L12 22L9.8 14.2L2 12L9.8 9.8L12 2Z"
              fill={sp.color}
            />
          </svg>
        ))}

        {/* One subtle shooting star */}
        <span
          className="celestial-shooting-star"
          style={{ left: "58%", top: "14%", width: "95px" }}
        />
      </div>
    );
  }

  // Light Theme: Soft, airy sunlit bloom radiating from the toggle button
  return (
    <div className="celestial-overlay" style={vars} aria-hidden="true">
      <div className="celestial-sun-tint" />
      <div className="celestial-sun-rays" />
      <div className="celestial-sun-ring" />
      <div className="celestial-sun-core" />
    </div>
  );
};

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [hasManualOverride, setHasManualOverride] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return localStorage.getItem("mono_theme") !== null;
    }
    return false;
  });

  const [theme, setTheme] = useState<Theme>(() => {
    if (typeof window !== "undefined") {
      const saved = localStorage.getItem("mono_theme") as Theme;
      if (saved === "light" || saved === "dark") {
        return saved;
      }
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        return "dark";
      }
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches) {
        return "light";
      }
    }
    return "dark";
  });

  const [celestialFX, setCelestialFX] = useState<CelestialEffectState | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const cleanupTimerRef = useRef<number | null>(null);
  const fxCounterRef = useRef<number>(0);

  // Listen for OS theme preference changes when no manual override is set
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    const handleSystemThemeChange = (e: MediaQueryListEvent) => {
      if (!hasManualOverride) {
        setTheme(e.matches ? "dark" : "light");
      }
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener("change", handleSystemThemeChange);
    } else {
      mediaQuery.addListener(handleSystemThemeChange);
    }

    return () => {
      if (mediaQuery.removeEventListener) {
        mediaQuery.removeEventListener("change", handleSystemThemeChange);
      } else {
        mediaQuery.removeListener(handleSystemThemeChange);
      }
    };
  }, [hasManualOverride]);

  // Sync documentElement classes, color-scheme, and PWA theme-color on initial mount & theme change
  useEffect(() => {
    applyThemeToDOM(theme);
  }, [theme]);

  useEffect(() => {
    return () => {
      if (fadeTimerRef.current) window.clearTimeout(fadeTimerRef.current);
      if (cleanupTimerRef.current) window.clearTimeout(cleanupTimerRef.current);
      document.documentElement.classList.remove("theme-celestial-fade");
    };
  }, []);

  const toggleTheme = useCallback(
    (e?: React.MouseEvent<HTMLElement>) => {
      const nextTheme: Theme = theme === "dark" ? "light" : "dark";
      const root = document.documentElement;

      if (fadeTimerRef.current) {
        window.clearTimeout(fadeTimerRef.current);
        fadeTimerRef.current = null;
      }
      if (cleanupTimerRef.current) {
        window.clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }

      const commitTheme = () => {
        try {
          localStorage.setItem("mono_theme", nextTheme);
        } catch {
          // ignore storage errors
        }
        setHasManualOverride(true);
        applyThemeToDOM(nextTheme);
        setTheme(nextTheme);
      };

      const prefersReducedMotion =
        typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      if (prefersReducedMotion) {
        commitTheme();
        return;
      }

      // Origin point at toggle button center
      let x = typeof window !== "undefined" ? window.innerWidth - 76 : 1200;
      let y = 28;
      if (e && e.currentTarget) {
        const rect = e.currentTarget.getBoundingClientRect();
        x = Math.round(rect.left + rect.width / 2);
        y = Math.round(rect.top + rect.height / 2);
      } else if (e && typeof e.clientX === "number" && e.clientX > 0) {
        x = Math.round(e.clientX);
        y = Math.round(e.clientY);
      }

      // Switch theme immediately with a silky 280ms color crossfade while the light celestial accent plays
      root.classList.add("theme-celestial-fade");
      commitTheme();

      fxCounterRef.current += 1;
      const fxId = fxCounterRef.current;

      setCelestialFX({
        id: fxId,
        targetTheme: nextTheme,
        x,
        y,
      });

      fadeTimerRef.current = window.setTimeout(() => {
        root.classList.remove("theme-celestial-fade");
      }, 320);

      cleanupTimerRef.current = window.setTimeout(() => {
        setCelestialFX((curr) => (curr && curr.id === fxId ? null : curr));
      }, 640);
    },
    [theme]
  );

  return (
    <ThemeContext.Provider
      value={{
        theme,
        toggleTheme,
        isSystemTheme: !hasManualOverride,
        isTransitioning: celestialFX !== null,
      }}
    >
      {children}
      {celestialFX &&
        typeof document !== "undefined" &&
        createPortal(
          <CelestialTransitionOverlay key={celestialFX.id} fx={celestialFX} />,
          document.body
        )}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
