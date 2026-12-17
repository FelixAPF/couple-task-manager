import type { CardEffectType } from '../../model/blind-box.model';
import type { RevealTier } from '../../utils/blindbox-tier.utils';
import { effectLibrary } from './effect-library';
import { Context, Frame, Painter, clamp, gradient, glow, line } from './drawing';
import { flames, frost, lightning, ocean, poison, quake, smoke } from './elements';
import { crystal, eclipse, matrix, neon, petals, singularity, vortex } from './scenes';
import { classic, divine, foil, gold, hologram, reflection, shimmer } from './light';

const painters: Record<CardEffectType, Painter> = {
  STANDARD: classic,
  FOIL: foil,
  HOLOGRAPHIC: hologram,
  RAINBOW_SHIMMER: shimmer,
  LIGHTNING: lightning,
  FLAMES: flames,
  FROST_ICE: frost,
  COSMIC_VOID: singularity,
  CHERRY_BLOSSOM: petals,
  GOLDEN_LUXURY: gold,
  SHADOW_SMOKE: smoke,
  BLOOD_MOON: eclipse,
  NEON_CYBERPUNK: neon,
  POISON_TOXIC: poison,
  DIVINE_AURA: divine,
  EARTH_QUAKE: quake,
  WIND_VORTEX: vortex,
  BUBBLE_OCEAN: ocean,
  AMETHYST_CRYSTAL: crystal,
  MATRIX_GLITCH: matrix,
};

export function createRenderer(
  canvas: HTMLCanvasElement,
  tier: RevealTier,
  effects: CardEffectType[],
  accent: string
) {
  if (tier < 3 || !effects.length) return;
  const c = canvas.getContext('2d');
  const texture = document.createElement('canvas');
  texture.width = texture.height = tier === 3 ? 144 : 192;
  const field = texture.getContext('2d');
  if (!c || !field) return;

  // Coordinates relative to a 280 x 425 card, independent of device pixel ratio.
  const scale = canvas.width / 600;
  c.setTransform(scale, 0, 0, scale, canvas.width / 2, canvas.height / 2);
  c.lineJoin = 'round';
  c.lineCap = 'round';
  const power = tier === 5 ? 1 : tier === 4 ? 0.82 : 0.56;
  const layers = effects.map((type, index) => ({
    type,
    paint: painters[type],
    color: type === 'STANDARD' ? accent : effectLibrary[type].color,
    offset: index * 0.13,
  }));
  const mask = document.createElement('canvas');
  mask.width = mask.height = 600;
  const m = mask.getContext('2d');
  if (!m) return;
  // Feather both the outer bounds and the inner edge. The name stays unobscured.
  m.fillStyle = gradient(
    m.createRadialGradient(300, 300, 210, 300, 300, 300),
    '#fff',
    '#ffffffbf',
    'transparent'
  );
  m.fillRect(0, 0, 600, 600);
  m.globalCompositeOperation = 'destination-in';
  const vertical = m.createLinearGradient(0, 0, 0, 600);
  for (const [position, alpha] of [
    [0, 0],
    [0.08, 0],
    [0.15, 1],
    [0.85, 1],
    [0.92, 0],
    [1, 0],
  ]) {
    vertical.addColorStop(position, 'rgba(255,255,255,' + alpha + ')');
  }
  m.fillStyle = vertical;
  m.fillRect(0, 0, 600, 600);
  m.globalCompositeOperation = 'destination-out';
  m.fillStyle = 'black';
  m.shadowColor = 'black';
  m.shadowBlur = 16;
  m.beginPath();
  m.roundRect(167, 95, 266, 410, 16);
  m.fill();

  return (progress: number, elapsed: number) => {
    c.clearRect(-300, -300, 600, 600);
    for (const layer of layers) {
      c.save();
      const frame: Frame = {
        c,
        field,
        p: progress,
        t: elapsed + layer.offset,
        color: layer.color,
        power,
      };
      // Offset combined materials so both are visible even with opaque textures.
      if (layer.offset) {
        c.globalCompositeOperation = 'lighter';
        c.translate(0, -12);
      }
      for (const side of [-1, 1]) glow(c, side * 142, 0, 202, layer.color, 0.36);
      // The first special tier gets a single glint on classic cards.
      if (tier > 3 || layer.type !== 'STANDARD') layer.paint(frame);
      c.restore();
    }
    c.save();
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(mask, -300, -300);
    c.restore();
    finishCard(
      c,
      layers.map((l) => l.color),
      progress,
      elapsed
    );
    if (
      effects.includes('STANDARD') ||
      effects.includes('FOIL') ||
      effects.includes('HOLOGRAPHIC')
    ) {
      c.save();
      c.beginPath();
      c.roundRect(-139, -211, 278, 422, 17);
      c.clip();
      reflection(
        { c, field, p: progress, t: elapsed, color: accent, power },
        effects.includes('HOLOGRAPHIC')
      );
      c.restore();
    }
    const fade = clamp(progress * 9) * clamp((1 - progress) * 3.6);
    canvas.style.opacity = String(fade * power);
  };
}

function finishCard(c: Context, colors: string[], p: number, t: number) {
  c.save();
  c.beginPath();
  c.roundRect(-140, -212, 280, 424, 17);
  const g = c.createConicGradient(t * 1.45, 0, 0);
  const [main, extra = main] = colors;
  gradient(g, main, '#fff', extra, 'transparent', main, extra, '#fff', main);
  c.shadowColor = main;
  c.shadowBlur = 14;
  line(c, g, 5, 0.53);
  line(c, g, 2.2, clamp(1.2 - p));
  c.restore();
}
