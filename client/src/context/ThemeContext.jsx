import { createContext, useCallback, useContext, useEffect, useState } from 'react';

/*
 * Light / dark theme.
 *
 * The whole switch is one attribute on <html>: styles.css defines the palette
 * under :root and overrides it under [data-theme='dark'], so nothing in the
 * components has to know which theme is on.
 *
 * First visit follows the operating system. Once the user picks a side that
 * choice is remembered and the OS stops being consulted — a deliberate choice
 * should not be undone by the machine going dark at sunset.
 */

const KEY = 'elevage_theme';
const ThemeContext = createContext({ theme: 'light', toggle: () => {}, setTheme: () => {} });

const systemTheme = () =>
  (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export const storedTheme = () => {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'dark' || saved === 'light' ? saved : systemTheme();
  } catch {
    return 'light';           // private mode, storage blocked — just use light
  }
};

export function ThemeProvider({ children }) {
  const [theme, setThemeState] = useState(storedTheme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    // keep the mobile browser chrome in step with the page
    document.querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', theme === 'dark' ? '#171320' : '#341F5A');
    try { localStorage.setItem(KEY, theme); } catch { /* ignore */ }
  }, [theme]);

  // follow the OS until the user has made a choice of their own
  useEffect(() => {
    let saved = null;
    try { saved = localStorage.getItem(KEY); } catch { /* ignore */ }
    if (saved === 'dark' || saved === 'light') return undefined;
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    if (!mq) return undefined;
    const onChange = (e) => setThemeState(e.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  const setTheme = useCallback((t) => setThemeState(t === 'dark' ? 'dark' : 'light'), []);
  const toggle = useCallback(() => setThemeState((t) => (t === 'dark' ? 'light' : 'dark')), []);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, toggle }}>
      {children}
    </ThemeContext.Provider>
  );
}

export const useTheme = () => useContext(ThemeContext);