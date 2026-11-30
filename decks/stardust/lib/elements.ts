// Where each element mostly comes from — a simplified, one-origin-per-element
// version of the well-known "cosmic origins" periodic table.

export type Origin = 'bang' | 'rays' | 'small' | 'massive' | 'dwarf' | 'merger' | 'human';

export const ORIGINS: { id: Origin; label: string; color: string }[] = [
  { id: 'bang', label: 'Большой взрыв', color: '#7fb2ff' },
  { id: 'rays', label: 'Космические лучи', color: '#b08cff' },
  { id: 'small', label: 'Умирающие звёзды вроде Солнца', color: '#7fe0a0' },
  { id: 'massive', label: 'Взрывы массивных звёзд', color: '#ffad5c' },
  { id: 'dwarf', label: 'Взрывы белых карликов', color: '#ff7aa8' },
  { id: 'merger', label: 'Слияния нейтронных звёзд', color: '#ffe066' },
  { id: 'human', label: 'Получены людьми', color: '#6c7385' },
];

const SYMBOLS =
  'H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(
    ' ',
  );

/** Dominant origin by atomic number ranges (inclusive). */
const RANGES: [number, number, Origin][] = [
  [1, 2, 'bang'],
  [3, 5, 'rays'],
  [6, 7, 'small'],
  [8, 22, 'massive'],
  [23, 28, 'dwarf'],
  [29, 37, 'massive'],
  [38, 42, 'small'],
  [43, 43, 'human'],
  [44, 47, 'merger'],
  [48, 50, 'small'],
  [51, 55, 'merger'],
  [56, 58, 'small'],
  [59, 59, 'merger'],
  [60, 60, 'small'],
  [61, 61, 'human'],
  [62, 71, 'merger'],
  [72, 72, 'small'],
  [73, 73, 'merger'],
  [74, 74, 'small'],
  [75, 79, 'merger'],
  [80, 83, 'small'],
  [84, 92, 'merger'],
  [93, 118, 'human'],
];

export interface Element {
  z: number;
  symbol: string;
  origin: Origin;
  /** Grid cell: columns 0..17, rows 0..6 main table, 8..9 lanthanides/actinides. */
  col: number;
  row: number;
}

function cell(z: number): [number, number] {
  if (z === 1) return [0, 0];
  if (z === 2) return [17, 0];
  const period = (from: number, row: number): [number, number] | null => {
    const i = z - from;
    if (i < 2) return [i, row];
    return null;
  };
  if (z <= 10) return period(3, 1) ?? [12 + (z - 5), 1];
  if (z <= 18) return period(11, 2) ?? [12 + (z - 13), 2];
  if (z <= 36) return [z - 19, 3];
  if (z <= 54) return [z - 37, 4];
  if (z <= 56) return [z - 55, 5];
  if (z <= 71) return [2 + (z - 57), 8];
  if (z <= 86) return [3 + (z - 72), 5];
  if (z <= 88) return [z - 87, 6];
  if (z <= 103) return [2 + (z - 89), 9];
  return [3 + (z - 104), 6];
}

export const ELEMENTS: Element[] = SYMBOLS.map((symbol, i) => {
  const z = i + 1;
  const origin = RANGES.find(([a, b]) => z >= a && z <= b)![2];
  const [col, row] = cell(z);
  return { z, symbol, origin, col, row };
});
