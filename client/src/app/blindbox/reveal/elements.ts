import {
  clamp,
  fract,
  Frame,
  glow,
  gradient,
  hue,
  line,
  luminous,
  noise,
  polygon,
  seed,
  side,
  sparks,
  star,
  tau,
} from './drawing';

type Fluid = 'fire' | 'ink' | 'acid' | 'water';
const palettes: Record<Fluid, number[][]> = {
  fire: [
    [98, 5, 3, 0],
    [183, 12, 1, 80],
    [255, 55, 0, 226],
    [255, 138, 5, 255],
    [255, 227, 94, 255],
    [255, 255, 231, 255],
  ],
  ink: [
    [4, 2, 16, 0],
    [8, 4, 23, 125],
    [4, 2, 16, 246],
    [55, 30, 89, 232],
    [143, 107, 214, 201],
    [219, 192, 255, 253],
  ],
  acid: [
    [2, 44, 14, 0],
    [11, 87, 15, 99],
    [44, 137, 5, 168],
    [130, 250, 22, 167],
    [219, 255, 25, 249],
    [255, 255, 218, 255],
  ],
  water: [
    [1, 15, 46, 0],
    [6, 62, 133, 144],
    [4, 112, 172, 177],
    [0, 195, 203, 188],
    [99, 231, 255, 240],
    [225, 255, 255, 255],
  ],
};

// Low-resolution turbulence for broad luminous volumes, overlaid with
// high-resolution particles and specular highlights on the main canvas.
const buffers = new WeakMap<CanvasRenderingContext2D, ImageData>();
function fluid({ c, field, t, power }: Frame, mode: Fluid) {
  const n = field.canvas.width;
  const image = buffers.get(field) ?? field.createImageData(n, n);
  buffers.set(field, image);
  const pixels = image.data;
  const palette = palettes[mode];
  const fire = mode === 'fire',
    water = mode === 'water';
  const time = t * (fire ? 3.8 : water ? 0.52 : 0.96);
  for (let j = 0; j < n; j++) {
    const y = (j / n) * 2 - 1;
    for (let i = 0; i < n; i++) {
      const x = (i / n) * 2 - 1;
      const index = 4 * (j * n + i);
      const d = Math.max(Math.abs(x) - 0.467, y - 0.707, -y - 0.707);
      if (d < -0.09 || d > 0.47) {
        pixels[index + 3] = 0;
        continue;
      }
      const dx = x * (fire ? 12 : 5),
        dy = y * (fire ? 5 : 4) + time;
      const curl = noise(dx * 0.65, dy * 0.6) - 0.5;
      const u = dx + curl * 2.7,
        v = dy + noise(dx, dy * 0.5);
      const mist =
        noise(u, v) * 0.57 + noise(u * 2.1, v * 2.2) * 0.28 + noise(u * 4.4, v * 4.5) * 0.15;
      const distance = Math.abs(d) / (0.7 + power * 0.3);
      let density: number;
      if (fire) {
        // Narrow bright roots near the border. Tongues stretch up and cool at the tips.
        const root = 0.64 + 0.12 * y + 0.14 * Math.sin(8 * y + time + 3 * x);
        density = root + (mist - 0.5) * 1.96 - distance * (y > 0.707 ? 6.4 : 2.85);
      } else if (water) {
        const lens = Math.abs(noise(u, v) + noise(v * 1.15, u * 1.2) - 1);
        density =
          0.39 + 0.16 * y + 0.43 / (1 + lens * lens * 1000) + 0.36 * (mist - 0.5) - distance * 0.94;
      } else {
        const fold = Math.abs(mist - 0.5);
        density =
          mode === 'acid'
            ? 0.42 + 0.28 * y + (mist - 0.5) * 1.2 + 0.26 / (1 + fold * 30) - distance * 1.8
            : 0.46 + 0.57 / (1 + fold * 25) - distance * 1.32;
      }
      const k = clamp(density) * 4.999,
        low = Math.floor(k);
      const a = palette[low],
        b = palette[low + 1],
        frac = k - low;
      for (let ch = 0; ch < 4; ch++) pixels[index + ch] = a[ch] + frac * (b[ch] - a[ch]);
    }
  }
  field.putImageData(image, 0, 0);
  c.drawImage(field.canvas, -300, -300, 600, 600);
}

export function flames(frame: Frame) {
  fluid(frame, 'fire');
  sparks(frame, '#ff8332', 106, 178);
}

export function smoke(frame: Frame) {
  fluid(frame, 'ink');
  const { c, t } = frame;
  // Wisps trace a continuously bending ink plume.
  for (const sign of [-1, 1]) {
    c.save();
    c.scale(sign, 1);
    for (let i = 0; i < 18; i++) {
      c.beginPath();
      for (let j = 0; j < 90; j++) {
        const v = j / 90;
        const x =
          178 +
          44 * Math.sin(10 * v - t * 1.8 + sign) +
          i * Math.cos(11 * v - t * 2.2) +
          13 * Math.sin(18 * v);
        c.lineTo(x, 250 - v * 500);
      }
      line(
        c,
        gradient(
          c.createLinearGradient(0, 240, 0, -240),
          'transparent',
          '#8d63cb',
          '#180b2c',
          '#b593ff',
          'transparent'
        ),
        1.2,
        0.23
      );
    }
    c.restore();
  }
}

function bubbles(frame: Frame, acid: boolean) {
  const { c, t, power } = frame;
  fluid(frame, acid ? 'acid' : 'water');
  for (let i = 0; i < 42 * power; i++) {
    const z = seed(i + 31),
      s = side(i);
    const f = fract(seed(i) + t * (0.1 + 0.24 * z));
    const y = 252 - f * 508;
    const x = s * (146 + 110 * seed(i + 82) + 9 * Math.sin(7 * f + i));
    const r = 2 + z * z * (acid ? 13 : 21);
    c.save();
    c.translate(x, y);
    c.globalAlpha = Math.sin(f * Math.PI);
    c.beginPath();
    c.arc(0, 0, r, 0, tau);
    c.fillStyle = gradient(
      c.createRadialGradient(-r * 0.2, -r * 0.26, 0, 0, 0, r),
      acid ? '#ebff9add' : '#c6faff44',
      acid ? '#5ba11499' : '#003f7933',
      acid ? '#214504cc' : '#06225188',
      acid ? '#e3ff36ee' : '#73f4ffb0'
    );
    c.fill();
    line(c, acid ? '#cfff64' : '#b4fbff', 0.9);
    c.beginPath();
    c.arc(0, 0, r * 0.79, 3.7, 4.74);
    line(c, 'white', r * 0.135);
    c.beginPath();
    c.arc(0, 0, r * 0.86, 0.35, 1.41);
    line(c, acid ? '#eaff18' : hue(i * 39 + t * 63), r * 0.09);
    c.restore();
  }
}
export function ocean(f: Frame) {
  bubbles(f, false);
}
export function poison(f: Frame) {
  bubbles(f, true);
}

export function lightning({ c, t }: Frame) {
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 4; i++) {
    const s = side(i);
    const phase = t * 2.8 + 3 * i;
    c.save();
    c.scale(s, i < 2 ? 1 : -1);
    c.globalAlpha = 0.72 + 0.25 * Math.sin(phase);
    const path = (j: number) => {
      const x = 151 + 44 * Math.sin(j * 0.083 + phase * 0.45) + (noise(j * 0.48, phase) - 0.5) * 62;
      return [x, -230 + j * 9] as const;
    };
    c.beginPath();
    for (let j = 0; j < 51; j++) c.lineTo(...path(j));
    luminous(c, i < 2 ? '#4a82ff' : '#ad6cff', i < 2 ? 2.5 : 1.4);
    for (let k = 0; k < 6; k++) {
      const [x, y] = path(5 + k * 7);
      c.beginPath();
      c.moveTo(x, y);
      for (let j = 1; j < 14; j++)
        c.lineTo(x + j * 5 * side(k), y + j * 3 + 24 * (noise(j * 0.7 + k, phase) - 0.5));
      luminous(c, '#66acff', 0.82);
      glow(c, x, y, 24, '#92ceff', 0.55);
    }
    c.restore();
  }
}

export function quake(frame: Frame) {
  const { c, t, p } = frame;
  for (let i = 0; i < 20; i++) {
    const s = side(i),
      f = clamp(p * 5 - seed(i) * 0.8);
    const y = -206 + seed(i + 9) * 413;
    c.beginPath();
    c.moveTo(s * 134, y);
    for (let j = 1; j < 16 * f; j++) {
      const x = s * (135 + j * 9);
      const v = y + (seed(i * 60 + j) - 0.5) * 25 + Math.cos(i) * j * 4;
      c.lineTo(x, v);
      if (j % 5 === 0) {
        c.lineTo(x + s * 17, v + side(j) * 12);
        c.lineTo(x + s * 34, v + side(j) * 30);
        c.moveTo(x, v);
      }
    }
    line(c, '#2e120c', 10);
    luminous(c, '#ff5215', 1.7 + 0.48 * Math.cos(t * 6 + i));
  }
  // Basalt fragments lifting from the fracture.
  for (let i = 0; i < 48; i++) {
    const f = fract(t * 0.31 + seed(i)),
      r = 2 + seed(i + 17) * 11;
    c.save();
    c.translate(side(i) * (141 + 88 * f), seed(i + 5) * 490 - 245 - 39 * Math.sin(f * Math.PI));
    c.rotate(i + f * 3);
    c.globalAlpha = Math.sin(f * Math.PI);
    polygon(c, '#221c27', -r, -r * 0.5, 0, -r, r, 0, 0.6 * r, r, -r, 0.6 * r);
    polygon(c, '#955039', -r, -r * 0.5, 0, -r, r, 0, -r, 0);
    line(c, '#fc783d', 0.85);
    c.restore();
  }
  sparks(frame, '#ffb845', 48, -125);
}

export function frost(frame: Frame) {
  const { c, t, p } = frame;
  for (let i = 0; i < 23; i++) {
    c.save();
    const growth = clamp(p * 4 - seed(i + 102) * 0.7);
    const r = 12 + seed(i) * 55;
    c.translate(side(i) * (143 + 57 * seed(i + 5)), -240 + 480 * seed(i + 23));
    c.rotate(i + 0.08 * t);
    c.globalAlpha = 0.45 + 0.5 * seed(i + 91);
    glow(c, 0, 0, r * 1.6, '#6ec6ff', 0.43);
    for (let j = 0; j < 6; j++) {
      c.rotate(tau / 6);
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(0, -r * growth);
      for (let k = 1; k < 7; k++) {
        const y = (r * k) / 8;
        const d = Math.min(r * 0.18, Math.max(0, r * growth - y));
        if (d > 0) {
          c.moveTo(-d, -y - d);
          c.lineTo(0, -y);
          c.lineTo(d, -y - d);
        }
      }
      line(c, '#5dceff', 3, 0.25);
      line(c, '#edffff', 1);
    }
    c.restore();
  }
  sparks(frame, '#ceffff', 64, -83);
  star(c, 163, Math.sin(t) * 160, 17, '#94e8ff');
}
