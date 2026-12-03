const STORAGE_KEY = 'roadwatch-theme';

export const readTheme = () =>
  document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f6fa' : '#07090d');
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // private mode: theme simply will not persist across reloads
  }
  return theme;
}

export const otherTheme = (theme) => (theme === 'dark' ? 'light' : 'dark');
