/** Plain DOM message shown when the deck cannot run (no WebGL2, fatal error). */
export function showFallback(message: string): void {
  const el = document.createElement('div');
  el.setAttribute('role', 'alert');
  el.textContent = message;
  Object.assign(el.style, {
    position: 'fixed',
    inset: '0',
    display: 'grid',
    placeContent: 'center',
    padding: '24px',
    textAlign: 'center',
    font: '18px/1.5 system-ui, sans-serif',
    color: '#e8eaf0',
    background: '#0d0e12',
  });
  document.body.append(el);
}
