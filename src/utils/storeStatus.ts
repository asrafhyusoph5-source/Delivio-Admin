import type { Merchant, MerchantWeeklyHours } from '../types';

export interface StoreStatusResult {
  open: boolean;
  reason: string;
  nextChange: Date | null;
}

export interface ScheduleWindow {
  openAt: Date;
  closeAt: Date;
}

const MANILA_TZ = 'Asia/Manila';
const DAYS_ORDER = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday'
] as const;

export function parseStoreDate(val: any): Date | null {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  if (typeof val.toDate === 'function') {
    try {
      const d = val.toDate();
      return isNaN(d.getTime()) ? null : d;
    } catch {
      return null;
    }
  }
  if (typeof val.toMillis === 'function') {
    const d = new Date(val.toMillis());
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === 'number') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (typeof val === 'string') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (val && typeof val.seconds === 'number') {
    const d = new Date(
      val.seconds * 1000 + (val.nanoseconds ? val.nanoseconds / 1000000 : 0)
    );
    return isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function formatManilaDateTime(date: Date | null | undefined, tz: string = MANILA_TZ): string {
  if (!date || isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz || MANILA_TZ,
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

function getZonedDateParts(date: Date, tz: string = MANILA_TZ) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).formatToParts(date);

    let year = date.getUTCFullYear();
    let month = date.getUTCMonth() + 1;
    let day = date.getUTCDate();
    let hour = date.getUTCHours();
    let minute = date.getUTCMinutes();

    for (const p of parts) {
      if (p.type === 'year') year = parseInt(p.value, 10);
      else if (p.type === 'month') month = parseInt(p.value, 10);
      else if (p.type === 'day') day = parseInt(p.value, 10);
      else if (p.type === 'hour') hour = parseInt(p.value, 10) % 24;
      else if (p.type === 'minute') minute = parseInt(p.value, 10);
    }

    return { year, month, day, hour, minute };
  } catch {
    // Fallback for Asia/Manila UTC+8
    const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
    return {
      year: shifted.getUTCFullYear(),
      month: shifted.getUTCMonth() + 1,
      day: shifted.getUTCDate(),
      hour: shifted.getUTCHours(),
      minute: shifted.getUTCMinutes()
    };
  }
}

function addCalendarDays(year: number, month: number, day: number, offsetDays: number) {
  const d = new Date(Date.UTC(year, month - 1, day + offsetDays));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    dayName: DAYS_ORDER[d.getUTCDay()]
  };
}

function zonedLocalToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string = MANILA_TZ
): Date {
  const guessMs = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const zonedAtGuess = getZonedDateParts(new Date(guessMs), tz);
  const zonedMs = Date.UTC(
    zonedAtGuess.year,
    zonedAtGuess.month - 1,
    zonedAtGuess.day,
    zonedAtGuess.hour,
    zonedAtGuess.minute,
    0,
    0
  );
  return new Date(guessMs + (guessMs - zonedMs));
}

function parseTimeHm(val: string | undefined, fallbackH: number, fallbackM: number) {
  if (!val || typeof val !== 'string') return { h: fallbackH, m: fallbackM };
  const [hStr, mStr] = val.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return { h: fallbackH, m: fallbackM };
  return {
    h: Math.min(23, Math.max(0, Math.floor(h))),
    m: Math.min(59, Math.max(0, Math.floor(m)))
  };
}

export function buildWeeklyWindows(
  hours: MerchantWeeklyHours | undefined,
  now: Date = new Date(),
  tz: string = MANILA_TZ
): ScheduleWindow[] {
  if (!hours || typeof hours !== 'object') return [];

  const todayCal = getZonedDateParts(now, tz);
  const windows: ScheduleWindow[] = [];

  // Build windows from yesterday (-1, for overnight carry-over) through +7 days
  for (let offset = -1; offset <= 7; offset++) {
    const cal = addCalendarDays(todayCal.year, todayCal.month, todayCal.day, offset);
    const sched = hours[cal.dayName] || hours[cal.dayName.slice(0, 3)];
    if (!sched || sched.closed || sched.isOpen === false) continue;

    const openHm = parseTimeHm(sched.open, 8, 0);
    const closeHm = parseTimeHm(sched.close, 22, 0);
    const openMins = openHm.h * 60 + openHm.m;
    const closeMins = closeHm.h * 60 + closeHm.m;

    if (openMins === closeMins) continue;

    const openAt = zonedLocalToDate(cal.year, cal.month, cal.day, openHm.h, openHm.m, tz);
    let closeAt: Date;

    if (closeMins > openMins) {
      closeAt = zonedLocalToDate(cal.year, cal.month, cal.day, closeHm.h, closeHm.m, tz);
    } else {
      // Overnight window closes on the following calendar day
      const nextCal = addCalendarDays(cal.year, cal.month, cal.day, 1);
      closeAt = zonedLocalToDate(
        nextCal.year,
        nextCal.month,
        nextCal.day,
        closeHm.h,
        closeHm.m,
        tz
      );
    }

    windows.push({ openAt, closeAt });
  }

  windows.sort((a, b) => a.openAt.getTime() - b.openAt.getTime());
  return windows;
}

export function getNextOpeningTime(
  merchant: Pick<Merchant, 'autoSchedule' | 'hours'>,
  now: Date = new Date(),
  tz: string = MANILA_TZ
): Date | null {
  if (!merchant.autoSchedule || !merchant.hours) return null;
  const nowMs = now.getTime();
  const windows = buildWeeklyWindows(merchant.hours, now, tz);
  const next = windows.find((w) => w.openAt.getTime() > nowMs);
  return next ? next.openAt : null;
}

export function getNextClosingTime(
  merchant: Pick<Merchant, 'autoSchedule' | 'hours'>,
  now: Date = new Date(),
  tz: string = MANILA_TZ
): Date | null {
  if (!merchant.autoSchedule || !merchant.hours) return null;
  const nowMs = now.getTime();
  const windows = buildWeeklyWindows(merchant.hours, now, tz);
  const next = windows.find((w) => w.closeAt.getTime() > nowMs);
  return next ? next.closeAt : null;
}

/**
 * Single authoritative store status evaluator.
 * Order of precedence:
 * 1. Merchant suspended -> closed
 * 2. adminLock true ("Force close") -> closed ("Closed by Delivio")
 * 3. manualOverride { state, until } while now < until -> override state
 * 4. Auto-schedule on -> open only inside Asia/Manila weekly hours (overnight supported)
 * 5. Auto-schedule off -> Manual Open / Closed switch (isOpen)
 */
export function storeStatus(merchant: Merchant, now: Date = new Date()): StoreStatusResult {
  const nowMs = now.getTime();

  // 1. Merchant suspended
  if (merchant.status !== 'active') {
    return {
      open: false,
      reason: 'Merchant suspended',
      nextChange: null
    };
  }

  // 2. adminLock true (Force close)
  if (merchant.adminLock === true) {
    return {
      open: false,
      reason: 'Closed by Delivio',
      nextChange: null
    };
  }

  // 3. manualOverride { state: "open" | "closed", until } while now < until
  if (
    merchant.manualOverride &&
    (merchant.manualOverride.state === 'open' || merchant.manualOverride.state === 'closed')
  ) {
    const untilDate = parseStoreDate(merchant.manualOverride.until);
    if (untilDate && nowMs < untilDate.getTime()) {
      return {
        open: merchant.manualOverride.state === 'open',
        reason:
          merchant.manualOverride.state === 'open'
            ? 'Manual override: Open'
            : 'Manual override: Closed',
        nextChange: untilDate
      };
    }
  }

  // 4. Auto-schedule on (Asia/Manila, overnight windows supported)
  if (merchant.autoSchedule) {
    const windows = buildWeeklyWindows(merchant.hours, now, MANILA_TZ);
    const activeWindow = windows.find(
      (w) => w.openAt.getTime() <= nowMs && nowMs < w.closeAt.getTime()
    );
    if (activeWindow) {
      return {
        open: true,
        reason: 'Open (Auto-schedule)',
        nextChange: activeWindow.closeAt
      };
    }
    const nextOpening = windows.find((w) => w.openAt.getTime() > nowMs);
    return {
      open: false,
      reason: 'Outside operating hours',
      nextChange: nextOpening ? nextOpening.openAt : null
    };
  }

  // 5. Auto-schedule off: Manual Open or Closed switch decides
  const isManualOpen = Boolean(merchant.isOpen);
  return {
    open: isManualOpen,
    reason: isManualOpen ? 'Manual switch: Open' : 'Manual switch: Closed',
    nextChange: null
  };
}
