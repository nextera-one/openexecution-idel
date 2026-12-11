(() => {
  'use strict';
  const root = document.documentElement;
  if (!root || root.dataset.openatUi === 'ready') return;
  root.dataset.openatUi = 'ready';
  const themeKey = 'openat-theme';
  const readingKey = 'openat-reading-mode';
  const read = key => {
    if (!key) return null;
    try { return window.localStorage.getItem(key); } catch { return null; }
  };
  const write = (key, value) => {
    try { window.localStorage.setItem(key, value); } catch { /* Session controls still work. */ }
  };
  const validTheme = value => value === 'light' || value === 'dark';
  const savedTheme = read(themeKey);
  const legacyThemeValue = read(root.getAttribute('data-openat-legacy-theme-key'));
  const legacyTheme = legacyThemeValue === '1' ? 'dark' : legacyThemeValue === '0' ? 'light' : legacyThemeValue;
  let theme = validTheme(savedTheme) ? savedTheme : validTheme(legacyTheme) ? legacyTheme : 'light';
  const savedReading = read(readingKey);
  const legacyReading = read(root.getAttribute('data-openat-legacy-reading-key'));
  let reading = savedReading === 'on' || (savedReading !== 'off' && (legacyReading === 'true' || legacyReading === 'on'));
  const apply = () => {
    root.dataset.theme = theme;
    root.dataset.reading = String(reading);
    for (const button of document.querySelectorAll('[data-openat-theme]')) {
      button.disabled = false;
      button.setAttribute('aria-pressed', String(theme === 'dark'));
      button.title = theme === 'dark' ? 'Use light colors' : 'Use dark colors';
    }
    for (const button of document.querySelectorAll('[data-openat-reading]')) {
      button.disabled = false;
      button.setAttribute('aria-pressed', String(reading));
      button.title = reading ? 'Use the standard page layout' : 'Use a comfortable reading width';
    }
  };
  // Apply explicit stored choices before styles paint. Fresh visits always use light.
  apply();
  const bind = () => {
    for (const button of document.querySelectorAll('[data-openat-theme]')) {
      button.addEventListener('click', () => {
        theme = theme === 'dark' ? 'light' : 'dark';
        write(themeKey, theme);
        apply();
      });
    }
    for (const button of document.querySelectorAll('[data-openat-reading]')) {
      button.addEventListener('click', () => {
        reading = !reading;
        write(readingKey, reading ? 'on' : 'off');
        apply();
      });
    }
    apply();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind, { once: true });
  else bind();
  window.addEventListener('storage', event => {
    if (event.key === null) { theme = 'light'; reading = false; }
    else if (event.key === themeKey) theme = validTheme(event.newValue) ? event.newValue : 'light';
    else if (event.key === readingKey) reading = event.newValue === 'on';
    else return;
    apply();
  });
})();
