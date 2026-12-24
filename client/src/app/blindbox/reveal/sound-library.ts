// Short, deterministic stereo cues. Render on first use so previews and real
// openings share exactly the same samples, including offline on a phone.
type Voice =
  | 'bell'
  | 'glass'
  | 'pluck'
  | 'pad'
  | 'brass'
  | 'wind'
  | 'kick'
  | 'spark'
  | 'sweep'
  | 'drop';
interface Note {
  voice: Voice;
  start: number;
  hz: number;
  endHz: number;
  length: number;
  level: number;
  pan: number;
}
function note(
  voice: Voice,
  start: number,
  hz: number,
  length: number,
  level = 1,
  endHz = hz,
  pan = 0
): Note {
  return { voice, start, hz, endHz, length, level, pan };
}
function phrase(
  voice: Voice,
  root: number,
  steps: number[],
  spacing: number,
  length: number,
  level = 1,
  delay = 0
) {
  return steps.map((step, i) => {
    const hz = root * 2 ** (step / 12);
    return note(voice, delay + i * spacing, hz, length, level, hz, Math.sin(i * 2.3) * 0.58);
  });
}
const cue = (label: string, ...layers: (Note | Note[])[]) => ({ label, notes: layers.flat() });
export const soundBank = {
  // Verre et métal
  GLASS: cue(
    'Cristal de verre',
    phrase('glass', 740, [0, 7, 16], 0.082, 0.72),
    note('bell', 0.16, 1865, 0.55, 0.24)
  ),
  SILVER: cue(
    'Pièce d’argent',
    note('spark', 0, 3100, 0.07, 0.6),
    phrase('bell', 987, [0, 5], 0.061, 0.45)
  ),
  CHIMES: cue(
    'Carillon du vent',
    phrase('glass', 622, [7, 0, 14, 9, 19], 0.14, 0.81),
    note('wind', 0, 2600, 1.43, 0.29, 800)
  ),
  GONG: cue(
    'Gong de bronze',
    note('bell', 0, 146, 1.9),
    note('glass', 0.01, 220, 1.45, 0.47, 212),
    note('kick', 0, 110, 0.36, 0.42, 48)
  ),
  ICE: cue(
    'Givre étoilé',
    phrase('spark', 1150, [0, 12, 5, 14, 17, 22], 0.036, 0.09),
    phrase('glass', 880, [7, 19, 12], 0.1, 0.78, 0.7)
  ),
  PRISM: cue(
    'Prisme irisé',
    phrase('glass', 466, [0, 4, 7, 11, 16, 19], 0.048, 0.89),
    note('sweep', 0, 440, 0.4, 0.6, 1870)
  ),

  // Matière et mouvement
  EMBERS: cue(
    'Braises',
    note('wind', 0, 420, 1.04, 1.1, 95),
    phrase('spark', 610, [0, 9, -5, 4, -3, 12, 0], 0.105, 0.116, 0.74),
    note('kick', 0.1, 190, 0.44, 0.33, 64)
  ),
  THUNDER: cue(
    'Coup de tonnerre',
    note('spark', 0, 3400, 0.17, 1.4, 330),
    note('wind', 0, 1150, 1.58, 1.7, 97),
    note('kick', 0.08, 125, 1.07, 0.85, 39),
    note('kick', 0.33, 93, 0.71, 0.4, 51)
  ),
  TIDE: cue(
    'Vague bleue',
    note('wind', 0, 220, 1.12, 1.2, 3200, -0.5),
    note('wind', 0.35, 2200, 1.26, 0.74, 130, 0.55),
    note('drop', 0.83, 660, 0.28, 0.19, 905)
  ),
  DROPS: cue(
    'Gouttes de rosée',
    note('drop', 0, 390, 0.23, 1, 850, -0.45),
    note('drop', 0.14, 630, 0.19, 0.83, 1120, 0.5),
    note('drop', 0.38, 490, 0.29, 0.8, 1080)
  ),
  BLOOM: cue(
    'Pluie de pétales',
    phrase('pluck', 587, [12, 7, 4, 9, 0], 0.105, 0.58),
    note('wind', 0, 2800, 1, 0.34, 750),
    note('glass', 0.48, 1175, 0.68, 0.32)
  ),
  GALE: cue(
    'Souffle du vent',
    note('wind', 0, 350, 0.46, 1, 4400, -0.7),
    note('wind', 0.17, 3800, 0.75, 1, 530, 0.7),
    note('sweep', 0.05, 260, 0.58, 0.16, 830)
  ),

  // Instruments
  KALIMBA: cue(
    'Kalimba',
    phrase('pluck', 392, [0, 7, 12, 16], 0.121, 0.53),
    phrase('bell', 784, [0, 7, 12], 0.121, 0.22, 0.18)
  ),
  HARP: cue(
    'Harpe lunaire',
    phrase('pluck', 261.63, [0, 7, 12, 16, 19, 24, 28, 31], 0.066, 0.86),
    note('pad', 0.11, 392, 1.12, 0.36)
  ),
  BOX: cue(
    'Boîte à musique',
    phrase('glass', 698, [0, 4, 7, 4], 0.166, 0.51),
    phrase('pluck', 349, [0, 7], 0.33, 0.62, 0.54)
  ),
  PIANO: cue(
    'Piano feutré',
    phrase('pluck', 220, [0, 7, 12, 15], 0.025, 1.04),
    phrase('pad', 220, [0, 7, 15], 0.02, 0.81, 0.28)
  ),
  BAMBOO: cue(
    'Bambou',
    phrase('pluck', 330, [7, 0, 12], 0.14, 0.19),
    phrase('kick', 660, [7, 0, 12], 0.14, 0.07, 0.44)
  ),
  DRUM: cue(
    'Tambour de guerre',
    note('kick', 0, 160, 0.47, 1, 74),
    note('kick', 0.23, 182, 0.25, 0.65, 92),
    note('kick', 0.36, 220, 0.81, 1.1, 55),
    note('spark', 0.36, 750, 0.22, 0.58)
  ),

  // Synthèses
  PIXEL: cue(
    'Cœur pixel',
    phrase('brass', 523, [0, 7, 12, 19], 0.073, 0.092),
    note('glass', 0.3, 1568, 0.33, 0.5)
  ),
  LASER: cue(
    'Rayon néon',
    note('sweep', 0, 1830, 0.33, 1, 187),
    note('sweep', 0.11, 2100, 0.47, 0.4, 330, 0.63),
    note('spark', 0, 4800, 0.08, 0.35)
  ),
  ORBIT: cue(
    'Orbite',
    note('sweep', 0, 170, 0.75, 0.74, 1340, -0.55),
    note('sweep', 0.18, 1090, 0.8, 0.62, 220, 0.55),
    phrase('pad', 330, [0, 7], 0.04, 1.2, 0.42)
  ),
  BINARY: cue(
    'Signal binaire',
    phrase('drop', 784, [0, 12, 0, 7, 12, 19], 0.097, 0.082),
    phrase('spark', 1700, [0, 5, 0], 0.194, 0.09, 0.45)
  ),
  PULSE: cue(
    'Double pulsation',
    note('kick', 0, 162, 0.29, 1, 74),
    note('kick', 0.24, 184, 0.46, 0.8, 61),
    phrase('pad', 196, [0, 3, 7], 0.01, 0.92, 0.31)
  ),
  VOID: cue(
    'Abîme',
    note('wind', 0, 2100, 1.4, 0.8, 130),
    note('sweep', 0.03, 430, 1.4, 0.7, 51),
    note('bell', 0.12, 120, 1.49, 0.58, 80)
  ),

  // Cérémonies
  DAWN: cue(
    'Aube dorée',
    phrase('pad', 293.66, [0, 7, 12, 16], 0.093, 1.13),
    phrase('bell', 587, [7, 16], 0.17, 0.74, 0.39, 0.24)
  ),
  HERALD: cue(
    'Appel royal',
    phrase('brass', 293.66, [0, 7, 12], 0.155, 0.54),
    phrase('brass', 146.83, [0, 7, 12], 0.155, 0.57, 0.73),
    note('kick', 0.3, 160, 0.5, 0.7, 52)
  ),
  SHADOW: cue(
    'Porte des ombres',
    phrase('pad', 155, [0, 7, 13], 0.075, 1.7),
    note('bell', 0, 311, 1.42, 0.56, 275),
    note('wind', 0, 790, 1.3, 0.49, 120)
  ),
  ANGELS: cue(
    'Chœur céleste',
    phrase('pad', 330, [0, 4, 7, 12, 19], 0.046, 1.65),
    phrase('glass', 660, [0, 7, 16], 0.15, 1.07, 0.48, 0.16)
  ),
  NOVA: cue(
    'Supernova',
    note('sweep', 0, 140, 0.28, 0.56, 1890),
    note('kick', 0.24, 167, 1.05, 1.5, 55),
    note('wind', 0.23, 4600, 1.2, 1.2, 244),
    phrase('glass', 523, [0, 7, 12, 19], 0.055, 1.32, 0.76, 0.24)
  ),
  CROWN: cue(
    'Couronnement',
    note('kick', 0, 141, 0.65, 1.35, 44),
    phrase('brass', 261.63, [0, 4, 7, 12, 16, 19, 24], 0.065, 0.91, 0.72),
    phrase('pad', 130.81, [0, 7, 12, 16], 0.065, 1.53),
    phrase('glass', 1046, [0, 7, 12], 0.116, 0.9, 0.52, 0.39)
  ),
};
export type SoundId = keyof typeof soundBank;
// All timestamps refer to the start of the clip and are expressed in milliseconds.
export const rankClips = {
  RANK_1: {
    label: 'Commun · Claquement feutré', file: 'common',
    anticipation_start: null, silence_start: null, impact: 0, total_duration: 460,
  },
  RANK_2: {
    label: 'Non commun · Tintement cristallin', file: 'uncommon',
    anticipation_start: null, silence_start: null, impact: 0, total_duration: 660,
  },
  RANK_3: {
    label: 'Rare · Éclat de cristal', file: 'rare',
    anticipation_start: 0, silence_start: null, impact: 180, total_duration: 1050,
  },
  RANK_4: {
    label: 'Très rare · Cascade prismatique', file: 'very-rare',
    anticipation_start: 0, silence_start: null, impact: 300, total_duration: 1360,
  },
  RANK_5: {
    label: 'Héroïque · Fanfare du champion', file: 'heroic',
    anticipation_start: 0, silence_start: null, impact: 380, total_duration: 1650,
  },
  RANK_6: {
    label: 'Légendaire · Triomphe doré', file: 'legendary',
    anticipation_start: 0, silence_start: 520, impact: 580, total_duration: 2150,
  },
  RANK_7: {
    label: 'Divin · Chœur de lumière', file: 'divine',
    anticipation_start: 0, silence_start: 700, impact: 780, total_duration: 2500,
  },
  RANK_8: {
    label: 'Ancestral · Réveil primordial', file: 'ancestral',
    anticipation_start: 0, silence_start: 850, impact: 950, total_duration: 2880,
  },
  RANK_9: {
    label: 'Omniscient · Singularité astrale', file: 'omniscient',
    anticipation_start: 0, silence_start: 1050, impact: 1150, total_duration: 3310,
  },
} as const;
export type RankSoundId = keyof typeof rankClips;
export type RevealSoundId = SoundId | RankSoundId;
const automaticSounds = Object.keys(rankClips) as RankSoundId[];
export const soundChoices = Object.entries({ ...rankClips, ...soundBank })
  .map(([value, s]) => ({ value, label: s.label }));

export function isRankSound(id: string): id is RankSoundId {
  return Object.hasOwn(rankClips, id);
}

// The five visual tiers can group multiple ranks, even when the drop weights are identical.
export function soundForRank(
  id: string | null | undefined, tier: number, displayOrder?: number
): RevealSoundId | null {
  if (id === 'SILENT') return null;
  if (id && isRankSound(id)) return id;
  if (id && Object.hasOwn(soundBank, id)) return id as SoundId;
  if (displayOrder && Number.isInteger(displayOrder) && displayOrder > 0) {
    return automaticSounds[Math.min(displayOrder, automaticSounds.length) - 1];
  }
  // Older packs without rank metadata retain their original behaviour.
  return tier >= 5 ? 'CROWN' : tier === 4 ? 'HERALD' : null;
}

export const sampleRate = 32000;
const tau = Math.PI * 2;
export function renderCue(id: SoundId) {
  const { notes } = soundBank[id];
  const samples = Math.ceil((Math.max(...notes.map((n) => n.start + n.length)) + 0.36) * sampleRate);
  const left = new Float32Array(samples),
    right = new Float32Array(samples);
  let random = 9823;
  for (const n of notes) {
    const count = Math.round(n.length * sampleRate);
    const offset = Math.round(n.start * sampleRate);
    const attack =
      n.voice === 'pad' ? 0.16 : n.voice === 'wind' ? 0.29 : n.voice === 'sweep' ? 0.09 : 0.012;
    let phase = 0,
      filtered = 0;
    for (let i = 0; i < count; i++) {
      const u = i / count,
        t = i / sampleRate;
      const hz =
        n.hz * (n.endHz / n.hz) ** (n.voice === 'kick' || n.voice === 'drop' ? 1 - (1 - u) ** 6 : u);
      phase += (tau * hz) / sampleRate;
      const sine = Math.sin(phase);
      let wave = sine;
      switch (n.voice) {
        case 'glass':
          wave += 0.39 * Math.sin(phase * 2.01) * Math.exp(-10 * t) + 0.18 * Math.sin(phase * 4.19);
          break;
        case 'bell':
          wave += 0.53 * Math.sin(phase * 2.72) + 0.32 * Math.sin(phase * 4.08) * Math.exp(-7 * t);
          break;
        case 'pluck':
          wave +=
            0.44 * Math.sin(phase * 2) * Math.exp(-7 * t) +
            0.29 * Math.sin(phase * 3) * Math.exp(-18 * t);
          break;
        case 'pad':
          wave = (sine + Math.sin(phase * 1.006) + Math.sin(phase * 0.993)) * 0.5;
          break;
        case 'brass':
          wave = Math.tanh(1.4 * sine + 0.55 * Math.sin(2 * phase) + 0.3 * Math.sin(3 * phase));
          break;
        case 'wind':
        case 'spark': {
          random = (Math.imul(1664525, random) + 1013904223) >>> 0;
          const white = random / 2147483648 - 1;
          filtered += (white - filtered) * (1 - Math.exp((-tau * hz) / sampleRate));
          wave = filtered * 2.6;
          break;
        }
        case 'sweep':
          wave = Math.sin(phase + 1.1 * Math.sin(phase * 2.02) * (1 - u));
          break;
      }
      const env = Math.min(1, u / attack, t / 0.003) * (1 - u) ** (attack > 0.05 ? 1.35 : 3.6);
      const value = n.level * env * wave;
      left[offset + i] += value * Math.sqrt((1 - n.pan) * 0.5);
      right[offset + i] += value * Math.sqrt((1 + n.pan) * 0.5);
    }
  }
  // Small stereo room, then normalize the pair together to preserve panning.
  let peak = 0.01;
  for (let i = 0; i < samples; i++) {
    if (i >= 2464) left[i] += 0.21 * right[i - 2464];
    if (i >= 3232) right[i] += 0.19 * left[i - 3232];
    peak = Math.max(peak, Math.abs(left[i]), Math.abs(right[i]));
  }
  for (let i = 0; i < samples; i++) {
    const gain = (0.52 / peak) * Math.min(1, (samples - i) / 640);
    left[i] *= gain;
    right[i] *= gain;
  }
  return { left, right };
}
