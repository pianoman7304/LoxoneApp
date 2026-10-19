/** Deterministic synthetic history for the mock (pure functions of time, so any window can be generated). */
const DAY = 86400;

function hash01(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

export function seedOf(uuid: string): number {
  let h = 0;
  for (const ch of uuid) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % 1000;
}

const frac = (t: number) => ((t % DAY) + DAY) % DAY / DAY;

export function temperatureAt(t: number, seed: number, base = 20.5): number {
  const season = 3 * Math.sin((2 * Math.PI * (t / DAY - 80)) / 365);
  const daily = 1.4 * Math.sin(2 * Math.PI * (frac(t) - 0.35));
  const noise = (hash01(Math.floor(t / 600) + seed) - 0.5) * 0.3;
  return base + (seed % 7) * 0.15 + season * 0.4 + daily + noise;
}

export function outdoorTemperatureAt(t: number, seed: number): number {
  const season = 10 * Math.sin((2 * Math.PI * (t / DAY - 110)) / 365);
  const daily = 5 * Math.sin(2 * Math.PI * (frac(t) - 0.4));
  return 11 + season + daily + (hash01(Math.floor(t / 1800) + seed) - 0.5);
}

export function humidityAt(t: number, seed: number): number {
  return 48 + 8 * Math.sin(2 * Math.PI * (frac(t) - 0.8)) + (hash01(Math.floor(t / 900) + seed) - 0.5) * 3;
}

export function co2At(t: number, seed: number): number {
  const day = frac(t);
  const occupied = day > 0.28 && day < 0.38 ? 1 : day > 0.75 && day < 0.98 ? 1.4 : 0.15;
  return 430 + 520 * occupied * (0.6 + 0.4 * hash01(Math.floor(t / 1800) + seed)) + 20 * Math.sin(t / 3000);
}

/** kW. Always > 0.2. */
export function powerAt(t: number, scale = 1): number {
  const h = frac(t) * 24;
  return scale * (0.6 + 0.4 * Math.sin((2 * Math.PI * (h - 6)) / 24) + 0.15 * (hash01(Math.floor(t / 300)) - 0.5));
}

/** kWh, closed-form integral of the smooth part of powerAt, so diff(total) matches actual. */
export function energyTotalAt(t: number, scale = 1, base = 18000): number {
  const hours = (t - 1.7e9) / 3600;
  const h = frac(t) * 24;
  return base + scale * (0.6 * hours + (0.4 * 24) / (2 * Math.PI) * (-Math.cos((2 * Math.PI * (h - 6)) / 24)));
}

export function solarAt(t: number): number {
  const h = frac(t) * 24;
  const x = Math.sin(Math.PI * (h - 6) / 13);
  return h > 6 && h < 19 ? Math.max(0, 4.5 * x * x * (0.8 + 0.2 * hash01(Math.floor(t / 3600)))) : 0;
}

export function solarTotalAt(t: number): number {
  // numeric integral is costly; approximate with a steady daily yield (≈ 14 kWh/day) plus intra-day curve
  const day = Math.floor(t / DAY);
  const h = frac(t) * 24;
  const intra = h <= 6 ? 0 : h >= 19 ? 1 : (1 - Math.cos(Math.PI * (h - 6) / 13)) / 2;
  return 9000 + (day - 19700) * 14 + 14 * intra;
}

export function historyEntries(now: number, kind: string): { ts: number; what: string; trigger: string; impacts?: string[]; triggerType: string }[] {
  const mk = (ago: number, what: string, trigger: string, triggerType: string, impacts: string[] = []) => ({ ts: now - ago, what, trigger, triggerType, impacts });
  if (kind === 'Jalousie') {
    return [
      mk(1800, 'Beschattung geschlossen', 'Sonnenstand / Automatik', 'automaticRule', ['Position 85%']),
      mk(5400, 'Lamellen gewendet', 'Automatik', 'logic'),
      mk(36000, 'Hochgefahren', 'Oliver (App)', 'user'),
      mk(86400 + 7200, 'Sicherheitsfahrt', 'Windalarm', 'control', ['Position 0%']),
    ];
  }
  return [
    mk(900, 'Licht aus', 'Eingang aus', 'control', ['Mood Nacht deaktiviert']),
    mk(7200, 'Mood Hell', 'Bewegungsmelder', 'device'),
    mk(20000, 'Licht aus', 'Oliver (App)', 'user'),
    mk(90000, 'Mood Gemütlich', 'Szene Abend', 'scene'),
  ];
}
