# Subsets the deck fonts to the characters a Russian/English talk uses and writes
# them as WOFF into engine/text/faces/ (inlined into a deck's .html only when the
# deck imports them). Variable axes and OpenType layout features are kept.
#
# Sources (SIL Open Font License 1.1, from https://github.com/google/fonts, ofl/):
#   inter/Inter[opsz,wght].ttf, inter/Inter-Italic[opsz,wght].ttf   (Inter 4.001)
#   manrope/Manrope[wght].ttf                                       (Manrope 4.505)
#   jetbrainsmono/JetBrainsMono[wght].ttf                           (JetBrains Mono 2.211)
#   unbounded/Unbounded[wght].ttf                                   (Unbounded 1.701)
# Download them into one folder (names as on GitHub, or with the folder prefixed
# as "inter__Inter[opsz,wght].ttf") and run:
#   python tools/subset-fonts.py <folder>
# Needs fontTools (pip install fonttools).
import glob
import os
import sys

from fontTools import subset

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'engine', 'text', 'faces')

FONTS = {
    'Inter[opsz,wght].ttf': 'inter.woff',
    'Inter-Italic[opsz,wght].ttf': 'inter-italic.woff',
    'Manrope[wght].ttf': 'manrope.woff',
    'JetBrainsMono[wght].ttf': 'jetbrains-mono.woff',
    'Unbounded[wght].ttf': 'unbounded.woff',
}

# Latin + Latin-1, Greek (alpha, theta, pi in formulas), Cyrillic (+ Ukrainian/Belarusian/Kazakh
# basics), combining acute (stress marks), punctuation, super/subscripts, currency, numero,
# arrows, maths, geometric shapes, a few symbols.
UNICODES = (
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0300-0301,U+0370-03FF,'
    'U+0400-045F,U+0490-0491,U+04B0-04B1,U+2000-206F,U+2070-209F,U+20AC,U+20BD,U+2116,U+2122,'
    'U+2190-21FF,U+2200-22FF,U+2300-23FF,U+25A0-25FF,U+2600-26FF'
)


def find(folder: str, name: str) -> str:
    for p in glob.glob(os.path.join(folder, '*')):
        base = os.path.basename(p)
        if base == name or base.endswith('__' + name):
            return p
    raise SystemExit(f'missing {name} in {folder}')


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit('usage: python tools/subset-fonts.py <folder with the source .ttf files>')
    os.makedirs(OUT, exist_ok=True)
    for src, dst in FONTS.items():
        out = os.path.join(OUT, dst)
        subset.main([
            find(sys.argv[1], src),
            f'--unicodes={UNICODES}',
            '--layout-features=*',
            '--flavor=woff',
            '--hinting',  # kept: small text is rasterised by the system (DirectWrite)
            '--name-IDs=*',
            '--notdef-outline',
            f'--output-file={out}',
        ])
        print(f'{dst}: {os.path.getsize(out) // 1024} KB')


if __name__ == '__main__':
    main()
