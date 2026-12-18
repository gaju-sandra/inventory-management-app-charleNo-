// Colours used on receipts and reports.
// The shop's own colour comes from Settings. Text stays dark grey so it is always easy to read.
export const INK = '#15132B'; // main text
export const MUTE = '#5D5B76'; // small, less important text
export const LINE = '#E7E6F1'; // thin lines
export const SOFT = '#F5F5FB'; // light boxes
export const RED = '#C8281C'; // cancelled, late

const parts = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb: number[]) => '#' + rgb.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');

// How bright a colour looks: 0 = black, 1 = white
function brightness(hex: string) {
  const [r, g, b] = parts(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// How well two colours stand apart: 1 = the same, 21 = black on white
const contrast = (a: string, b: string) => {
  const [hi, lo] = [brightness(a), brightness(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

// White or dark text on top of the shop's colour, whichever is easier to read
export const textOn = (color: string) => (contrast(color, '#FFFFFF') >= contrast(color, INK) ? '#FFFFFF' : INK);

// A very light shop colour (yellow, cream) would vanish on white paper as a chart bar: darken it
export function visibleOnWhite(color: string) {
  let c = color;
  while (contrast(c, '#FFFFFF') < 3) c = toHex(parts(c).map((v) => v * 0.94));
  return c;
}
