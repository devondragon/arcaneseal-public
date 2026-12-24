// Puts a note into the page as plain text. The text is never parsed as HTML,
// so tags show as typed and links can't be clicked.

export function renderNote(container, text) {
  container.textContent = text;
}
