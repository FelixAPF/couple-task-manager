import {
  clamp,
  fract,
  Frame,
  glow,
  gradient,
  hue,
  line,
  luminous,
  polygon,
  seed,
  side,
  sparks,
  star,
  tau,
} from './drawing';

export function classic(f: Frame) {
  const { c, t, p, color, power } = f;
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 26; i++) {
    c.save();
    c.rotate((i * tau) / 26 + t * 0.11);
    polygon(
      c,
      gradient(c.createLinearGradient(110, 0, 294, 0), 'transparent', color, 'transparent'),
      110,
      0,
      290,
      -11,
      290,
      11
    );
    c.restore();
  }
  for (let i = 0; i < (power === 1 ? 2 : 1); i++) {
    const progress = clamp((p - 0.09 * i) * 2.1);
    c.beginPath();
    c.arc(0, 0, 123 + progress * 166, 0, tau);
    line(c, color, 2, (1 - progress) * 0.8);
  }
  for (let i = 0; i < 28 * power; i++) {
    const a = i * 2.4,
      r = 134 + seed(i) * 75 + 78 * p;
    star(
      c,
      Math.cos(a) * r,
      Math.sin(a) * r,
      6 + 9 * Math.pow(Math.sin(i + t * 3), 4),
      i % 2 ? color : '#ffda7a'
    );
  }
}

export function foil({ c, t }: Frame) {
  // Concentric, precision-cut bands with specular edges.
  for (let i = 0; i < 10; i++) {
    const r = 161 + i * 10;
    const g = c.createConicGradient(t * 0.85 + i * 0.13, 0, 0);
    gradient(
      g,
      '#20375b',
      '#b6d9ff',
      '#fff',
      '#455172',
      '#0c193a',
      '#9bd2ff',
      '#fff',
      '#38587a',
      '#20375b'
    );
    c.beginPath();
    c.ellipse(0, 0, r, r * 0.89, -0.52, 0, tau);
    line(c, g, i % 3 === 0 ? 7 : 1.25, 0.95);
    const a = t * 0.85 + i * 0.13 + 1.56;
    if (i % 3 === 0) star(c, r * Math.cos(a), r * 0.91 * Math.sin(a), 13, '#cfeeff');
  }
}

export function hologram({ c, t }: Frame) {
  c.globalCompositeOperation = 'lighter';
  // Each moving lamella diffracts into a different part of the spectrum.
  for (let i = 0; i < 52; i++) {
    const x = i * 13 - 330;
    const h = i * 11 + t * 94;
    const alpha = 0.1 + 0.42 * Math.pow(Math.max(0, Math.cos(i * 0.43 - t * 4)), 4);
    c.globalAlpha = alpha;
    const g = gradient(
      c.createLinearGradient(x - 72, -218, x + 33, 218),
      'transparent',
      hue(h),
      hue(h + 95),
      hue(h + 201),
      'transparent'
    );
    polygon(c, g, x - 105, -234, x - 96, -234, x + 106, 240, x + 89, 240);
  }
  c.globalAlpha = 1;
  for (let i = 0; i < 5; i++) {
    const angle = t * 0.37 + i * 0.08;
    c.beginPath();
    for (let j = 0; j < 4; j++) {
      const a = angle + (j * tau) / 4;
      c.lineTo(Math.cos(a) * (234 + 9 * i), Math.sin(a) * (266 + 6 * i));
    }
    c.closePath();
    line(c, hue(70 * i + t * 80), 1.5, 0.85);
  }
}

export function shimmer({ c, t, power }: Frame) {
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 325 * power; i++) {
    const f = fract(seed(i) + t * 0.16);
    const x = side(i) * (128 + 132 * seed(i + 14) + 18 * Math.cos(f * 6 + i)),
      y = 255 - 510 * f;
    const k = Math.pow(0.5 + 0.5 * Math.cos(5 * t + i + 3 * f), 5);
    const color = hue(x * 0.9 + y * 0.66 + t * 100);
    c.globalAlpha = clamp(4 * Math.sin(f * Math.PI)) * (0.3 + 0.7 * k);
    if (i % 5 === 0) star(c, x, y, 3 + 15 * k, color);
    else {
      const r = 1.2 + 4.5 * k;
      polygon(c, color, x - r, y, x, y - 1.5 * r, x + r, y, x, y + 1.5 * r);
    }
  }
}

export function gold(f: Frame) {
  const { c, t } = f;
  for (let i = 0; i < 42; i++) {
    const r = 151 + i * 2.4;
    c.beginPath();
    for (let j = 0; j <= 100; j++) {
      const a = (tau * j) / 100;
      const d = r + 14 * Math.sin(4 * a + t * 2 + i * 0.11) + 7 * Math.cos(7 * a - t * 3.2);
      c.lineTo(d * Math.cos(a), d * Math.sin(a) * 1.06);
    }
    const g = c.createConicGradient(t * 0.45 + i * 0.06, 0, 0);
    gradient(
      g,
      '#694012',
      '#ffdc76',
      '#ffffce',
      '#bd6c06',
      '#542504',
      '#f4a738',
      '#fff2bf',
      '#694012'
    );
    line(c, g, i % 5 === 0 ? 3.8 : 1.35, 0.9);
  }
  sparks(f, '#ffe192', 58);
}

export function divine(f: Frame) {
  const { c, t, p } = f;
  for (const s of [-1, 1]) {
    c.save();
    c.scale(s, 1);
    // Overlapping quills unfurl in sequence from the edge of the card.
    for (let i = 0; i < 13; i++) {
      const k = clamp(p * 4 - i * 0.045);
      const x = 133 + (134 - i * 4.6) * k;
      const y = -198 + 25 * i + 6 * Math.sin(t * 2 + i * 0.24);
      const base = -34 + i * 15;
      // A curved shaft with a bright leading vane and a cooler underside.
      c.beginPath();
      c.moveTo(116, base);
      c.bezierCurveTo(165, base - 5, x - 31, y + 66, x, y);
      c.bezierCurveTo(x - 1, y + 44, 191 - i * 2, base + 24, 110, base + 30);
      c.fillStyle = gradient(
        c.createLinearGradient(133, base, x, y),
        '#ae7224',
        '#f7bc66',
        '#fff6c4',
        '#fff'
      );
      c.fill();
      line(c, '#ffdd92', 0.9, 0.85);
      c.beginPath();
      c.moveTo(133, base + 17);
      c.bezierCurveTo(158, base + 14, x - 23, y + 65, x, y);
      c.quadraticCurveTo(x - 23, y + 83, 133, base + 27);
      c.fillStyle = '#ad6d3e73';
      c.fill();
      c.beginPath();
      c.moveTo(133, base + 17);
      c.bezierCurveTo(158, base + 14, x - 23, y + 65, x, y);
      line(c, '#ffffed', 1, 0.84);
    }
    c.restore();
  }
  c.beginPath();
  c.ellipse(0, -207, 166, 29, -0.1, 0, tau);
  luminous(c, '#ffce7e', 3);
  star(c, 149, -234, 24, '#ffd975');
  sparks(f, '#fff3bf', 64, 40);
}

// A moving reflection stays on the card stock. Only optical finishes
// get a full-width pass, leaving the picture and lettering visible.
export function reflection(f: Frame, spectrum: boolean) {
  const { c, p } = f;
  const x = -340 + 740 * clamp(p * 1.72);
  const g = c.createLinearGradient(x - 98, 0, x + 98, 72);
  const colors = spectrum
    ? ['transparent', '#00ffd735', '#8584ff65', '#fff7', '#ffc17765', '#ff75ef35', 'transparent']
    : ['transparent', '#fff1', '#fff5', '#fff1', 'transparent'];
  c.fillStyle = gradient(g, ...colors);
  c.fillRect(-140, -212, 280, 424);
}
