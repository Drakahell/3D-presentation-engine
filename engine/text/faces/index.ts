// Embedded font faces (SIL Open Font License 1.1, licences next to the files):
// Inter (text, upright + italic), Manrope (display), Unbounded (wide titles),
// JetBrains Mono (numbers, code). Variable fonts, subset to Latin, Greek and
// Cyrillic by tools/subset-fonts.py; any weight in the range is available.
// A deck that imports this module carries the files inside its .html (~640 KB
// for all five), so the talk looks the same on any machine; decks that do not
// import it keep the system fonts.
//
//   import { embeddedFonts } from '@engine/text/faces';
//   createDeck({ fonts: embeddedFonts(), … })                 // roles below
//   createDeck({ fonts: embeddedFonts({ display: { family: FAMILY.unbounded, weight: 500 } }) })
import type { FontFaceSpec, FontOptions, FontRole } from '../fonts';
import interItalicUrl from './inter-italic.woff?url';
import interUrl from './inter.woff?url';
import monoUrl from './jetbrains-mono.woff?url';
import manropeUrl from './manrope.woff?url';
import unboundedUrl from './unbounded.woff?url';

const SANS_FALLBACK = '"Segoe UI", "Helvetica Neue", Helvetica, Arial, sans-serif';

/** CSS family lists: the embedded face first, system fonts behind it. */
export const FAMILY = {
  inter: `"Inter", ${SANS_FALLBACK}`,
  manrope: `"Manrope", "Inter", ${SANS_FALLBACK}`,
  unbounded: `"Unbounded", "Manrope", ${SANS_FALLBACK}`,
  mono: '"JetBrains Mono", "Cascadia Mono", Consolas, monospace',
} as const;

export const INTER: FontFaceSpec[] = [
  { family: 'Inter', src: interUrl, weight: '100 900' },
  { family: 'Inter', src: interItalicUrl, weight: '100 900', style: 'italic' },
];
export const MANROPE: FontFaceSpec[] = [{ family: 'Manrope', src: manropeUrl, weight: '200 800' }];
export const UNBOUNDED: FontFaceSpec[] = [{ family: 'Unbounded', src: unboundedUrl, weight: '200 900' }];
export const JETBRAINS_MONO: FontFaceSpec[] = [{ family: 'JetBrains Mono', src: monoUrl, weight: '100 800' }];

/** Every embedded face. */
export const FACES: FontFaceSpec[] = [...INTER, ...MANROPE, ...UNBOUNDED, ...JETBRAINS_MONO];

/** Default roles on the embedded faces. */
export const ROLES: Record<string, FontRole> = {
  display: { family: FAMILY.manrope, weight: 600 },
  title: { family: FAMILY.unbounded, weight: 500 },
  text: { family: FAMILY.inter, weight: 400 },
  strong: { family: FAMILY.inter, weight: 600 },
  mono: { family: FAMILY.mono, weight: 400 },
};

/** Font options for createDeck: all embedded faces, the roles above, `roles` merged over them. */
export function embeddedFonts(roles: Record<string, FontRole> = {}): FontOptions {
  return { faces: FACES, roles: { ...ROLES, ...roles } };
}
