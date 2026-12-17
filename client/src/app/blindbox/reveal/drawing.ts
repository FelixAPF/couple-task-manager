export type Context = CanvasRenderingContext2D;
export interface Frame {
  c: Context;
  t: number; // time in seconds
  p: number; // fraction of the reveal
  color: string;
  field: Context;
  power: number;
}
export type Painter = (frame: Frame) => void;
export const tau = Math.PI * 2;
export const clamp = (x: number) => Math.min(1, Math.max(0, x));
export const fract = (x: number) => x - Math.floor(x);
export const seed = (i: number) => fract(Math.sin(i * 127.1 + 311.7) * 43758.5453);
export const side = (i: number) => (i % 2 === 0 ? -1 : 1);
export const hue = (h: number) => 'hsl(' + h + ' 92% 71%)';

export function gradient(g: CanvasGradient, ...colors: string[]) {
  colors.forEach((color, i) => g.addColorStop(i / (colors.length - 1), color));
  return g;
}

export function glow(c: Context, x: number, y: number, r: number, color: string, alpha = 1) {
  const opacity = c.globalAlpha;
  c.globalAlpha *= clamp(alpha);
  c.fillStyle = gradient(c.createRadialGradient(x, y, 0, x, y, r), color, 'transparent');
  c.fillRect(x - r, y - r, 2 * r, 2 * r);
  c.globalAlpha = opacity;
}

export function star(c: Context, x: number, y: number, r: number, color: string) {
  glow(c, x, y, 1.7 * r, color, 0.48);
  c.fillStyle = '#fff';
  c.beginPath();
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x + 0.06 * r, y - 0.08 * r, x + 0.72 * r, y);
  c.quadraticCurveTo(x + 0.06 * r, y + 0.08 * r, x, y + r);
  c.quadraticCurveTo(x - 0.06 * r, y + 0.08 * r, x - 0.72 * r, y);
  c.quadraticCurveTo(x - 0.06 * r, y - 0.08 * r, x, y - r);
  c.fill();
}

export function line(c: Context, stroke: string | CanvasGradient, width: number, opacity = 1) {
  const alpha = c.globalAlpha;
  c.globalAlpha *= clamp(opacity);
  c.strokeStyle = stroke;
  c.lineWidth = width;
  c.stroke();
  c.globalAlpha = alpha;
}

export function luminous(c: Context, color: string, width: number) {
  line(c, color, width * 10, 0.09);
  line(c, color, width * 4, 0.25);
  line(c, color, width * 1.8, 0.8);
  line(c, '#fff', width * 0.62);
}

export function polygon(c: Context, fill: string | CanvasGradient, ...points: number[]) {
  c.fillStyle = fill;
  c.beginPath();
  c.moveTo(points[0], points[1]);
  for (let i = 2; i < points.length; i += 2) c.lineTo(points[i], points[i + 1]);
  c.closePath();
  c.fill();
}

export function sparks({ c, t, power }: Frame, color: string, count: number, speed = 80) {
  c.save();
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < count * power; i++) {
    const z = seed(i * 2);
    const life = fract(seed(i + 15) + (speed * t * (0.5 + z)) / 540);
    const x = side(i) * (136 + 127 * seed(i + 203) + 13 * Math.sin(t * 2 + i));
    const y = 270 - 540 * life;
    c.globalAlpha = Math.sin(life * Math.PI) * (0.6 + 0.4 * Math.sin(t * 5 + i));
    glow(c, x, y, 3 + 6 * z, color, 0.42);
    c.fillStyle = color;
    c.beginPath();
    c.ellipse(x, y, 0.5 + z, 0.8 + 2.3 * z, 0.35 * Math.cos(i), 0, tau);
    c.fill();
  }
  c.restore();
}

// Seamless seeded value noise. The same field is advected each frame to
// maintain continuous eddies instead of flickering random pixels.
const lattice = Float32Array.from({ length: 256 * 256 }, (_, i) => seed(i));
export function noise(x: number, y: number) {
  const i = Math.floor(x),
    j = Math.floor(y);
  let u = x - i,
    v = y - j;
  u *= u * (3 - 2 * u);
  v *= v * (3 - 2 * v);
  const a = i & 255,
    b = (i + 1) & 255,
    lo = (j & 255) * 256,
    hi = ((j + 1) & 255) * 256;
  return (
    (lattice[lo + a] * (1 - u) + lattice[lo + b] * u) * (1 - v) +
    (lattice[hi + a] * (1 - u) + lattice[hi + b] * u) * v
  );
}
