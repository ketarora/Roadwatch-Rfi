const STORAGE_KEY = 'roadwatch-theme';

export const readTheme = () =>
  document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // private mode: the theme simply will not persist
  }
  return theme;
}

export const otherTheme = (theme) => (theme === 'dark' ? 'light' : 'dark');
