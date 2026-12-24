// The button that switches between light and dark. The page follows the
// device's setting until the button is pressed. The choice lasts until the page
// is closed or loaded again: it is not stored.

export function initTheme(doc, { win = globalThis.window } = {}) {
  const root = doc.documentElement;
  const button = doc.getElementById('theme');
  const label = button.getElementsByTagName('span')[0];
  const deviceLight = win.matchMedia('(prefers-color-scheme: light)');
  const mode = () => root.dataset.theme ?? (deviceLight.matches ? 'light' : 'dark');
  const update = () => {
    label.textContent = mode() === 'dark' ? 'Light mode' : 'Dark mode';
  };
  button.addEventListener('click', () => {
    root.dataset.theme = mode() === 'dark' ? 'light' : 'dark';
    update();
  });
  deviceLight.addEventListener('change', update);
  update();
  // The button is hidden in the page until it works.
  button.hidden = false;
}

if (typeof document !== 'undefined') {
  initTheme(document);
}
