// A date and time in the visitor's own time zone, for example
// "December 31, 2026 at 12:00 PM".

export function formatDateTime(ms) {
  return new Date(ms).toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short' });
}
