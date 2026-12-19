import type { RoutineSchedule } from './routine';

export type ScheduleCheck = { ok: true } | { ok: false; reason: string };

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MINUTE_MS = 60_000;
const HOUR_MS = 3600_000;
/** Cron search horizon: a year of minutes is always enough for a valid expression. */
const CRON_HORIZON_DAYS = 366;

interface CronFields {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domStar: boolean;
  dowStar: boolean;
}

function parseField(raw: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  for (const part of raw.split(',')) {
    const [range, stepRaw] = part.split('/');
    if (range === undefined || range === '') return null;
    let step = 1;
    if (stepRaw !== undefined) {
      step = Number(stepRaw);
      if (!Number.isInteger(step) || step < 1) return null;
    }
    let lo: number;
    let hi: number;
    if (range === '*') {
      lo = min;
      hi = max;
    } else if (range.includes('-')) {
      const [a, b] = range.split('-').map(Number);
      if (a === undefined || b === undefined || !Number.isInteger(a) || !Number.isInteger(b)) return null;
      lo = a;
      hi = b;
    } else {
      const n = Number(range);
      if (!Number.isInteger(n)) return null;
      lo = n;
      hi = stepRaw !== undefined ? max : n;
    }
    if (lo < min || hi > max || lo > hi) return null;
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out.size > 0 ? out : null;
}

function parseCron(expr: string): CronFields | null {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const [m, h, dom, mon, dow] = parts as [string, string, string, string, string];
  const minute = parseField(m, 0, 59);
  const hour = parseField(h, 0, 23);
  const domSet = parseField(dom, 1, 31);
  const month = parseField(mon, 1, 12);
  const dowRaw = parseField(dow, 0, 7);
  if (!minute || !hour || !domSet || !month || !dowRaw) return null;
  // 7 is also Sunday.
  const dowSet = new Set([...dowRaw].map((d) => (d === 7 ? 0 : d)));
  return {
    minute,
    hour,
    dom: domSet,
    month,
    dow: dowSet,
    domStar: dom.startsWith('*'),
    dowStar: dow.startsWith('*'),
  };
}

function cronMatches(f: CronFields, d: Date): boolean {
  if (!f.minute.has(d.getMinutes()) || !f.hour.has(d.getHours()) || !f.month.has(d.getMonth() + 1)) {
    return false;
  }
  const domOk = f.dom.has(d.getDate());
  const dowOk = f.dow.has(d.getDay());
  // Standard cron: when both day fields are restricted, either one matches.
  if (!f.domStar && !f.dowStar) return domOk || dowOk;
  return domOk && dowOk;
}

function nextCron(expr: string, after: number): number | null {
  const f = parseCron(expr);
  if (!f) return null;
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setTime(d.getTime() + MINUTE_MS); // strictly after
  const limit = after + CRON_HORIZON_DAYS * 24 * HOUR_MS;
  while (d.getTime() <= limit) {
    // Skip whole days/hours that cannot match, keeping the walk cheap.
    if (!f.month.has(d.getMonth() + 1)) {
      d.setMonth(d.getMonth() + 1, 1);
      d.setHours(0, 0, 0, 0);
      continue;
    }
    if (!f.hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (cronMatches(f, d)) return d.getTime();
    d.setTime(d.getTime() + MINUTE_MS);
  }
  return null;
}

function atLocalTime(base: Date, time: string): number {
  // `time` was validated as HH:mm; the parts are read by position.
  const [h, mi] = time.split(':').map(Number);
  const d = new Date(base);
  d.setHours(h ?? 0, mi ?? 0, 0, 0);
  return d.getTime();
}

export function validateSchedule(s: RoutineSchedule): ScheduleCheck {
  switch (s.kind) {
    case 'once':
      return Number.isFinite(s.at) ? { ok: true } : { ok: false, reason: 'invalid date' };
    case 'daily':
      return TIME_RE.test(s.time) ? { ok: true } : { ok: false, reason: 'time must be HH:mm' };
    case 'weekly':
      if (!TIME_RE.test(s.time)) return { ok: false, reason: 'time must be HH:mm' };
      if (s.days.length === 0) return { ok: false, reason: 'pick at least one weekday' };
      if (s.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
        return { ok: false, reason: 'weekdays must be 0-6' };
      }
      return { ok: true };
    case 'interval':
      return Number.isInteger(s.everyHours) && s.everyHours >= 1
        ? { ok: true }
        : { ok: false, reason: 'interval must be a whole number of hours (>= 1)' };
    case 'cron':
      return parseCron(s.expr) ? { ok: true } : { ok: false, reason: 'invalid cron expression (5 fields)' };
    default:
      return { ok: false, reason: 'unknown schedule kind' };
  }
}

/** First run strictly after `after` (local time), or null when there is none. */
export function nextRunAfter(s: RoutineSchedule, after: number): number | null {
  switch (s.kind) {
    case 'once':
      return s.at > after ? s.at : null;
    case 'interval':
      return after + s.everyHours * HOUR_MS;
    case 'cron':
      return nextCron(s.expr, after);
    case 'daily': {
      const today = atLocalTime(new Date(after), s.time);
      if (today > after) return today;
      const tomorrow = new Date(after);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return atLocalTime(tomorrow, s.time);
    }
    case 'weekly': {
      for (let i = 0; i <= 7; i++) {
        const day = new Date(after);
        day.setDate(day.getDate() + i);
        if (!s.days.includes(day.getDay())) continue;
        const t = atLocalTime(day, s.time);
        if (t > after) return t;
      }
      return null;
    }
    default:
      return null;
  }
}
