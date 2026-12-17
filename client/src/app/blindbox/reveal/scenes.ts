import {
  clamp,
  fract,
  Frame,
  glow,
  gradient,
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

export function eclipse(frame: Frame) {
  const { c, t, p } = frame;
  const x = 108,
    y = -130;
  c.save();
  c.translate(x, y);
  glow(c, 0, 0, 189, '#ff251a', 0.9);
  c.beginPath();
  c.arc(0, 0, 114, 0, tau);
  c.fillStyle = gradient(
    c.createRadialGradient(0, 0, 80, 0, 0, 114),
    '#390311',
    '#b91321',
    '#ff3c17',
    '#ffb299'
  );
  c.fill();
  luminous(c, '#fa3926', 2);
  c.save();
  c.clip();
  // The shadow moves across the disc, leaving a thin crescent.
  c.beginPath();
  c.arc(-80 + 95 * p, 7, 106, 0, tau);
  c.fillStyle = gradient(
    c.createRadialGradient(0, 0, 55, 0, 0, 119),
    '#0c0612',
    '#200916',
    '#520e1a'
  );
  c.fill();
  c.restore();
  c.restore();
  for (let i = 0; i < 33; i++) {
    const height = 65 + seed(i) * 174;
    c.beginPath();
    for (let j = 0; j < 85; j++) {
      const x = j * 7 - 294;
      c.lineTo(x, height + 28 * noise(j * 0.08 + t * 0.43, i * 0.26) + 9 * Math.cos(j * 0.21 + t));
    }
    line(
      c,
      gradient(
        c.createLinearGradient(-275, 0, 278, 0),
        'transparent',
        '#ee2d36',
        '#551330',
        '#ff261b',
        'transparent'
      ),
      2 + seed(i) * 9,
      0.13
    );
  }
  sparks(frame, '#ff5c39', 64, 54);
}

export function singularity({ c, t }: Frame) {
  for (let i = 0; i < 260; i++) {
    const a = seed(i) * tau + t * 0.15,
      r = 130 + seed(i + 162) * 180;
    const x = Math.cos(a) * r,
      y = Math.sin(a) * r;
    if (i % 15 === 0) star(c, x, y, 6, '#aa83ff');
    else {
      c.fillStyle = '#ccd8ffb3';
      c.fillRect(x, y, 1.3, 1.3);
    }
  }
  c.translate(-50, 0);
  c.rotate(-0.48);
  glow(c, 0, 0, 296, '#6e28fc', 0.76);
  c.beginPath();
  c.arc(0, 0, 151, 0, tau);
  c.fillStyle = '#070311';
  c.fill();
  luminous(c, '#bc67ff', 3.4);
  // Faster inner orbits and a tipped accretion disk.
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 190; i++) {
    const z = seed(i),
      r = 161 + z * z * 173;
    const a = seed(521 + i) * tau + t * 2.7 * Math.pow(161 / r, 1.5);
    c.beginPath();
    c.ellipse(
      0,
      0,
      r,
      r * (i % 6 === 0 ? 0.94 : 0.19) + seed(i + 41) * 12,
      0,
      a,
      a + 1.8 * seed(i + 17)
    );
    line(
      c,
      z < 0.25 ? '#ffa268' : z < 0.62 ? '#a73aed' : '#415afa',
      0.65 + seed(i + 6) * 2.7,
      0.18 + 0.46 * seed(i + 33)
    );
  }
  glow(c, 171, 13, 59, '#ff987a', 0.84);
}

export function petals({ c, t, power }: Frame) {
  // A petal folds about its long axis as it tumbles.
  for (let i = 0; i < 68 * power; i++) {
    const f = fract(seed(i + 3) + t * (0.18 + 0.17 * seed(i + 21)));
    const scale = 0.35 + seed(i) * 1.25;
    const a = i * 2 + t * (1.3 + seed(i) * 2.4);
    c.save();
    c.translate(side(i) * (130 + seed(i + 51) * 126) + 31 * Math.sin(i + f * 7), -275 + 550 * f);
    c.rotate(a * 0.8 + Math.sin(7 * f));
    c.scale(scale * (0.22 + 0.78 * Math.abs(Math.sin(a))), scale);
    c.globalAlpha = clamp(Math.sin(f * Math.PI) * 2);
    c.beginPath();
    c.moveTo(0, 12);
    c.bezierCurveTo(-11, 5, -10, -9, -4, -12);
    c.lineTo(0, -8);
    c.lineTo(3, -12);
    c.bezierCurveTo(11, -6, 9, 4, 0, 12);
    c.fillStyle = gradient(
      c.createLinearGradient(-7, -8, 7, 9),
      '#fff5f8',
      '#ffb4d0',
      '#ec588f',
      '#ffb0cb'
    );
    c.fill();
    c.beginPath();
    c.moveTo(0, 11);
    c.quadraticCurveTo(-3, 2, 0, -6);
    line(c, '#ffe2ea', 0.85, 0.84);
    c.restore();
  }
}

export function crystal(frame: Frame) {
  const { c, t, p } = frame;
  for (let i = 0; i < 34; i++) {
    const height = 42 + seed(i) * 126,
      width = 11 + seed(i + 17) * 25;
    const growth = clamp(p * 4.5 - seed(i + 20) * 0.86);
    const s = side(i);
    c.save();
    c.translate(s * (129 + seed(i + 147) * 72), 210 - 365 * seed(i + 83));
    c.rotate(s * (0.1 + 0.8 * seed(i + 41)));
    c.scale(1, growth);
    const h = height,
      w = width,
      tip = w * 0.31;
    const shimmer = Math.pow(Math.max(0, Math.cos(t * 3 + i)), 6);
    polygon(
      c,
      gradient(c.createLinearGradient(-w, 0, w, 0), '#441675', '#e9b4ff', '#892bda', '#3f1a78'),
      0,
      0,
      -w,
      -h * 0.68,
      tip,
      -h,
      w,
      -h * 0.62,
      w * 0.44,
      0
    );
    polygon(c, '#381067ad', 0, 0, -w, -h * 0.68, 0, -h * 0.59);
    polygon(c, '#f5dbffb5', -w, -h * 0.68, tip, -h, 0, -h * 0.59);
    polygon(c, '#b779ffbf', 0, -h * 0.59, tip, -h, w, -h * 0.62);
    c.beginPath();
    c.moveTo(-w, -h * 0.68);
    c.lineTo(tip, -h);
    c.lineTo(w, -h * 0.62);
    c.lineTo(0, -h * 0.59);
    c.lineTo(0, 0);
    line(c, '#f6e6ff', 0.9, 0.72 + shimmer);
    if (shimmer > 0.08) star(c, tip, -h, shimmer * 20, '#b98aff');
    c.restore();
  }
  sparks(frame, '#f0caff', 48);
}

export function vortex({ c, t }: Frame) {
  for (let i = 0; i < 44; i++) {
    const r = 151 + seed(i) * 119,
      a = i * 1.72 + t * (2 + seed(i + 41) * 2);
    const y = 174 - 348 * fract(seed(i + 12) + t * 0.22);
    c.save();
    c.translate(0, y);
    c.rotate(-0.26 + 0.21 * Math.sin(i));
    const streak = gradient(
      c.createLinearGradient(-r, 0, r, 0),
      '#baffeb',
      '#26d6ba',
      'transparent',
      '#70eeac',
      '#e4fff8'
    );
    c.beginPath();
    c.ellipse(0, 0, r, r * 0.3, 0, a, a + 2.6);
    line(c, streak, 0.65 + seed(i + 7) * 6, 0.65);
    c.beginPath();
    c.ellipse(0, 0, r + 4, r * 0.3 + 4, 0, a + 0.12, a + 2.6);
    line(c, '#d9ffff', 0.8, 0.75);
    if (i % 4 === 0) {
      c.translate(r * Math.cos(a), r * 0.3 * Math.sin(a));
      c.rotate(a * 2);
      c.fillStyle = '#83dc87';
      c.beginPath();
      c.moveTo(-11, 0);
      c.quadraticCurveTo(1, -9, 11, 0);
      c.quadraticCurveTo(1, 6, -11, 0);
      c.fill();
    }
    c.restore();
  }
}

export function neon({ c, t }: Frame) {
  const horizon = 42;
  const g = gradient(
    c.createLinearGradient(0, -196, 0, horizon),
    '#04042100',
    '#772084',
    '#fa4981'
  );
  c.fillStyle = g;
  c.fillRect(-300, -196, 600, 238);
  for (let i = 0; i < 66; i++) {
    const h = 14 + seed(i) * 115,
      x = i * 9 - 296;
    c.fillStyle = '#180f32';
    c.fillRect(x, horizon - h, 12, h);
    c.fillStyle = i % 2 ? '#cd59ea' : '#70e3ff';
    for (let j = 0; j < h - 6; j += 8)
      if (seed(i + j) > 0.4) c.fillRect(x + 2, horizon - h + j, 3, 3);
  }
  c.beginPath();
  c.moveTo(-300, horizon);
  c.lineTo(300, horizon);
  luminous(c, '#f644a9', 2);
  for (let i = -24; i <= 24; i++) {
    c.beginPath();
    c.moveTo(0, horizon);
    c.lineTo(i * 82, 300);
    line(c, '#ff39df', 1.7);
  }
  for (let i = 0; i < 16; i++) {
    const y = horizon + Math.pow(fract((i + t * 2.7) / 16), 3) * 253;
    c.beginPath();
    c.moveTo(-300, y);
    c.lineTo(300, y);
    line(c, '#40ebff', 1.3, 0.8);
  }
  for (const s of [-1, 1]) {
    c.save();
    c.scale(s, 1);
    for (let j = 0; j < 3; j++) {
      c.beginPath();
      c.moveTo(147 + j * 15, -180);
      c.lineTo(147 + j * 15, -83);
      c.lineTo(195 + j * 15, -39);
      c.lineTo(195 + j * 15, 4);
      luminous(c, j % 2 ? '#ff29cc' : '#00e6ff', 1.4);
    }
    c.restore();
  }
}

export function matrix({ c, t }: Frame) {
  const glyphs = '01アイウカクサテナホラルタメトヌコツミ';
  for (let i = 0; i < 46; i++) {
    const x = i * 13 - 292,
      y = fract(seed(i) + t * (0.17 + 0.45 * seed(i + 40))) * 750 - 246;
    c.font = (i % 3 === 0 ? 'bold 13px' : '11px') + ' monospace';
    for (let j = 0; j < 19; j++) {
      const v = Math.floor(y / 14) * 14 - j * 14;
      if (v < -288 || v > 288 || (Math.abs(x) < 125 && Math.abs(v) < 200)) continue;
      c.globalAlpha = (1 - j / 19) * (0.63 + 0.37 * seed(i));
      c.fillStyle = j === 0 ? '#ffffff' : j < 4 ? '#91ffb7' : '#16ea7b';
      c.fillText(glyphs[Math.floor(seed(i * 57 + v + Math.floor(t * 3)) * glyphs.length)], x, v);
      if (j === 0) glow(c, x + 5, v - 6, 17, '#3dff89', 0.95);
    }
  }
  c.globalAlpha = 1;
  for (let k = 0; k < 9; k++) {
    const y = fract(t * 0.55 + seed(k)) * 452 - 226;
    c.fillStyle = k % 2 ? '#36ffff82' : '#11ff7575';
    c.fillRect(side(k) * 128, y, side(k) * (12 + 74 * seed(k + 4)), 1 + seed(k) * 4);
  }
}
