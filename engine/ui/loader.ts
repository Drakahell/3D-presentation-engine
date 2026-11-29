// Loading screen shown while the deck warms up (and while it recovers a lost
// WebGL context). Deliberately plain: a thin progress line on the page
// background. Decks can pass their own `Loader` or `false`.

export interface Loader {
  /** p in 0..1; label is a short status line. */
  progress(p: number, label?: string): void;
  /** Fade out and remove. */
  done(): void;
}

export function defaultLoader(): Loader {
  const root = document.createElement('div');
  root.setAttribute('role', 'progressbar');
  root.setAttribute('aria-valuemin', '0');
  root.setAttribute('aria-valuemax', '100');
  const bg = getComputedStyle(document.body).backgroundColor;
  Object.assign(root.style, {
    position: 'fixed',
    inset: '0',
    display: 'grid',
    placeItems: 'center',
    background: bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#0d0e12',
    zIndex: '10',
    transition: 'opacity .45s ease',
    pointerEvents: 'none',
  } satisfies Partial<CSSStyleDeclaration>);
  const box = document.createElement('div');
  Object.assign(box.style, { width: 'min(220px, 40vw)', display: 'grid', gap: '10px' });
  const track = document.createElement('div');
  Object.assign(track.style, { height: '2px', background: 'rgba(255,255,255,.12)', overflow: 'hidden', borderRadius: '1px' });
  const bar = document.createElement('div');
  Object.assign(bar.style, {
    height: '100%',
    width: '100%',
    background: 'rgba(255,255,255,.75)',
    transformOrigin: 'left',
    transform: 'scaleX(0)',
    transition: 'transform .2s ease-out',
  });
  const label = document.createElement('div');
  Object.assign(label.style, {
    font: '12px/1.4 system-ui, sans-serif',
    color: 'rgba(255,255,255,.45)',
    textAlign: 'center',
    letterSpacing: '.04em',
    minHeight: '1.4em',
  });
  track.append(bar);
  box.append(track, label);
  root.append(box);
  document.body.append(root);

  return {
    progress(p, text) {
      const v = Math.max(0, Math.min(1, p));
      bar.style.transform = `scaleX(${v})`;
      root.setAttribute('aria-valuenow', String(Math.round(v * 100)));
      if (text !== undefined) label.textContent = text;
    },
    done() {
      root.style.opacity = '0';
      window.setTimeout(() => root.remove(), 500);
    },
  };
}
