// 2026 grid (fan-made colour approximations, no logos).
export interface EngineVoice {
  supplier: string;
  resonance: number; // exhaust resonance Hz
  rasp: number; // 0..1 harshness / distortion
  decay: number; // firing pulse decay (higher = sharper)
  imbalance: number; // cylinder to cylinder variation
  turbo: number; // turbo whine pitch multiplier
  mguk: number; // electric whine level
}

export interface Team {
  id: string;
  name: string;
  short: string;
  primary: string;
  secondary: string;
  accent: string;
  grip: string; // wheel grip colour
  screenAccent: string;
  ui: string; // UI accent colour (readable on dark backgrounds)
  wheelShape: 'open' | 'closed' | 'butterfly';
  engine: EngineVoice;
  drivers: [string, string];
}

const MERC: EngineVoice = { supplier: 'Mercedes', resonance: 820, rasp: 0.35, decay: 9, imbalance: 0.06, turbo: 1.0, mguk: 0.55 };
const FERR: EngineVoice = { supplier: 'Ferrari', resonance: 1050, rasp: 0.6, decay: 11, imbalance: 0.09, turbo: 1.1, mguk: 0.45 };
const HOND: EngineVoice = { supplier: 'Honda', resonance: 930, rasp: 0.45, decay: 10, imbalance: 0.05, turbo: 1.25, mguk: 0.6 };
const RBF: EngineVoice = { supplier: 'Red Bull Ford', resonance: 980, rasp: 0.55, decay: 10.5, imbalance: 0.08, turbo: 0.95, mguk: 0.5 };
const AUDI: EngineVoice = { supplier: 'Audi', resonance: 870, rasp: 0.5, decay: 9.5, imbalance: 0.1, turbo: 1.15, mguk: 0.65 };

export const TEAMS: Team[] = [
  { id: 'mclaren', ui: '#ff8000', name: 'McLaren', short: 'MCL', primary: '#ff8000', secondary: '#1b1b1b', accent: '#47c7fc', grip: '#2a2a2a', screenAccent: '#ff8000', wheelShape: 'open', engine: MERC, drivers: ['NOR', 'PIA'] },
  { id: 'ferrari', ui: '#e10600', name: 'Ferrari', short: 'FER', primary: '#dc0000', secondary: '#f5f5f5', accent: '#ffeb00', grip: '#1c1c1c', screenAccent: '#ff2a2a', wheelShape: 'closed', engine: FERR, drivers: ['LEC', 'HAM'] },
  { id: 'redbull', ui: '#db0a40', name: 'Red Bull Racing', short: 'RBR', primary: '#1e2b5a', secondary: '#db0a40', accent: '#ffcc00', grip: '#232323', screenAccent: '#ffcc00', wheelShape: 'butterfly', engine: RBF, drivers: ['VER', 'HAD'] },
  { id: 'mercedes', ui: '#00a19c', name: 'Mercedes', short: 'MER', primary: '#c0c4c8', secondary: '#101010', accent: '#00d2be', grip: '#1a1a1a', screenAccent: '#00d2be', wheelShape: 'open', engine: MERC, drivers: ['RUS', 'ANT'] },
  { id: 'aston', ui: '#229971', name: 'Aston Martin', short: 'AMR', primary: '#00594f', secondary: '#0c1a17', accent: '#cedc00', grip: '#202020', screenAccent: '#cedc00', wheelShape: 'closed', engine: HOND, drivers: ['ALO', 'STR'] },
  { id: 'alpine', ui: '#1f8bff', name: 'Alpine', short: 'ALP', primary: '#0a63c9', secondary: '#ff87bc', accent: '#ff87bc', grip: '#1f1f1f', screenAccent: '#3aa0ff', wheelShape: 'open', engine: MERC, drivers: ['GAS', 'COL'] },
  { id: 'williams', ui: '#0095d0', name: 'Williams', short: 'WIL', primary: '#0f2f6b', secondary: '#00a0de', accent: '#00a0de', grip: '#262626', screenAccent: '#3ac4ff', wheelShape: 'closed', engine: MERC, drivers: ['ALB', 'SAI'] },
  { id: 'racingbulls', ui: '#4d7cff', name: 'Racing Bulls', short: 'RB', primary: '#f2f4f8', secondary: '#1634cc', accent: '#ff1a3c', grip: '#222222', screenAccent: '#6692ff', wheelShape: 'butterfly', engine: RBF, drivers: ['LAW', 'LIN'] },
  { id: 'haas', ui: '#e10600', name: 'Haas', short: 'HAA', primary: '#e8e8e8', secondary: '#1a1a1a', accent: '#e10600', grip: '#1d1d1d', screenAccent: '#ff3b3b', wheelShape: 'closed', engine: FERR, drivers: ['OCO', 'BEA'] },
  { id: 'audi', ui: '#f50537', name: 'Audi', short: 'AUD', primary: '#8c8f93', secondary: '#0e0e0e', accent: '#f50537', grip: '#181818', screenAccent: '#f50537', wheelShape: 'open', engine: AUDI, drivers: ['HUL', 'BOR'] },
  { id: 'cadillac', ui: '#b8932a', name: 'Cadillac', short: 'CAD', primary: '#111111', secondary: '#e6e6e6', accent: '#c9a227', grip: '#1b1b1b', screenAccent: '#e6e6e6', wheelShape: 'butterfly', engine: FERR, drivers: ['PER', 'BOT'] },
];

export function teamById(id: string): Team {
  return TEAMS.find((t) => t.id === id) ?? TEAMS[0];
}
