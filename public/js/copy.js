// A button that copies text and says "Copied" or "Copy failed" for a moment.

const SHOWN_MS = 1600;

export function copyOnClick(button, getText) {
  if (!button) return;
  const label = button.textContent;
  let timer;
  button.addEventListener('click', async () => {
    let result = 'Copied';
    try {
      await navigator.clipboard.writeText(getText());
    } catch {
      result = 'Copy failed';
    }
    button.textContent = result;
    clearTimeout(timer);
    timer = setTimeout(() => {
      button.textContent = label;
    }, SHOWN_MS);
  });
}
