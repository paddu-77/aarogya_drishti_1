import { createContext, useContext, useEffect, useState } from "react";

const ThemeContext = createContext(null);

function preferredTheme() {
  const saved = localStorage.getItem("ad_theme");
  if (saved === "dark" || saved === "light") return saved;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const initialTheme = preferredTheme();
if (typeof document !== "undefined") document.documentElement.setAttribute("data-theme", initialTheme);

export function ThemeProvider(props) {
  const [theme, setTheme] = useState(initialTheme);

  useEffect(function () {
    document.documentElement.setAttribute("data-theme", theme);
    const color = theme === "dark" ? "#0A1B25" : "#082D40";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", color);
  }, [theme]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    localStorage.setItem("ad_theme", next);
  }

  return <ThemeContext.Provider value={{ theme: theme, toggleTheme: toggleTheme }}>{props.children}</ThemeContext.Provider>;
}

export function useTheme() { return useContext(ThemeContext); }
