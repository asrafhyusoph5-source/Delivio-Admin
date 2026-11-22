import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import L from 'leaflet';
import {
  db,
  collection,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  getDoc,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  addDoc,
  Timestamp,
  writeBatch,
  runTransaction,
  deleteField,
  onSnapshot
} from '../firebase';
import { useCity } from '../context/CityContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { logAuditEvent, logEditHistory } from '../utils/audit';
import { exportToCsv } from '../utils/exportCsv';
import { ExportDateModal } from '../components/common/ExportDateModal';
import { formatTimestamp, formatRelativeTime, nowTs, dateToTs } from '../utils/date';
import type {
  Merchant,
  MenuItem,
  ItemAvailability,
  ItemVariation,
  ItemVariant,
  MenuCategory,
  MenuChoice,
  MenuSet,
  Subcategory,
  Order,
  ChangeRequest,
  EditHistoryEntry,
  WalletTransaction,
  MerchantWeeklyHours,
  MerchantOperatingDay,
  Review,
  RiderReview,
  MerchantSpecialRadius,
  MerchantBestSellers,
  BestSellerItem,
  MerchantMenu,
  MerchantMenuSchedule,
  MainCategoriesDoc,
  MainCategoryItem,
  City
} from '../types';
import {
  DEFAULT_FOOD_CATEGORIES,
  DEFAULT_CONVENIENCE_CATEGORIES,
  getDefaultMainCategoriesDoc,
  normalizeCategoryList,
  categoryMatchesTag,
  resolveMerchantActiveCategories,
  getActiveMainCategoriesForType,
  resolveItemMainCategory,
  normalizeCategoryMatchKey,
  isOthersCategory
} from '../utils/mainCategories';
import { formatOrderNumber } from '../utils/orderNumber';
import {
  Search,
  Store,
  MapPin,
  Phone,
  Star,
  Mail,
  DollarSign,
  Percent,
  CheckCircle2,
  AlertTriangle,
  X,
  Edit,
  Trash2,
  Plus,
  Loader2,
  Download,
  Power,
  RotateCw,
  ShoppingBag,
  ExternalLink,
  Layers,
  FileCheck,
  Wallet,
  Clock,
  Calendar,
  Link as LinkIcon,
  Unlink,
  ArrowUpRight,
  ArrowDownLeft,
  ArrowRightLeft,
  ShieldCheck,
  ShieldAlert,
  Ban,
  Play,
  FolderTree,
  Check,
  Sun,
  Moon,
  Radio,
  Compass,
  Save,
  Sparkles,
  Ticket,
  Building2,
  ChevronDown,
  ChevronRight,
  KeyRound,
  Info,
  Wrench
} from 'lucide-react';
import { ConfirmationModal } from '../components/common/ConfirmationModal';
import { TableSkeleton } from '../components/common/SkeletonLoader';
import { PromoCodesTab } from '../components/promos/PromoCodesTab';
import { AddOutletModal, EditOutletModal } from '../components/merchants/OutletModals';
import { CustomerVisibilityCheckPanel } from '../components/merchants/CustomerVisibilityCheckPanel';
import { MerchantPosTab } from '../components/merchants/MerchantPosTab';
import { formatShopDisplayName, getChainOptions, type ChainOption } from '../utils/outletUtils';
import { findMatchingCity, isExistingCityId } from '../utils/cityUtils';
import { formatGeocoderAddress, reverseGeocodePin } from '../utils/geocoder';
import { parsePosOrderDoc, isCountingPosSale, runWithConcurrency } from '../utils/posUtils';
import { DEFAULT_COMMISSION_SETTINGS } from '../constants';

export const DEFAULT_WEEKLY_HOURS: MerchantWeeklyHours = {
  monday: { open: '08:00', close: '22:00', isOpen: true, closed: false },
  tuesday: { open: '08:00', close: '22:00', isOpen: true, closed: false },
  wednesday: { open: '08:00', close: '22:00', isOpen: true, closed: false },
  thursday: { open: '08:00', close: '22:00', isOpen: true, closed: false },
  friday: { open: '08:00', close: '22:00', isOpen: true, closed: false },
  saturday: { open: '08:00', close: '22:00', isOpen: true, closed: false },
};

export const DAYS_OF_WEEK = [
  { id: 1, key: 'mon', short: 'Mon', full: 'Monday' },
  { id: 2, key: 'tue', short: 'Tue', full: 'Tuesday' },
  { id: 3, key: 'wed', short: 'Wed', full: 'Wednesday' },
  { id: 4, key: 'thu', short: 'Thu', full: 'Thursday' },
  { id: 5, key: 'fri', short: 'Fri', full: 'Friday' },
  { id: 6, key: 'sat', short: 'Sat', full: 'Saturday' },
  { id: 0, key: 'sun', short: 'Sun', full: 'Sunday' }
];

export const ORDERED_DAY_KEYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export type DayKey = typeof ORDERED_DAY_KEYS[number];

export const PREV_DAY_KEYS: Record<string, string> = {
  mon: 'sun',
  tue: 'mon',
  wed: 'tue',
  thu: 'wed',
  fri: 'thu',
  sat: 'fri',
  sun: 'sat'
};

export const DAY_KEY_TO_NUM: Record<string, number[]> = {
  mon: [1],
  tue: [2],
  wed: [3],
  thu: [4],
  fri: [5],
  sat: [6],
  sun: [0, 7]
};

/**
 * Converts a date to the day key with the browser's Intl in the Asia/Manila time zone
 * (Monday is "mon", Sunday is "sun"), not a numeric day index, along with overnight yesterday key.
 */
export function getManilaDayInfo(now: Date = new Date()): {
  todayKey: string;
  yesterdayKey: string;
  currentTimeStr: string;
  currentMinutes: number;
  todayDateStr: string;
  yesterdayDateStr: string;
} {
  const tz = 'Asia/Manila';

  let todayKey = 'mon';
  let currentTimeStr = '12:00';
  let todayDateStr = '';
  let yesterdayDateStr = '';

  try {
    const dayFormatter = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short'
    });
    todayKey = dayFormatter.format(now).toLowerCase(); // 'mon'...'sun'

    const timeFormatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23'
    });
    currentTimeStr = timeFormatter.format(now);

    const dateFormatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    todayDateStr = dateFormatter.format(now);

    const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    yesterdayDateStr = dateFormatter.format(yesterdayDate);
  } catch {
    const dayKeys = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
    todayKey = dayKeys[now.getDay()];
    currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    todayDateStr = now.toISOString().slice(0, 10);
    const yesterdayDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    yesterdayDateStr = yesterdayDate.toISOString().slice(0, 10);
  }

  const yesterdayKey = PREV_DAY_KEYS[todayKey] || 'sun';
  const [cH, cM] = currentTimeStr.split(':').map(Number);
  const currentMinutes = (cH || 0) * 60 + (cM || 0);

  return {
    todayKey,
    yesterdayKey,
    currentTimeStr,
    currentMinutes,
    todayDateStr,
    yesterdayDateStr
  };
}

/**
 * Checks if a scheduled days array includes a target day key ('mon'...'sun').
 * Supports both string day keys and numeric day indices.
 */
export function scheduleIncludesDayKey(days: any[] | undefined | null, targetDayKey: string): boolean {
  if (!days || !Array.isArray(days) || days.length === 0) {
    return true; // No restriction = all days
  }
  const cleanTarget = targetDayKey.toLowerCase().trim();
  const validNumbers = DAY_KEY_TO_NUM[cleanTarget] || [];

  return days.some((d: any) => {
    if (d === null || d === undefined) return false;
    if (typeof d === 'string') {
      const s = d.toLowerCase().trim();
      return s === cleanTarget || s.startsWith(cleanTarget);
    }
    return validNumbers.includes(Number(d));
  });
}

/**
 * Evaluates whether a schedule window (days, start, end, dateFrom, dateTo) is active now
 * converting today's date to day key in Asia/Manila, and checking yesterday for overnight windows.
 */
export function checkScheduleActiveNow(
  schedule: {
    days?: any[];
    start?: string;
    end?: string;
    dateFrom?: string | null;
    dateTo?: string | null;
  },
  now: Date = new Date()
): { active: boolean; reason?: string } {
  const { todayKey, yesterdayKey, currentMinutes, todayDateStr, yesterdayDateStr } = getManilaDayInfo(now);

  const { days, start, end, dateFrom, dateTo } = schedule;
  const sStart = start || '00:00';
  const sEnd = end || '23:59';
  const [sH, sM] = sStart.split(':').map(Number);
  const [eH, eM] = sEnd.split(':').map(Number);
  const startTotal = (sH || 0) * 60 + (sM || 0);
  const endTotal = (eH || 0) * 60 + (eM || 0);
  const isOvernight = startTotal > endTotal;

  // 1. Check yesterday overnight window
  if (isOvernight) {
    const yesterdayDateMatches = (!dateFrom || yesterdayDateStr >= dateFrom) && (!dateTo || yesterdayDateStr <= dateTo);
    if (yesterdayDateMatches && scheduleIncludesDayKey(days, yesterdayKey)) {
      if (currentMinutes <= endTotal) {
        return { active: true, reason: `Active from yesterday (${yesterdayKey.toUpperCase()}) overnight until ${sEnd}` };
      }
    }
  }

  // 2. Check today window
  if (dateFrom && todayDateStr < dateFrom) {
    return { active: false, reason: `Available starting ${dateFrom}` };
  }
  if (dateTo && todayDateStr > dateTo) {
    return { active: false, reason: `Expired on ${dateTo}` };
  }

  if (!scheduleIncludesDayKey(days, todayKey)) {
    return { active: false, reason: 'Not available today' };
  }

  if (isOvernight) {
    if (currentMinutes >= startTotal) {
      return { active: true, reason: `Active until ${sEnd} tomorrow` };
    }
    return { active: false, reason: `Available between ${sStart} and ${sEnd}` };
  } else {
    if (currentMinutes >= startTotal && currentMinutes <= endTotal) {
      return { active: true };
    }
    return { active: false, reason: `Available between ${sStart} and ${sEnd}` };
  }
}

export function isMenuAvailableNow(menu: MerchantMenu, now: Date = new Date()): boolean {
  if (!menu.active) return false;
  if (!menu.schedule) return true; // active menu without schedule = available all day
  return checkScheduleActiveNow(menu.schedule, now).active;
}

export function formatItemAvailabilitySummary(avail: ItemAvailability | null | undefined): string {
  if (!avail) {
    return 'Always available (follows shop / menu schedule)';
  }

  const { days, start, end, dateFrom, dateTo } = avail;
  const parts: string[] = [];

  // Date range
  if (dateFrom && dateTo) {
    parts.push(`${dateFrom} to ${dateTo}`);
  } else if (dateFrom) {
    parts.push(`From ${dateFrom}`);
  } else if (dateTo) {
    parts.push(`Until ${dateTo}`);
  }

  // Days
  if (days && days.length > 0) {
    if (days.length === 7) {
      parts.push('Every day');
    } else {
      const hasMon = scheduleIncludesDayKey(days, 'mon');
      const hasTue = scheduleIncludesDayKey(days, 'tue');
      const hasWed = scheduleIncludesDayKey(days, 'wed');
      const hasThu = scheduleIncludesDayKey(days, 'thu');
      const hasFri = scheduleIncludesDayKey(days, 'fri');
      const hasSat = scheduleIncludesDayKey(days, 'sat');
      const hasSun = scheduleIncludesDayKey(days, 'sun');

      if (hasMon && hasTue && hasWed && hasThu && hasFri && !hasSat && !hasSun) {
        parts.push('Weekdays');
      } else if (!hasMon && !hasTue && !hasWed && !hasThu && !hasFri && hasSat && hasSun) {
        parts.push('Weekends');
      } else {
        const labels = days.map((d: any) => {
          if (typeof d === 'string') {
            const match = DAYS_OF_WEEK.find((x) => x.key === d.toLowerCase() || x.short.toLowerCase() === d.toLowerCase());
            return match?.short || d;
          }
          const match = DAYS_OF_WEEK.find((x) => x.id === Number(d));
          return match?.short || String(d);
        });
        parts.push(labels.join(', '));
      }
    }
  } else {
    parts.push('Every day');
  }

  // Hours
  if (start && end) {
    parts.push(`${start} - ${end}`);
  } else {
    parts.push('All day');
  }

  return parts.join(' · ');
}

export const isItemAvailableNow = (
  item: MenuItem,
  merchantMenus: MerchantMenu[],
  now: Date = new Date()
): { available: boolean; reason?: string } => {
  if (item.available === false) {
    return { available: false, reason: 'Marked unavailable' };
  }

  // 1. Check custom item availability schedule (days, start, end, dateFrom, dateTo)
  if (item.availability) {
    const itemSchedCheck = checkScheduleActiveNow(item.availability, now);
    if (!itemSchedCheck.active) {
      return { available: false, reason: itemSchedCheck.reason || 'Not available now' };
    }
  }

  // 2. If item belongs to specific menus
  if (item.menuIds && item.menuIds.length > 0) {
    const assignedMenus = merchantMenus.filter((m) => item.menuIds?.includes(m.id));
    if (assignedMenus.length === 0) {
      return { available: false, reason: 'Assigned menu unavailable' };
    }

    const anyMenuMatches = assignedMenus.some((menu) => isMenuAvailableNow(menu, now));
    if (!anyMenuMatches) {
      return { available: false, reason: 'Outside scheduled menu hours' };
    }
  }

  return { available: true };
};

export function parseDate(val: any): Date | null {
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
    return new Date(val.toMillis());
  }
  if (typeof val === 'number') return new Date(val);
  if (typeof val === 'string') {
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
  }
  if (val && typeof val.seconds === 'number') {
    return new Date(val.seconds * 1000 + (val.nanoseconds ? val.nanoseconds / 1000000 : 0));
  }
  return null;
}

export function formatInPlatformTz(date: Date, platformTimezone: string = 'Asia/Manila'): string {
  const tz = platformTimezone || 'Asia/Manila';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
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

export function effectiveOpen(
  shop: Merchant,
  platformTimezone: string = 'Asia/Manila',
  serviceOn: boolean = true,
  cityName?: string
): {
  isOpen: boolean;
  reason: string;
  closedUntilDate?: Date | null;
  openUntilDate?: Date | null;
} {
  const now = new Date();
  const tz = platformTimezone || 'Asia/Manila';

  // 0. false if service is off in its city / platform
  if (serviceOn === false) {
    return {
      isOpen: false,
      reason: `Service off in ${cityName || 'city'}`
    };
  }

  // 1. false if status != "active"
  if (shop.status !== 'active') {
    return { isOpen: false, reason: 'Suspended' };
  }

  // 2. false if closedUntil is set and now < closedUntil
  const closedUntilDate = parseDate(shop.closedUntil);
  if (closedUntilDate && now.getTime() < closedUntilDate.getTime()) {
    const isFarFuture = closedUntilDate.getFullYear() >= 2099;
    const formatted = isFarFuture ? '2100-01-01' : formatInPlatformTz(closedUntilDate, tz);
    return {
      isOpen: false,
      reason: `Closed manually until ${formatted}`,
      closedUntilDate
    };
  }

  // 3. false if isPaused and now < pauseUntilTime
  const pauseUntilDate = parseDate(shop.pauseUntilTime);
  if (shop.isPaused && pauseUntilDate && now.getTime() < pauseUntilDate.getTime()) {
    return {
      isOpen: false,
      reason: 'Paused'
    };
  }

  // 4. true if openUntil is set and now < openUntil
  const openUntilDate = parseDate(shop.openUntil);
  if (openUntilDate && now.getTime() < openUntilDate.getTime()) {
    return {
      isOpen: true,
      reason: `Open manually until ${formatInPlatformTz(openUntilDate, tz)}`,
      openUntilDate
    };
  }

  // 5. else if autoSchedule and hours exist, inside today's window (platform timezone, default "Asia/Manila"; overnight windows check yesterday)
  if (shop.autoSchedule && shop.hours) {
    let currentDayName = 'monday';
    let currentTimeStr = '12:00';

    try {
      const dayFormatter = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        weekday: 'long'
      });
      currentDayName = dayFormatter.format(now).toLowerCase();

      const timeFormatter = new Intl.DateTimeFormat('en-GB', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      });
      currentTimeStr = timeFormatter.format(now);
    } catch {
      const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
      currentDayName = days[now.getDay()];
      currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    }

    const daysOrder = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    const currentDayIdx = daysOrder.indexOf(currentDayName);
    const prevDayIdx = (currentDayIdx + 6) % 7;
    const prevDayName = daysOrder[prevDayIdx];

    const todaySchedule = shop.hours[currentDayName];
    const yesterdaySchedule = shop.hours[prevDayName];

    let insideWindow = false;

    // Overnight window check from yesterday: if yesterday's window crossed midnight (close < open, e.g. 18:00 to 02:00)
    if (yesterdaySchedule && !yesterdaySchedule.closed && yesterdaySchedule.isOpen !== false) {
      const yOpen = yesterdaySchedule.open || '00:00';
      const yClose = yesterdaySchedule.close || '00:00';
      if (yClose < yOpen && currentTimeStr < yClose) {
        insideWindow = true;
      }
    }

    // Today's schedule check
    if (!insideWindow && todaySchedule && !todaySchedule.closed && todaySchedule.isOpen !== false) {
      const tOpen = todaySchedule.open || '08:00';
      const tClose = todaySchedule.close || '22:00';
      if (tClose > tOpen) {
        // Standard daytime window
        if (currentTimeStr >= tOpen && currentTimeStr < tClose) {
          insideWindow = true;
        }
      } else if (tClose < tOpen) {
        // Overnight window starting today
        if (currentTimeStr >= tOpen) {
          insideWindow = true;
        }
      }
    }

    if (insideWindow) {
      return {
        isOpen: true,
        reason: 'Open (Operating hours)'
      };
    } else {
      return {
        isOpen: false,
        reason: 'Outside hours'
      };
    }
  }

  // 6. else isOpen
  return {
    isOpen: Boolean(shop.isOpen),
    reason: shop.isOpen ? 'Open' : 'Closed manually'
  };
}

export const computeEffectiveMerchantOpen = effectiveOpen;

export function getNextOpeningDate(
  shop: Merchant,
  platformTimezone: string = 'Asia/Manila'
): { date: Date; isoString: string; displayString: string } {
  const fallbackISO = '2100-01-01T00:00:00.000Z';
  const fallbackDate = new Date(fallbackISO);
  const fallbackDisplay = '2100-01-01';

  if (!shop.autoSchedule || !shop.hours) {
    return { date: fallbackDate, isoString: fallbackISO, displayString: fallbackDisplay };
  }

  const tz = platformTimezone || 'Asia/Manila';
  const now = new Date();

  let currentDayName = 'monday';
  let currentTimeStr = '12:00';
  let currentYear = now.getFullYear();
  let currentMonth = now.getMonth() + 1;
  let currentDayOfMonth = now.getDate();

  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(now);

    for (const p of parts) {
      if (p.type === 'weekday') currentDayName = p.value.toLowerCase();
      if (p.type === 'year') currentYear = parseInt(p.value, 10);
      if (p.type === 'month') currentMonth = parseInt(p.value, 10);
      if (p.type === 'day') currentDayOfMonth = parseInt(p.value, 10);
      if (p.type === 'hour') currentTimeStr = p.value + ':';
      if (p.type === 'minute') currentTimeStr += p.value;
    }
  } catch {
    const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
    currentDayName = days[now.getDay()];
    currentTimeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  const daysOrder = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  const currentDayIdx = daysOrder.indexOf(currentDayName);

  // Check today first (if current time is before today's open time)
  const todaySchedule = shop.hours[currentDayName];
  if (
    todaySchedule &&
    !todaySchedule.closed &&
    todaySchedule.isOpen !== false &&
    todaySchedule.open &&
    currentTimeStr < todaySchedule.open
  ) {
    const iso = `${String(currentYear).padStart(4, '0')}-${String(currentMonth).padStart(2, '0')}-${String(currentDayOfMonth).padStart(2, '0')}T${todaySchedule.open}:00+08:00`;
    const parsed = new Date(iso);
    return {
      date: isNaN(parsed.getTime()) ? fallbackDate : parsed,
      isoString: iso,
      displayString: `Today at ${todaySchedule.open}`
    };
  }

  // Look ahead across the next 7 days
  for (let offset = 1; offset <= 7; offset++) {
    const nextDayIdx = (currentDayIdx + offset) % 7;
    const nextDayName = daysOrder[nextDayIdx];
    const sched = shop.hours[nextDayName];
    if (sched && !sched.closed && sched.isOpen !== false && sched.open) {
      const d = new Date(now.getTime() + offset * 86400000);
      let y = d.getFullYear();
      let m = d.getMonth() + 1;
      let dayNum = d.getDate();
      try {
        const parts = new Intl.DateTimeFormat('en-US', {
          timeZone: tz,
          year: 'numeric',
          month: 'numeric',
          day: 'numeric'
        }).formatToParts(d);
        for (const p of parts) {
          if (p.type === 'year') y = parseInt(p.value, 10);
          if (p.type === 'month') m = parseInt(p.value, 10);
          if (p.type === 'day') dayNum = parseInt(p.value, 10);
        }
      } catch {}

      const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}T${sched.open}:00+08:00`;
      const parsed = new Date(iso);
      const capitalizedDay = nextDayName.charAt(0).toUpperCase() + nextDayName.slice(1);
      return {
        date: isNaN(parsed.getTime()) ? fallbackDate : parsed,
        isoString: iso,
        displayString: offset === 1 ? `Tomorrow at ${sched.open}` : `${capitalizedDay} at ${sched.open}`
      };
    }
  }

  return { date: fallbackDate, isoString: fallbackISO, displayString: fallbackDisplay };
}

export function getMerchantRealRating(merchant: Pick<Merchant, 'ratingSum' | 'ratingCount'>): {
  hasRatings: boolean;
  avg: string;
  count: number;
} {
  const count = Number(merchant.ratingCount) || 0;
  const sum = Number(merchant.ratingSum) || 0;
  if (count > 0 && Number.isFinite(sum)) {
    return {
      hasRatings: true,
      avg: (sum / count).toFixed(1),
      count
    };
  }
  return { hasRatings: false, avg: '0.0', count: 0 };
}

export function getVariationSummary(item: Pick<MenuItem, 'price' | 'priceMax' | 'stockCount' | 'inStock' | 'variationsEnabled' | 'variations' | 'variants'>) {
  const variations = Array.isArray(item.variations) ? item.variations : [];
  const variants = Array.isArray(item.variants) ? item.variants : [];
  const prices = variants.map((v) => Number(v.price) || 0);
  const priceMin = variants.length > 0 ? Math.min(...prices) : (Number(item.price) || 0);
  const priceMax = variants.length > 0 ? Math.max(...prices) : (typeof item.priceMax === 'number' ? item.priceMax : priceMin);
  const stockCount =
    variants.length > 0
      ? variants.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0)
      : (typeof item.stockCount === 'number' ? item.stockCount : 0);
  const inStock = variants.length > 0 ? stockCount > 0 : Boolean(item.inStock ?? stockCount > 0);

  const firstVar = variations[0];
  const optionImageMap = new Map<string, string>();
  if (firstVar?.imageEnabled && Array.isArray(firstVar.options)) {
    firstVar.options.forEach((opt) => {
      if (opt.id && opt.imageUrl) {
        optionImageMap.set(opt.id, opt.imageUrl);
      }
    });
  }

  return {
    variations,
    variationsCount: variations.length,
    variants,
    priceMin,
    priceMax,
    stockCount,
    inStock,
    optionImageMap
  };
}

export function getActivePriceDrop(
  item: Pick<MenuItem, 'price' | 'salePrice' | 'saleStartsAt' | 'saleEndsAt' | 'saleActive' | 'variationsEnabled' | 'variants'>,
  nowMs: number = Date.now()
): { salePrice: number; discountPercent: number } | null {
  if (item.saleActive !== true) return null;

  const startDate = item.saleStartsAt ? parseDate(item.saleStartsAt) : null;
  const endDate = item.saleEndsAt ? parseDate(item.saleEndsAt) : null;
  if (startDate && nowMs < startDate.getTime()) return null;
  if (endDate && nowMs > endDate.getTime()) return null;

  if (item.variationsEnabled && Array.isArray(item.variants) && item.variants.length > 0) {
    const activeVariantSales = item.variants
      .map((v) => {
        const vp = Number(v.price);
        const vs = Number(v.salePrice);
        if (Number.isFinite(vp) && Number.isFinite(vs) && vs > 0 && vs < vp) {
          return {
            salePrice: vs,
            discountPercent: Math.round(((vp - vs) / vp) * 100)
          };
        }
        return null;
      })
      .filter((x): x is { salePrice: number; discountPercent: number } => Boolean(x));

    if (activeVariantSales.length === 0) return null;
    const minSale = Math.min(...activeVariantSales.map((x) => x.salePrice));
    const maxDiscount = Math.max(...activeVariantSales.map((x) => x.discountPercent));
    return { salePrice: minSale, discountPercent: maxDiscount };
  }

  const regularPrice = Number(item.price);
  const salePrice = Number(item.salePrice);
  if (!Number.isFinite(regularPrice) || !Number.isFinite(salePrice)) return null;
  if (!(salePrice > 0 && salePrice < regularPrice)) return null;

  const discountPercent = Math.round(((regularPrice - salePrice) / regularPrice) * 100);
  return { salePrice, discountPercent };
}

export const Merchants: React.FC = () => {
  const [searchParams] = useSearchParams();
  const initialSearch = searchParams.get('search') || '';
  const initialTab = searchParams.get('tab') || '';

  const { selectedCityId, cities } = useCity();
  const { adminProfile } = useAuth();
  const { showSuccess, showError } = useToast();

  const [merchants, setMerchants] = useState<Merchant[]>([]);
  const [loading, setLoading] = useState(true);
  const [posLastSaleMap, setPosLastSaleMap] = useState<Record<string, Date | null>>({});

  // Platform Timezone & Services
  const [platformTimezone, setPlatformTimezone] = useState('Asia/Manila');
  const [platformServices, setPlatformServices] = useState<Record<string, boolean>>({
    food: true,
    convenience: true,
    parcel: true,
    pabili: true,
    taxi: true
  });

  const isMerchantServiceOn = (shop: Merchant): boolean => {
    const globalOn = platformServices[shop.type] !== false;
    const city = cities.find((c) => c.id === shop.cityId);
    const cityOn = city?.services?.[shop.type] !== false;
    return globalOn && cityOn;
  };

  const getMerchantSetupWarnings = (shop: Merchant): string[] => {
    const warnings: string[] = [];
    if (!shop.lat || !shop.lng || !Number.isFinite(shop.lat) || !Number.isFinite(shop.lng)) {
      warnings.push('Missing latitude/longitude');
    }
    const cityExists = Boolean(shop.cityId && cities.some((c) => c.id === shop.cityId));
    if (!cityExists) {
      warnings.push(shop.cityId ? `City "${shop.cityId}" does not exist` : 'No city assigned');
    }
    return warnings;
  };

  // Filters
  const [searchQuery, setSearchQuery] = useState(initialSearch);
  const [typeFilter, setTypeFilter] = useState<'all' | 'food' | 'convenience'>('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended'>('all');
  const [openFilter, setOpenFilter] = useState<'all' | 'open' | 'closed'>('all');
  const [chainFilter, setChainFilter] = useState<string>('all');
  const [expandedChainIds, setExpandedChainIds] = useState<Record<string, boolean>>({});

  // Selected Merchant for detail
  const [selectedMerchant, setSelectedMerchant] = useState<Merchant | null>(null);
  const [activeTab, setActiveTab] = useState<'details' | 'outlets' | 'status' | 'location' | 'radius' | 'specialRadius' | 'menu' | 'vouchers' | 'reviews' | 'orders' | 'pos' | 'changes' | 'history' | 'wallet'>('details');

  // Outlets & Chain Management State
  const [addOutletModalOpen, setAddOutletModalOpen] = useState(false);
  const [editOutletTarget, setEditOutletTarget] = useState<Merchant | null>(null);
  const [outletToDelete, setOutletToDelete] = useState<Merchant | null>(null);
  const [deletingOutlet, setDeletingOutlet] = useState(false);
  const [ownerPinSet, setOwnerPinSet] = useState(false);
  const [loadingOwnerPin, setLoadingOwnerPin] = useState(false);
  const [confirmResetPinOpen, setConfirmResetPinOpen] = useState(false);
  const [resettingPin, setResettingPin] = useState(false);
  const [outletOrdersTodayMap, setOutletOrdersTodayMap] = useState<Record<string, number>>({});
  const [outletOrderCountMap, setOutletOrderCountMap] = useState<Record<string, number>>({});
  const [loadingOutletsStats, setLoadingOutletsStats] = useState(false);
  const [payoutScope, setPayoutScope] = useState<'outlet' | 'chain'>('outlet');
  const [chainOrders, setChainOrders] = useState<Order[]>([]);
  const [chainPayouts, setChainPayouts] = useState<any[]>([]);

  // Special Radius State (merchants/{id}.specialRadius & settings/dispatch.searchRadiusKm)
  const [globalDispatchRadiusKm, setGlobalDispatchRadiusKm] = useState<number>(5);
  const [globalSearchRadiusInput, setGlobalSearchRadiusInput] = useState<number>(5);
  const [savingGlobalRadius, setSavingGlobalRadius] = useState<boolean>(false);
  const [confirmGlobalRadiusModalOpen, setConfirmGlobalRadiusModalOpen] = useState<boolean>(false);
  const [specialRadiusEnabled, setSpecialRadiusEnabled] = useState<boolean>(false);
  const [specialRadiusKm, setSpecialRadiusKm] = useState<number>(5);
  const [specialCustomerExtraFee, setSpecialCustomerExtraFee] = useState<number>(0);
  const [specialRiderExtraFee, setSpecialRiderExtraFee] = useState<number>(0);
  const [savingSpecialRadius, setSavingSpecialRadius] = useState<boolean>(false);
  const [confirmSaveSpecialRadiusModalOpen, setConfirmSaveSpecialRadiusModalOpen] = useState<boolean>(false);

  // Best Sellers (merchants/{id}/stats/bestSellers)
  const [bestSellers, setBestSellers] = useState<MerchantBestSellers | null>(null);
  const [loadingBestSellers, setLoadingBestSellers] = useState(false);
  const [recomputingSingle, setRecomputingSingle] = useState(false);
  const [recomputingAll, setRecomputingAll] = useState(false);

  // Reviews State (two tabs: from customers, from drivers)
  const [merchantReviews, setMerchantReviews] = useState<Review[]>([]);
  const [loadingMerchantReviews, setLoadingMerchantReviews] = useState(false);
  const [reviewsTab, setReviewsTab] = useState<'customers' | 'drivers'>('customers');
  const [driverRiderReviews, setDriverRiderReviews] = useState<RiderReview[]>([]);
  const [loadingDriverReviews, setLoadingDriverReviews] = useState(false);
  const [userDirectoryCache, setUserDirectoryCache] = useState<Record<string, { name?: string; email?: string; phone?: string; photoUrl?: string; riderCode?: string; vehicleModel?: string; plate?: string }>>({});

  // Operating Hours & AutoSchedule
  const [merchantHours, setMerchantHours] = useState<MerchantWeeklyHours>(DEFAULT_WEEKLY_HOURS);
  const [merchantAutoSchedule, setMerchantAutoSchedule] = useState<boolean>(false);
  const [savingHours, setSavingHours] = useState<boolean>(false);

  // Merchant Wallet & Customer Linking State
  const [merchantWalletTxns, setMerchantWalletTxns] = useState<WalletTransaction[]>([]);
  const [loadingWalletTxns, setLoadingWalletTxns] = useState(false);
  const [linkedCustomer, setLinkedCustomer] = useState<{
    uid: string;
    email: string;
    name: string;
    walletBalance: number;
  } | null>(null);
  const [loadingLinkedCustomer, setLoadingLinkedCustomer] = useState(false);

  // Cash In Modal
  const [cashInModalOpen, setCashInModalOpen] = useState(false);
  const [cashInAmount, setCashInAmount] = useState<number>(0);
  const [cashInNote, setCashInNote] = useState('');
  const [addingCash, setAddingCash] = useState(false);

  // Adjust / Deduct Modal
  const [adjustModalOpen, setAdjustModalOpen] = useState(false);
  const [adjustType, setAdjustType] = useState<'add' | 'deduct'>('add');
  const [adjustAmount, setAdjustAmount] = useState<number>(0);
  const [adjustReason, setAdjustReason] = useState('');
  const [submittingAdjust, setSubmittingAdjust] = useState(false);

  // Link to Customer Account Modal
  const [linkModalOpen, setLinkModalOpen] = useState(false);
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [allCustomers, setAllCustomers] = useState<any[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);
  const [selectedCandidateCustomer, setSelectedCandidateCustomer] = useState<any | null>(null);
  const [confirmLinkModalOpen, setConfirmLinkModalOpen] = useState(false);
  const [linking, setLinking] = useState(false);

  // Unlink Modal
  const [unlinkModalOpen, setUnlinkModalOpen] = useState(false);
  const [unlinkReason, setUnlinkReason] = useState('');
  const [unlinking, setUnlinking] = useState(false);

  // Details Edit State
  const [shopName, setShopName] = useState('');
  const [ownerName, setOwnerName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [description, setDescription] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [editCityId, setEditCityId] = useState('');
  const [fixingCity, setFixingCity] = useState(false);
  const [defaultMerchantCommission, setDefaultMerchantCommission] = useState<number>(
    DEFAULT_COMMISSION_SETTINGS.merchantDefault
  );
  const [useDefaultCommission, setUseDefaultCommission] = useState<boolean>(true);
  const [commissionRateInput, setCommissionRateInput] = useState<string>('');
  const [mainCategories, setMainCategories] = useState<MainCategoriesDoc>(() =>
    getDefaultMainCategoriesDoc()
  );
  const [selectedCuisineTags, setSelectedCuisineTags] = useState<string[]>([]);
  const [savingDetails, setSavingDetails] = useState(false);

  // Menu Categories & Items
  const [categories, setCategories] = useState<MenuCategory[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(false);
  const [activeCategoryTab, setActiveCategoryTab] = useState<string>('all');

  // Items needing a category & bulk reassign
  const [selectedNeedingCategoryIds, setSelectedNeedingCategoryIds] = useState<string[]>([]);
  const [bulkReassignTarget, setBulkReassignTarget] = useState<string>('');
  const [bulkReassigning, setBulkReassigning] = useState(false);

  // Business Type Change Warning & Review Categories Modal
  const [typeWarningModalOpen, setTypeWarningModalOpen] = useState(false);
  const [pendingNewType, setPendingNewType] = useState<'food' | 'convenience' | null>(null);
  const [reviewCategoriesModalOpen, setReviewCategoriesModalOpen] = useState(false);
  const [itemsToReview, setItemsToReview] = useState<MenuItem[]>([]);
  const [reviewAssignments, setReviewAssignments] = useState<Record<string, string>>({});
  const [reviewBulkCategory, setReviewBulkCategory] = useState<string>('');
  const [savingCategoryReview, setSavingCategoryReview] = useState(false);

  // Add / Edit Item Modal
  const [itemModalOpen, setItemModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [itemName, setItemName] = useState('');
  const [itemPrice, setItemPrice] = useState<number>(0);
  const [itemDesc, setItemDesc] = useState('');
  const [itemImageUrl, setItemImageUrl] = useState('');
  const [itemCategory, setItemCategory] = useState('');
  const [itemSubcategoryId, setItemSubcategoryId] = useState<string>('');
  const [itemAvailable, setItemAvailable] = useState(true);
  const [itemSets, setItemSets] = useState<MenuSet[]>([]);
  const [itemMenuIds, setItemMenuIds] = useState<string[]>([]);
  const [itemSize, setItemSize] = useState<string>('');
  const [itemHasAvailability, setItemHasAvailability] = useState<boolean>(false);
  const [itemAvailabilityDays, setItemAvailabilityDays] = useState<(number | string)[]>([1, 2, 3, 4, 5, 6, 0]);
  const [itemAvailabilityStart, setItemAvailabilityStart] = useState<string>('08:00');
  const [itemAvailabilityEnd, setItemAvailabilityEnd] = useState<string>('22:00');
  const [itemAvailabilityDateFrom, setItemAvailabilityDateFrom] = useState<string>('');
  const [itemAvailabilityDateTo, setItemAvailabilityDateTo] = useState<string>('');
  const [savingItem, setSavingItem] = useState(false);

  // Menus & Schedules (merchants/{id}/menus)
  const [menus, setMenus] = useState<MerchantMenu[]>([]);
  const [loadingMenus, setLoadingMenus] = useState(false);
  const [menuModalOpen, setMenuModalOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<MerchantMenu | null>(null);
  const [menuFormName, setMenuFormName] = useState('');
  const [menuFormActive, setMenuFormActive] = useState(true);
  const [menuFormSortOrder, setMenuFormSortOrder] = useState<number>(0);
  const [menuFormHasSchedule, setMenuFormHasSchedule] = useState(true);
  const [menuFormDays, setMenuFormDays] = useState<(number | string)[]>([1, 2, 3, 4, 5, 6, 0]);
  const [menuFormStart, setMenuFormStart] = useState('08:00');
  const [menuFormEnd, setMenuFormEnd] = useState('22:00');
  const [savingMenu, setSavingMenu] = useState(false);

  // Products in Menu Picker Modal
  const [productsMenuPickerOpen, setProductsMenuPickerOpen] = useState(false);
  const [targetMenuForPicker, setTargetMenuForPicker] = useState<MerchantMenu | null>(null);
  const [pickerSelectedProductIds, setPickerSelectedProductIds] = useState<string[]>([]);
  const [pickerSearchQuery, setPickerSearchQuery] = useState('');
  const [pickerCategoryFilter, setPickerCategoryFilter] = useState('all');
  const [savingMenuProducts, setSavingMenuProducts] = useState(false);

  // Subcategories (Category Classes)
  const [subcategories, setSubcategories] = useState<Subcategory[]>([]);
  const [manageSubcategoriesOpen, setManageSubcategoriesOpen] = useState(false);
  const [quickAddSubOpen, setQuickAddSubOpen] = useState(false);
  const [newSubcategoryName, setNewSubcategoryName] = useState('');
  const [addingSubcategory, setAddingSubcategory] = useState(false);
  const [editingSubcategoryId, setEditingSubcategoryId] = useState<string | null>(null);
  const [editingSubcategoryName, setEditingSubcategoryName] = useState('');
  const [savingSubcategoryEdit, setSavingSubcategoryEdit] = useState(false);
  const [deletingSubcategoryId, setDeletingSubcategoryId] = useState<string | null>(null);

  // Bulk Price Modal
  const [bulkPriceModalOpen, setBulkPriceModalOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState<'percent' | 'fixed'>('percent');
  const [bulkValue, setBulkValue] = useState<number>(10);
  const [bulkDirection, setBulkDirection] = useState<'increase' | 'decrease'>('increase');
  const [applyingBulk, setApplyingBulk] = useState(false);

  // Orders, Earnings & Payouts
  const [merchantOrders, setMerchantOrders] = useState<Order[]>([]);
  const [payouts, setPayouts] = useState<any[]>([]);
  const [creatingPayout, setCreatingPayout] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState<number>(0);

  // Change Requests
  const [changeRequests, setChangeRequests] = useState<ChangeRequest[]>([]);
  const [rejectChangeModalOpen, setRejectChangeModalOpen] = useState(false);
  const [targetChangeRequest, setTargetChangeRequest] = useState<ChangeRequest | null>(null);

  // Edit History
  const [editHistory, setEditHistory] = useState<EditHistoryEntry[]>([]);

  // Location Tab Leaflet Map Ref
  const locationMapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const [locLat, setLocLat] = useState<number>(9.7392);
  const [locLng, setLocLng] = useState<number>(118.7353);
  const [locAddress, setLocAddress] = useState<string>('');
  const [nominatimSearch, setNominatimSearch] = useState('');
  const [searchingNominatim, setSearchingNominatim] = useState(false);
  const [nominatimResults, setNominatimResults] = useState<any[]>([]);
  const [savingLocation, setSavingLocation] = useState(false);
  const [rebuildingAddress, setRebuildingAddress] = useState(false);
  const [pinAddressDirty, setPinAddressDirty] = useState(false);
  const [addressManuallyEdited, setAddressManuallyEdited] = useState(false);
  const [resettingLocationCooldown, setResettingLocationCooldown] = useState(false);

  // 1. Fetch Merchants
  const fetchMerchants = async () => {
    try {
      setLoading(true);
      const q = query(collection(db, 'merchants'), limit(200));
      const snap = await getDocs(q);
      const list: Merchant[] = [];
      snap.forEach((d) => {
        const dt = d.data();
        list.push({
          id: d.id,
          name: dt.name || 'Store',
          ownerName: dt.ownerName || '',
          email: dt.email || '',
          phone: dt.phone || '',
          type: dt.type || 'food',
          typeLocked: dt.typeLocked,
          status: dt.status || 'active',
          isOpen: Boolean(dt.isOpen),
          ownerUid: dt.ownerUid,
          cityId: dt.cityId,
          cuisineTags: dt.cuisineTags || [],
          address: dt.address || '',
          lat: Number(dt.lat) || 0,
          lng: Number(dt.lng) || 0,
          logoUrl: dt.logoUrl,
          description: dt.description || '',
          commissionRate: typeof dt.commissionRate === 'number' ? dt.commissionRate : null,
          ratingSum: Number(dt.ratingSum) || 0,
          ratingCount: Number(dt.ratingCount) || 0,
          walletBalance: Number(dt.walletBalance || 0),
          linkedCustomerUid: dt.linkedCustomerUid || null,
          linkedCustomerEmail: dt.linkedCustomerEmail || null,
          linkedCustomerName: dt.linkedCustomerName || null,
          linkedAt: dt.linkedAt || null,
          hours: dt.hours,
          autoSchedule: Boolean(dt.autoSchedule),
          isPaused: Boolean(dt.isPaused),
          pauseUntilTime: dt.pauseUntilTime,
          closedUntil: dt.closedUntil || null,
          openUntil: dt.openUntil || null,
          specialRadius: dt.specialRadius || null,
          chainId: dt.chainId || undefined,
          chainName: dt.chainName || undefined,
          isBranch: dt.isBranch,
          branchName: dt.branchName || '',
          branchCode: dt.branchCode || '',
          branchSetupDone: dt.branchSetupDone,
          createdAt: dt.createdAt
        });
      });
      list.sort((a, b) => a.name.localeCompare(b.name));
      setMerchants(list);

      if (initialTab === 'pos' && initialSearch) {
        const match = list.find((m) => m.id === initialSearch);
        if (match) {
          setSelectedMerchant(match);
          setActiveTab('pos');
        }
      }

      // Asynchronously load last POS sale per shop with 5x concurrency
      runWithConcurrency(list, 5, async (shop) => {
        try {
          const snap = await getDocs(
            query(
              collection(db, 'merchants', shop.id, 'posOrders'),
              orderBy('paidAt', 'desc'),
              limit(1)
            )
          );
          if (snap.empty) {
            return { id: shop.id, lastSale: null as Date | null };
          }
          const d = snap.docs[0];
          const parsed = parsePosOrderDoc(d.id, d.data());
          const lastSale =
            parsed && isCountingPosSale(parsed) && parsed.paidAt ? parsed.paidAt : null;
          return { id: shop.id, lastSale };
        } catch {
          return { id: shop.id, lastSale: null as Date | null };
        }
      }).then((entries) => {
        const nextMap: Record<string, Date | null> = {};
        for (const e of entries) {
          nextMap[e.id] = e.lastSale;
        }
        setPosLastSaleMap(nextMap);
      });
    } catch (err) {
      showError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMerchants();
    // Load platform timezone, service switches, and dispatch global radius
    const fetchPlatformSettings = async () => {
      try {
        const snap = await getDoc(doc(db, 'settings', 'platform'));
        if (snap.exists()) {
          const dt = snap.data();
          if (dt.timezone) {
            setPlatformTimezone(dt.timezone);
          }
          if (dt.services) {
            setPlatformServices({
              food: dt.services.food !== false,
              convenience: dt.services.convenience !== false,
              parcel: dt.services.parcel !== false,
              pabili: dt.services.pabili !== false,
              taxi: dt.services.taxi !== false
            });
          }
        }
      } catch (err) {
        console.warn('Could not load platform settings:', err);
      }

      try {
        const dSnap = await getDoc(doc(db, 'settings', 'dispatch'));
        if (dSnap.exists()) {
          const dData = dSnap.data();
          if (typeof dData.searchRadiusKm === 'number') {
            setGlobalDispatchRadiusKm(dData.searchRadiusKm);
            setGlobalSearchRadiusInput(dData.searchRadiusKm);
          }
        }
      } catch (err) {
        console.warn('Could not load dispatch settings:', err);
      }
    };
    fetchPlatformSettings();
    const unsubMainCategories = onSnapshot(
      doc(db, 'settings', 'mainCategories'),
      (snap) => {
        if (snap.exists()) {
          const raw = snap.data() || {};
          setMainCategories({
            food: normalizeCategoryList(raw.food || [], DEFAULT_FOOD_CATEGORIES),
            convenience: normalizeCategoryList(raw.convenience || [], DEFAULT_CONVENIENCE_CATEGORIES),
            updatedAt: raw.updatedAt,
            updatedBy: raw.updatedBy
          });
        } else {
          setMainCategories(getDefaultMainCategoriesDoc());
        }
      },
      (err) => console.warn('Could not subscribe to mainCategories:', err)
    );
    const unsubCommission = onSnapshot(
      doc(db, 'settings', 'commission'),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() || {};
          if (typeof data.merchantDefault === 'number' && Number.isFinite(data.merchantDefault)) {
            setDefaultMerchantCommission(data.merchantDefault);
          } else {
            setDefaultMerchantCommission(DEFAULT_COMMISSION_SETTINGS.merchantDefault);
          }
        } else {
          setDefaultMerchantCommission(DEFAULT_COMMISSION_SETTINGS.merchantDefault);
        }
      },
      (err) => console.warn('Could not subscribe to settings/commission:', err)
    );
    return () => {
      unsubMainCategories();
      unsubCommission();
    };
  }, []);

  // Sync selected merchant fields when selected
  useEffect(() => {
    if (!selectedMerchant) return;
    setActiveCategoryTab('all');
    setShopName(selectedMerchant.name || '');
    setOwnerName(selectedMerchant.ownerName || '');
    setPhone(selectedMerchant.phone || '');
    setEmail(selectedMerchant.email || '');
    setDescription(selectedMerchant.description || '');
    setLogoUrl(selectedMerchant.logoUrl || '');
    setEditCityId(selectedMerchant.cityId || '');
    const hasCustomComm = typeof selectedMerchant.commissionRate === 'number' && Number.isFinite(selectedMerchant.commissionRate);
    setUseDefaultCommission(!hasCustomComm);
    setCommissionRateInput(hasCustomComm ? String(selectedMerchant.commissionRate) : '');
    setLocLat(selectedMerchant.lat || 9.7392);
    setLocLng(selectedMerchant.lng || 118.7353);
    setLocAddress(selectedMerchant.address || '');
    setPinAddressDirty(false);
    setAddressManuallyEdited(false);

    // Initialize Hours & AutoSchedule
    setMerchantHours(selectedMerchant.hours || DEFAULT_WEEKLY_HOURS);
    setMerchantAutoSchedule(Boolean(selectedMerchant.autoSchedule));

    // Initialize Special Radius
    const sr = selectedMerchant.specialRadius;
    setSpecialRadiusEnabled(Boolean(sr?.enabled));
    setSpecialRadiusKm(sr?.radiusKm ?? (globalDispatchRadiusKm || 5));
    setSpecialCustomerExtraFee(sr?.customerExtraFee ?? 0);
    setSpecialRiderExtraFee(sr?.riderExtraFee ?? 0);

    // Fetch Wallet Data
    fetchMerchantWallet(selectedMerchant);

    // Fetch Menu
    fetchMenuData(selectedMerchant.id);
    // Fetch Orders & Payouts
    fetchOrdersAndPayouts(selectedMerchant.id);
    // Fetch Change Requests
    fetchChangeRequests(selectedMerchant.id);
    // Fetch Reviews
    fetchMerchantReviews(selectedMerchant.id);
    // Fetch Edit History
    fetchEditHistory(selectedMerchant.id);
    // Fetch Best Sellers
    fetchMerchantBestSellers(selectedMerchant.id);
    // Fetch Outlets / Owner PIN / Chain stats
    fetchOutletsAndOwnerData(selectedMerchant);
  }, [selectedMerchant?.id, selectedMerchant?.chainId]);

  // Keep selectedCuisineTags synced with selectedMerchant & loaded mainCategories
  useEffect(() => {
    if (!selectedMerchant) {
      setSelectedCuisineTags([]);
      return;
    }
    const groupCats =
      selectedMerchant.type === 'convenience'
        ? mainCategories.convenience
        : mainCategories.food;
    const resolved = resolveMerchantActiveCategories(
      selectedMerchant.cuisineTags,
      groupCats
    );
    setSelectedCuisineTags(resolved.matchedNames);
  }, [selectedMerchant?.id, selectedMerchant?.type, selectedMerchant?.cuisineTags, mainCategories]);

  const fetchOutletsAndOwnerData = async (shop: Merchant, allShopsList?: Merchant[]) => {
    const sourceMerchants = allShopsList || merchants;
    const ownerUid = shop.ownerUid || shop.id;

    // 1. Check Owner Outlets PIN state
    setLoadingOwnerPin(true);
    try {
      const ownerSnap = await getDoc(doc(db, 'users', ownerUid));
      if (ownerSnap.exists()) {
        const uDt = ownerSnap.data();
        setOwnerPinSet(Boolean(uDt.outletsPinHash));
      } else {
        setOwnerPinSet(false);
      }
    } catch {
      setOwnerPinSet(false);
    } finally {
      setLoadingOwnerPin(false);
    }

    // 2. Gather outlets in chain
    const targetOutlets = shop.chainId
      ? sourceMerchants.filter((m) => m.chainId === shop.chainId)
      : [shop];

    if (targetOutlets.length === 0) {
      targetOutlets.push(shop);
    }

    setLoadingOutletsStats(true);
    try {
      const todayKey = new Intl.DateTimeFormat('en-CA', { timeZone: platformTimezone || 'Asia/Manila' }).format(new Date());
      const ordersTodayMap: Record<string, number> = {};
      const totalOrdersMap: Record<string, number> = {};
      const aggregatedOrders: Order[] = [];
      const aggregatedPayouts: any[] = [];

      await Promise.all(
        targetOutlets.map(async (outlet) => {
          const [oSnap, pSnap] = await Promise.all([
            getDocs(query(collection(db, 'orders'), where('merchantId', '==', outlet.id), limit(200))),
            getDocs(query(collection(db, 'merchantPayouts'), where('merchantId', '==', outlet.id), limit(50)))
          ]);

          totalOrdersMap[outlet.id] = oSnap.size;
          let todayCount = 0;

          oSnap.forEach((d) => {
            const dt = d.data();
            const cDate = parseDate(dt.createdAt);
            if (cDate) {
              const dKey = new Intl.DateTimeFormat('en-CA', { timeZone: platformTimezone || 'Asia/Manila' }).format(cDate);
              if (dKey === todayKey) todayCount += 1;
            }
            aggregatedOrders.push({
              id: d.id,
              orderNumber: dt.orderNumber || d.id.substring(0, 8),
              serviceType: dt.serviceType,
              customerId: dt.customerId,
              customerName: dt.customerName,
              merchantId: dt.merchantId,
              merchantName: dt.merchantName || outlet.name,
              branchName: dt.branchName ?? outlet.branchName,
              branchCode: dt.branchCode ?? outlet.branchCode,
              chainId: dt.chainId ?? outlet.chainId,
              status: dt.status,
              statusHistory: dt.statusHistory || [],
              fees: dt.fees || { subtotal: 0, deliveryFee: 0, serviceFee: 0, discount: 0, total: 0 },
              paymentMethod: dt.paymentMethod,
              createdAt: dt.createdAt
            });
          });

          ordersTodayMap[outlet.id] = todayCount;

          pSnap.forEach((pd) => {
            const pdt = pd.data();
            aggregatedPayouts.push({
              id: pd.id,
              ...pdt,
              merchantName: pdt.merchantName || outlet.name,
              branchName: pdt.branchName ?? outlet.branchName,
              branchCode: pdt.branchCode ?? outlet.branchCode
            });
          });
        })
      );

      aggregatedOrders.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      aggregatedPayouts.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));

      setOutletOrdersTodayMap(ordersTodayMap);
      setOutletOrderCountMap(totalOrdersMap);
      setChainOrders(aggregatedOrders);
      setChainPayouts(aggregatedPayouts);
    } catch (err) {
      console.error('Failed to load outlets stats:', err);
    } finally {
      setLoadingOutletsStats(false);
    }
  };

  // Fetch Best Sellers stats document
  const fetchMerchantBestSellers = async (merchantId: string) => {
    try {
      setLoadingBestSellers(true);
      const snap = await getDoc(doc(db, 'merchants', merchantId, 'stats', 'bestSellers'));
      if (snap.exists()) {
        setBestSellers(snap.data() as MerchantBestSellers);
      } else {
        setBestSellers(null);
      }
    } catch (err) {
      console.warn('Failed to load merchant bestSellers:', err);
      setBestSellers(null);
    } finally {
      setLoadingBestSellers(false);
    }
  };

  // Recompute best sellers from delivered orders in last 30 days
  const recomputeBestSellersForMerchant = async (merchantId: string): Promise<MerchantBestSellers | null> => {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const qOrders = query(
      collection(db, 'orders'),
      where('merchantId', '==', merchantId),
      limit(500)
    );
    const snap = await getDocs(qOrders);

    const itemStatsMap: Record<string, { id: string; name: string; qty: number; revenue: number; categoryId?: string }> = {};
    let matchingOrdersCount = 0;

    snap.forEach((d) => {
      const ord = d.data();
      const st = (ord.status || '').toLowerCase();
      if (st !== 'delivered' && st !== 'completed') return;

      const orderDate = ord.deliveredAt?.toDate
        ? ord.deliveredAt.toDate()
        : ord.createdAt?.toDate
        ? ord.createdAt.toDate()
        : new Date(ord.createdAt);

      if (orderDate < thirtyDaysAgo) return;

      matchingOrdersCount += 1;

      if (Array.isArray(ord.items)) {
        for (const it of ord.items) {
          const key = it.id || it.name || 'Item';
          const qty = Number(it.qty) || 1;
          const price = Number(it.price) || 0;
          const rev = price * qty;

          if (!itemStatsMap[key]) {
            itemStatsMap[key] = {
              id: it.id || key,
              name: it.name || key,
              qty: 0,
              revenue: 0,
              categoryId: it.categoryId
            };
          }
          itemStatsMap[key].qty += qty;
          itemStatsMap[key].revenue += rev;
        }
      }
    });

    const sortedItems: BestSellerItem[] = Object.values(itemStatsMap).sort((a, b) => {
      if (b.qty !== a.qty) return b.qty - a.qty;
      return b.revenue - a.revenue;
    });

    const bestSellersData: MerchantBestSellers = {
      items: sortedItems,
      orderCount: matchingOrdersCount,
      last30DaysOrderCount: matchingOrdersCount,
      recomputedAt: Timestamp.now(),
      recomputedBy: adminProfile?.name || adminProfile?.email || 'Admin'
    };

    await setDoc(doc(db, 'merchants', merchantId, 'stats', 'bestSellers'), {
      ...bestSellersData,
      recomputedAt: nowTs()
    });

    return bestSellersData;
  };

  const handleRecomputeSingleBestSellers = async () => {
    if (!selectedMerchant) return;
    try {
      setRecomputingSingle(true);
      const res = await recomputeBestSellersForMerchant(selectedMerchant.id);
      setBestSellers(res);
      showSuccess(`Recomputed best sellers for ${selectedMerchant.name}: ${res?.items?.length || 0} items identified from ${res?.orderCount || 0} delivered orders.`);
    } catch (err) {
      showError(err);
    } finally {
      setRecomputingSingle(false);
    }
  };

  const handleRecomputeAllBestSellers = async () => {
    try {
      setRecomputingAll(true);
      let count = 0;
      for (const m of filteredMerchants) {
        await recomputeBestSellersForMerchant(m.id);
        count += 1;
      }
      showSuccess(`Successfully recomputed best sellers for ${count} shop(s) based on delivered orders in the last 30 days.`);
      if (selectedMerchant) {
        await fetchMerchantBestSellers(selectedMerchant.id);
      }
    } catch (err) {
      showError(err);
    } finally {
      setRecomputingAll(false);
    }
  };

  // Fetch Merchant Reviews (reviews from customers, and driver ratings from riderReviews; sort in code)
  const fetchMerchantReviews = async (merchantId: string) => {
    try {
      setLoadingMerchantReviews(true);
      setLoadingDriverReviews(true);

      const userIdsToLookup = new Set<string>();

      // 1. Customer reviews from 'reviews' where merchantId == merchantId
      const qCust = query(
        collection(db, 'reviews'),
        where('merchantId', '==', merchantId),
        limit(100)
      );
      const snapCust = await getDocs(qCust);
      const custList: Review[] = [];
      snapCust.forEach((dSnap) => {
        const dt = dSnap.data();
        custList.push({ id: dSnap.id, ...dt } as Review);
        if (dt.customerId) userIdsToLookup.add(dt.customerId);
      });
      custList.sort((a, b) => {
        const tA = parseDate(a.createdAt)?.getTime() || 0;
        const tB = parseDate(b.createdAt)?.getTime() || 0;
        return tB - tA;
      });
      setMerchantReviews(custList);

      // 2. Driver reviews of shops from 'riderReviews' where merchantId == merchantId
      const qDriver = query(
        collection(db, 'riderReviews'),
        where('merchantId', '==', merchantId),
        limit(100)
      );
      const snapDriver = await getDocs(qDriver);
      const driverList: RiderReview[] = [];
      snapDriver.forEach((dSnap) => {
        const dt = dSnap.data();
        driverList.push({ id: dSnap.id, ...dt } as RiderReview);
        if (dt.riderId) userIdsToLookup.add(dt.riderId);
      });
      driverList.sort((a, b) => {
        const tA = parseDate(a.createdAt)?.getTime() || 0;
        const tB = parseDate(b.createdAt)?.getTime() || 0;
        return tB - tA;
      });
      setDriverRiderReviews(driverList);

      // 3. User lookup for customer & driver identity
      if (userIdsToLookup.size > 0) {
        setUserDirectoryCache((prevCache) => {
          const nextCache = { ...prevCache };
          userIdsToLookup.forEach(async (uid) => {
            if (!nextCache[uid]) {
              try {
                // Try users collection
                const uDoc = await getDoc(doc(db, 'users', uid));
                if (uDoc.exists()) {
                  const uData = uDoc.data();
                  setUserDirectoryCache((curr) => ({
                    ...curr,
                    [uid]: {
                      name: uData.name,
                      email: uData.email,
                      phone: uData.phone,
                      photoUrl: uData.photoUrl
                    }
                  }));
                } else {
                  // Try riders collection
                  const rDoc = await getDoc(doc(db, 'riders', uid));
                  if (rDoc.exists()) {
                    const rData = rDoc.data();
                    setUserDirectoryCache((curr) => ({
                      ...curr,
                      [uid]: {
                        name: rData.name,
                        email: rData.email,
                        phone: rData.phone,
                        photoUrl: rData.photoUrl,
                        riderCode: rData.riderCode,
                        vehicleModel: rData.vehicleModel,
                        plate: rData.plate
                      }
                    }));
                  }
                }
              } catch (e) {
                // Ignore lookup errors
              }
            }
          });
          return nextCache;
        });
      }
    } catch (err) {
      console.error('Error fetching merchant reviews:', err);
    } finally {
      setLoadingMerchantReviews(false);
      setLoadingDriverReviews(false);
    }
  };

  // Review statistics: average, count, star distribution (based on selected reviewsTab)
  const reviewStats = useMemo(() => {
    const list = reviewsTab === 'customers' ? merchantReviews : driverRiderReviews;
    const count = list.length;
    const ratings = list
      .map((r: any) => Number(r.ratingMerchant ?? r.rating))
      .filter((n) => !isNaN(n) && n > 0);
    const avg =
      ratings.length > 0
        ? (ratings.reduce((acc, curr) => acc + curr, 0) / ratings.length).toFixed(1)
        : '0.0';
    const dist: Record<number, number> = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    ratings.forEach((val) => {
      const star = Math.min(5, Math.max(1, Math.round(val)));
      dist[star] = (dist[star] || 0) + 1;
    });
    return { count, avg, dist, totalRated: ratings.length };
  }, [merchantReviews, driverRiderReviews, reviewsTab]);

  // Fetch Merchant Wallet and linked customer
  const fetchMerchantWallet = async (merchant: Merchant) => {
    try {
      setLoadingWalletTxns(true);
      if (merchant.linkedCustomerUid) {
        setLoadingLinkedCustomer(true);
        const uSnap = await getDoc(doc(db, 'users', merchant.linkedCustomerUid));
        if (uSnap.exists()) {
          const uDt = uSnap.data();
          setLinkedCustomer({
            uid: uSnap.id,
            email: uDt.email || merchant.linkedCustomerEmail || '',
            name: uDt.name || merchant.linkedCustomerName || 'Customer',
            walletBalance: Number(uDt.walletBalance || 0)
          });
        } else {
          setLinkedCustomer(null);
        }
        setLoadingLinkedCustomer(false);
      } else {
        setLinkedCustomer(null);
      }

      const qTxn = query(
        collection(db, 'walletTransactions'),
        where('merchantId', '==', merchant.id),
        limit(100)
      );
      const snap = await getDocs(qTxn);
      const list: WalletTransaction[] = [];
      snap.forEach((d) => {
        const dt = d.data();
        list.push({
          id: d.id,
          merchantId: dt.merchantId,
          customerId: dt.customerId,
          type: dt.type || 'credit',
          amount: Number(dt.amount || 0),
          note: dt.note || '',
          adminId: dt.adminId || '',
          adminName: dt.adminName || '',
          balanceAfter: Number(dt.balanceAfter || 0),
          createdAt: dt.createdAt
        });
      });
      list.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      setMerchantWalletTxns(list);
    } catch (err) {
      console.error('Failed to load merchant wallet transactions:', err);
    } finally {
      setLoadingWalletTxns(false);
    }
  };

  // 1. Add Cash to Merchant Wallet (In One Transaction)
  const handleAddCash = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMerchant || cashInAmount <= 0) {
      showError('Please enter a valid cash amount.');
      return;
    }

    try {
      setAddingCash(true);
      const isLinked = Boolean(selectedMerchant.linkedCustomerUid);
      const now = nowTs();
      const txnRef = doc(collection(db, 'walletTransactions'));
      const adminId = adminProfile?.uid || 'admin';
      const adminName = adminProfile?.name || 'Administrator';
      const note = cashInNote.trim() || `Cash added by admin (${adminName})`;
      let balanceAfter = 0;

      await runTransaction(db, async (t) => {
        if (isLinked) {
          const custRef = doc(db, 'users', selectedMerchant.linkedCustomerUid!);
          const cSnap = await t.get(custRef);
          if (!cSnap.exists()) throw new Error('Linked customer account not found.');
          const currentBal = Number(cSnap.data().walletBalance || 0);
          balanceAfter = currentBal + cashInAmount;

          t.update(custRef, {
            walletBalance: balanceAfter,
            updatedAt: now
          });

          t.set(txnRef, {
            merchantId: selectedMerchant.id,
            customerId: selectedMerchant.linkedCustomerUid,
            type: 'credit',
            amount: cashInAmount,
            note,
            adminId,
            adminName,
            balanceAfter,
            createdAt: now
          });
        } else {
          const mRef = doc(db, 'merchants', selectedMerchant.id);
          const mSnap = await t.get(mRef);
          if (!mSnap.exists()) throw new Error('Merchant record not found.');
          const currentBal = Number(mSnap.data().walletBalance || 0);
          balanceAfter = currentBal + cashInAmount;

          t.update(mRef, {
            walletBalance: balanceAfter,
            updatedAt: now
          });

          t.set(txnRef, {
            merchantId: selectedMerchant.id,
            type: 'credit',
            amount: cashInAmount,
            note,
            adminId,
            adminName,
            balanceAfter,
            createdAt: now
          });
        }
      });

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'ADD_MERCHANT_WALLET_CASH',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Added ₱${cashInAmount.toFixed(2)} to ${
          isLinked ? `shared customer wallet (${selectedMerchant.linkedCustomerEmail})` : 'merchant wallet'
        }. New balance: ₱${balanceAfter.toFixed(2)}`
      });

      showSuccess(`Successfully added ₱${cashInAmount.toFixed(2)}.`);
      setCashInAmount(0);
      setCashInNote('');
      setCashInModalOpen(false);

      if (isLinked) {
        setLinkedCustomer((prev) => prev ? { ...prev, walletBalance: balanceAfter } : null);
      } else {
        setSelectedMerchant((prev) => prev ? { ...prev, walletBalance: balanceAfter } : null);
        setMerchants((prev) => prev.map((m) => m.id === selectedMerchant.id ? { ...m, walletBalance: balanceAfter } : m));
      }
      fetchMerchantWallet(selectedMerchant);
    } catch (err: any) {
      showError(err);
    } finally {
      setAddingCash(false);
    }
  };

  // 2. Adjust / Deduct Merchant Wallet Balance (In One Transaction)
  const handleAdjustBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMerchant || adjustAmount <= 0) {
      showError('Please enter a valid adjustment amount.');
      return;
    }
    if (!adjustReason.trim()) {
      showError('Please provide a reason for this adjustment.');
      return;
    }

    try {
      setSubmittingAdjust(true);
      const isLinked = Boolean(selectedMerchant.linkedCustomerUid);
      const now = nowTs();
      const txnRef = doc(collection(db, 'walletTransactions'));
      const adminId = adminProfile?.uid || 'admin';
      const adminName = adminProfile?.name || 'Administrator';
      const isDeduct = adjustType === 'deduct';
      const effectiveAmount = isDeduct ? -adjustAmount : adjustAmount;
      let balanceAfter = 0;

      await runTransaction(db, async (t) => {
        if (isLinked) {
          const custRef = doc(db, 'users', selectedMerchant.linkedCustomerUid!);
          const cSnap = await t.get(custRef);
          if (!cSnap.exists()) throw new Error('Linked customer account not found.');
          const currentBal = Number(cSnap.data().walletBalance || 0);
          balanceAfter = currentBal + effectiveAmount;

          t.update(custRef, {
            walletBalance: balanceAfter,
            updatedAt: now
          });

          t.set(txnRef, {
            merchantId: selectedMerchant.id,
            customerId: selectedMerchant.linkedCustomerUid,
            type: isDeduct ? 'debit' : 'adjust',
            amount: adjustAmount,
            note: `${isDeduct ? 'Deducted / adjusted' : 'Adjusted'} by admin (${adminName}): ${adjustReason.trim()}`,
            adminId,
            adminName,
            balanceAfter,
            createdAt: now
          });
        } else {
          const mRef = doc(db, 'merchants', selectedMerchant.id);
          const mSnap = await t.get(mRef);
          if (!mSnap.exists()) throw new Error('Merchant record not found.');
          const currentBal = Number(mSnap.data().walletBalance || 0);
          balanceAfter = currentBal + effectiveAmount;

          t.update(mRef, {
            walletBalance: balanceAfter,
            updatedAt: now
          });

          t.set(txnRef, {
            merchantId: selectedMerchant.id,
            type: isDeduct ? 'debit' : 'adjust',
            amount: adjustAmount,
            note: `${isDeduct ? 'Deducted / adjusted' : 'Adjusted'} by admin (${adminName}): ${adjustReason.trim()}`,
            adminId,
            adminName,
            balanceAfter,
            createdAt: now
          });
        }
      });

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'ADJUST_MERCHANT_WALLET',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        reason: adjustReason.trim(),
        details: `${isDeduct ? 'Deducted' : 'Added'} ₱${adjustAmount.toFixed(2)} on ${
          isLinked ? `shared customer wallet (${selectedMerchant.linkedCustomerEmail})` : 'merchant wallet'
        }. Balance after: ₱${balanceAfter.toFixed(2)}`
      });

      showSuccess(`Wallet balance adjusted by ₱${effectiveAmount.toFixed(2)}.`);
      setAdjustAmount(0);
      setAdjustReason('');
      setAdjustModalOpen(false);

      if (isLinked) {
        setLinkedCustomer((prev) => prev ? { ...prev, walletBalance: balanceAfter } : null);
      } else {
        setSelectedMerchant((prev) => prev ? { ...prev, walletBalance: balanceAfter } : null);
        setMerchants((prev) => prev.map((m) => m.id === selectedMerchant.id ? { ...m, walletBalance: balanceAfter } : m));
      }
      fetchMerchantWallet(selectedMerchant);
    } catch (err: any) {
      showError(err);
    } finally {
      setSubmittingAdjust(false);
    }
  };

  // 3. Open Link Customer Modal & fetch customers
  const handleOpenLinkModal = async () => {
    setLinkModalOpen(true);
    setCustomerSearchQuery('');
    setSelectedCandidateCustomer(null);
    try {
      setLoadingCustomers(true);
      const qCust = query(collection(db, 'users'), where('role', '==', 'customer'), limit(150));
      const snap = await getDocs(qCust);
      const list: any[] = [];
      snap.forEach((d) => {
        const dt = d.data();
        list.push({
          uid: d.id,
          email: dt.email || '',
          name: dt.name || 'Customer',
          phone: dt.phone || '',
          walletBalance: Number(dt.walletBalance || 0),
          status: dt.status || 'active'
        });
      });
      list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
      setAllCustomers(list);
    } catch (err) {
      showError('Failed to load registered customers.');
    } finally {
      setLoadingCustomers(false);
    }
  };

  // 4. Confirm Link Customer in ONE Transaction
  const handleConfirmLink = async () => {
    if (!selectedMerchant || !selectedCandidateCustomer) return;
    try {
      setLinking(true);

      // Validate customer exists and has role customer
      const custDocRef = doc(db, 'users', selectedCandidateCustomer.uid);
      const custDocSnap = await getDoc(custDocRef);
      if (!custDocSnap.exists()) {
        throw new Error('Customer account does not exist.');
      }
      const custData = custDocSnap.data();
      if ((custData.role || '').toLowerCase() !== 'customer') {
        throw new Error(`Customer must have role "customer", found "${custData.role}".`);
      }

      // Validate not linked to another merchant
      const qCheck = query(
        collection(db, 'merchants'),
        where('linkedCustomerUid', '==', selectedCandidateCustomer.uid)
      );
      const checkSnap = await getDocs(qCheck);
      const otherLinked = checkSnap.docs.filter((d) => d.id !== selectedMerchant.id);
      if (otherLinked.length > 0) {
        const otherData = otherLinked[0].data();
        throw new Error(
          `Customer ${selectedCandidateCustomer.email} is already linked to merchant "${otherData.name || otherLinked[0].id}". A customer account cannot be linked to multiple merchants.`
        );
      }

      const mRef = doc(db, 'merchants', selectedMerchant.id);
      const now = nowTs();
      const localNow = Timestamp.now();
      const txnRef = doc(collection(db, 'walletTransactions'));
      const adminId = adminProfile?.uid || 'admin';
      const adminName = adminProfile?.name || 'Administrator';
      let merchantBal = 0;
      let custBal = 0;
      let mergedBal = 0;

      await runTransaction(db, async (t) => {
        const mSnap = await t.get(mRef);
        if (!mSnap.exists()) throw new Error('Merchant record not found.');
        const cSnap = await t.get(custDocRef);
        if (!cSnap.exists()) throw new Error('Customer record not found.');

        merchantBal = Number(mSnap.data().walletBalance || 0);
        custBal = Number(cSnap.data().walletBalance || 0);
        mergedBal = custBal + merchantBal;

        t.update(mRef, {
          linkedCustomerUid: selectedCandidateCustomer.uid,
          linkedCustomerEmail: selectedCandidateCustomer.email,
          linkedCustomerName: selectedCandidateCustomer.name,
          linkedAt: now,
          walletBalance: 0,
          updatedAt: now
        });

        t.update(custDocRef, {
          walletBalance: mergedBal,
          updatedAt: now
        });

        t.set(txnRef, {
          merchantId: selectedMerchant.id,
          customerId: selectedCandidateCustomer.uid,
          type: 'merge',
          amount: merchantBal,
          note: `Merged merchant wallet (₱${merchantBal.toFixed(2)}) into customer account ${selectedCandidateCustomer.email}`,
          adminId,
          adminName,
          balanceAfter: mergedBal,
          createdAt: now
        });
      });

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'LINK_MERCHANT_WALLET',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Linked merchant to customer ${selectedCandidateCustomer.email}. Merged balance ₱${merchantBal.toFixed(2)} into customer wallet (new shared balance: ₱${mergedBal.toFixed(2)}).`
      });

      showSuccess(`Merchant successfully linked to customer ${selectedCandidateCustomer.email}!`);
      setConfirmLinkModalOpen(false);
      setLinkModalOpen(false);

      const updatedMerchant: Merchant = {
        ...selectedMerchant,
        linkedCustomerUid: selectedCandidateCustomer.uid,
        linkedCustomerEmail: selectedCandidateCustomer.email,
        linkedCustomerName: selectedCandidateCustomer.name,
        linkedAt: localNow,
        walletBalance: 0
      };
      setSelectedMerchant(updatedMerchant);
      setMerchants((prev) => prev.map((m) => m.id === selectedMerchant.id ? updatedMerchant : m));
      fetchMerchantWallet(updatedMerchant);
    } catch (err: any) {
      showError(err);
    } finally {
      setLinking(false);
    }
  };

  // 5. Unlink Customer Shared Wallet (Requires reason)
  const handleUnlinkCustomer = async () => {
    if (!selectedMerchant || !unlinkReason.trim()) {
      showError('Please provide a reason for unlinking.');
      return;
    }
    try {
      setUnlinking(true);
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      const adminId = adminProfile?.uid || 'admin';
      const adminName = adminProfile?.name || 'Administrator';
      const prevEmail = selectedMerchant.linkedCustomerEmail;

      await updateDoc(mRef, {
        linkedCustomerUid: null,
        linkedCustomerEmail: null,
        linkedCustomerName: null,
        linkedAt: null,
        updatedAt: nowTs()
      });

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'UNLINK_MERCHANT_WALLET',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        reason: unlinkReason.trim(),
        details: `Unlinked shared wallet customer account ${prevEmail}. Reason: ${unlinkReason.trim()}`
      });

      showSuccess('Merchant shared wallet unlinked successfully.');
      setUnlinkModalOpen(false);
      setUnlinkReason('');

      const updatedMerchant: Merchant = {
        ...selectedMerchant,
        linkedCustomerUid: null,
        linkedCustomerEmail: null,
        linkedCustomerName: null,
        linkedAt: null
      };
      setSelectedMerchant(updatedMerchant);
      setMerchants((prev) => prev.map((m) => m.id === selectedMerchant.id ? updatedMerchant : m));
      setLinkedCustomer(null);
      fetchMerchantWallet(updatedMerchant);
    } catch (err: any) {
      showError(err);
    } finally {
      setUnlinking(false);
    }
  };

  // 6. Save Operating Hours & AutoSchedule
  const handleSaveOperatingHours = async () => {
    if (!selectedMerchant) return;
    try {
      setSavingHours(true);
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      await updateDoc(mRef, {
        hours: merchantHours,
        autoSchedule: Boolean(merchantAutoSchedule),
        updatedAt: nowTs()
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_MERCHANT_HOURS',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Updated operating hours & autoSchedule (${merchantAutoSchedule ? 'ON' : 'OFF'}) for ${selectedMerchant.name}`
      });

      showSuccess('Operating hours and autoSchedule schedule saved.');
      setSelectedMerchant((prev) => prev ? { ...prev, hours: merchantHours, autoSchedule: merchantAutoSchedule } : null);
      setMerchants((prev) => prev.map((m) => m.id === selectedMerchant.id ? { ...m, hours: merchantHours, autoSchedule: merchantAutoSchedule } : m));
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingHours(false);
    }
  };

  // Save Special Radius for Merchant
  const handleConfirmSaveSpecialRadius = async (reason?: string) => {
    if (!selectedMerchant) return;
    try {
      setSavingSpecialRadius(true);
      const radKm = Math.max(0.5, Number(specialRadiusKm) || globalDispatchRadiusKm || 5);
      const custExtra = Math.max(0, Number(specialCustomerExtraFee) || 0);
      const riderExtra = Math.max(0, Number(specialRiderExtraFee) || 0);

      const specialRadiusData: MerchantSpecialRadius = {
        enabled: specialRadiusEnabled,
        radiusKm: radKm,
        customerExtraFee: custExtra,
        riderExtraFee: riderExtra,
        updatedAt: Timestamp.now(),
        updatedBy: adminProfile?.uid || 'admin'
      };

      const mRef = doc(db, 'merchants', selectedMerchant.id);
      await updateDoc(mRef, {
        specialRadius: {
          ...specialRadiusData,
          updatedAt: nowTs()
        }
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'UPDATE_MERCHANT_SPECIAL_RADIUS',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        reason: reason || undefined,
        details: `Updated special radius for "${selectedMerchant.name}". Enabled: ${specialRadiusEnabled}, Radius: ${radKm}km (global: ${globalDispatchRadiusKm}km), Customer extra: +₱${custExtra}, Rider extra: +₱${riderExtra}`
      });

      setSelectedMerchant((prev) =>
        prev ? { ...prev, specialRadius: specialRadiusData } : null
      );
      setMerchants((prev) =>
        prev.map((m) =>
          m.id === selectedMerchant.id ? { ...m, specialRadius: specialRadiusData } : m
        )
      );

      showSuccess(`Special radius settings for "${selectedMerchant.name}" saved.`);
      setConfirmSaveSpecialRadiusModalOpen(false);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingSpecialRadius(false);
    }
  };

  // Save Merchant Radius (All Merchants) -> settings/dispatch.searchRadiusKm
  const handleSaveGlobalMerchantRadius = async () => {
    try {
      setSavingGlobalRadius(true);
      const val = Math.max(0.5, Number(globalSearchRadiusInput) || 5);
      await setDoc(
        doc(db, 'settings', 'dispatch'),
        {
          searchRadiusKm: val,
          updatedAt: nowTs(),
          updatedBy: adminProfile?.uid || 'admin'
        },
        { merge: true }
      );

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'UPDATE_MERCHANT_SEARCH_RADIUS',
        entityType: 'settings',
        entityId: 'dispatch',
        details: `Updated global merchant search radius to ${val} km`
      });

      setGlobalDispatchRadiusKm(val);
      setConfirmGlobalRadiusModalOpen(false);
      showSuccess(`Merchant radius updated to ${val} km.`);
    } catch (err) {
      showError(err);
    } finally {
      setSavingGlobalRadius(false);
    }
  };

  // Fetch Menu Categories, Subcategories & Items
  const fetchMenuData = async (merchantId: string) => {
    try {
      setLoadingMenu(true);
      // Categories (Platform Catalog Categories)
      const catRef = collection(db, 'merchants', merchantId, 'categories');
      const catSnap = await getDocs(catRef);
      const catList: MenuCategory[] = [];
      catSnap.forEach((d) => catList.push({ id: d.id, ...d.data() } as MenuCategory));
      setCategories(catList);

      // Subcategories (Category Classes: merchants/{id}/subcategories)
      const subRef = collection(db, 'merchants', merchantId, 'subcategories');
      const subSnap = await getDocs(subRef);
      const subList: Subcategory[] = [];
      subSnap.forEach((d) => {
        const dt = d.data();
        subList.push({
          id: d.id,
          name: dt.name || '',
          sortOrder: typeof dt.sortOrder === 'number' ? dt.sortOrder : 0,
          createdAt: dt.createdAt,
          updatedAt: dt.updatedAt
        });
      });
      subList.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      setSubcategories(subList);

      // Menus & Schedules: merchants/{id}/menus
      const menusRef = collection(db, 'merchants', merchantId, 'menus');
      const menusSnap = await getDocs(menusRef);
      const menusList: MerchantMenu[] = [];
      menusSnap.forEach((d) => {
        const dt = d.data();
        menusList.push({
          id: d.id,
          name: dt.name || 'Menu',
          active: dt.active !== false,
          sortOrder: typeof dt.sortOrder === 'number' ? dt.sortOrder : 0,
          schedule: dt.schedule
            ? {
                days: Array.isArray(dt.schedule.days) ? dt.schedule.days : [0, 1, 2, 3, 4, 5, 6],
                start: dt.schedule.start || '08:00',
                end: dt.schedule.end || '22:00'
              }
            : null,
          createdAt: dt.createdAt,
          updatedAt: dt.updatedAt
        });
      });
      menusList.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
      setMenus(menusList);

      // Items
      const itemsRef = collection(db, 'merchants', merchantId, 'items');
      const itemsSnap = await getDocs(itemsRef);
      const itemsList: MenuItem[] = [];
      itemsSnap.forEach((d) => {
        const dt = d.data();
        const hasSetsVal = Boolean(dt.hasSets || (dt.sets && dt.sets.length > 0));
        itemsList.push({
          id: d.id,
          category: dt.category,
          categoryId: dt.categoryId,
          subcategoryId: dt.subcategoryId || null,
          subcategoryName: dt.subcategoryName || null,
          customName: dt.customName || null,
          itemSize: dt.itemSize || null,
          availability: dt.availability ? {
            days: Array.isArray(dt.availability.days)
              ? dt.availability.days.map((d: any) => (typeof d === 'string' ? d.toLowerCase().trim() : Number(d)))
              : [1, 2, 3, 4, 5, 6, 0],
            start: dt.availability.start || '00:00',
            end: dt.availability.end || '23:59',
            dateFrom: dt.availability.dateFrom || null,
            dateTo: dt.availability.dateTo || null
          } : null,
          menuIds: Array.isArray(dt.menuIds) ? dt.menuIds : [],
          name: dt.name || 'Item',
          price: Number(dt.price) || 0,
          priceMax: typeof dt.priceMax === 'number' ? dt.priceMax : undefined,
          stockCount: typeof dt.stockCount === 'number' ? dt.stockCount : undefined,
          inStock: typeof dt.inStock === 'boolean' ? dt.inStock : undefined,
          salePrice: typeof dt.salePrice === 'number' ? dt.salePrice : undefined,
          saleStartsAt: dt.saleStartsAt ?? null,
          saleEndsAt: dt.saleEndsAt ?? null,
          saleActive: typeof dt.saleActive === 'boolean' ? dt.saleActive : undefined,
          variationsEnabled: Boolean(dt.variationsEnabled),
          variations: Array.isArray(dt.variations) ? (dt.variations as ItemVariation[]) : [],
          variants: Array.isArray(dt.variants) ? (dt.variants as ItemVariant[]) : [],
          description: dt.description || '',
          imageUrl: dt.imageUrl || '',
          available: dt.available !== false,
          hasSets: hasSetsVal,
          sets: (dt.sets || []).map((s: any, idx: number) => {
            const resolvedName =
              (typeof s.name === 'string' && s.name.trim())
                ? s.name.trim()
                : (typeof s.customName === 'string' && s.customName.trim())
                ? s.customName.trim()
                : (typeof s.subcategoryName === 'string' && s.subcategoryName.trim())
                ? s.subcategoryName.trim()
                : (s.name || '');
            return {
              id: s.id || `set_${idx}`,
              name: resolvedName,
              customName: typeof s.customName === 'string' ? s.customName : (resolvedName || null),
              subcategoryId: s.subcategoryId || null,
              subcategoryName: s.subcategoryName || null,
              required: Boolean(s.required),
              minSelect: typeof s.minSelect === 'number' ? s.minSelect : (s.required ? 1 : 0),
              maxSelect: Math.max(1, Number(s.maxSelect) || 1),
              sortOrder: typeof s.sortOrder === 'number' ? s.sortOrder : idx,
              choices: s.choices || []
            };
          }),
          createdAt: dt.createdAt,
          updatedAt: dt.updatedAt
        });
      });
      setMenuItems(itemsList);
    } catch (err) {
      console.error('Failed to load menu:', err);
    } finally {
      setLoadingMenu(false);
    }
  };

  // Fetch Orders and Payouts
  const fetchOrdersAndPayouts = async (merchantId: string) => {
    try {
      const q = query(collection(db, 'orders'), where('merchantId', '==', merchantId), limit(200));
      const snap = await getDocs(q);
      const ords: Order[] = [];
      snap.forEach((d) => {
        const dt = d.data();
        ords.push({
          id: d.id,
          orderNumber: dt.orderNumber || d.id.substring(0, 8),
          serviceType: dt.serviceType,
          customerId: dt.customerId,
          customerName: dt.customerName,
          merchantId: dt.merchantId,
          merchantName: dt.merchantName,
          status: dt.status,
          statusHistory: dt.statusHistory || [],
          fees: dt.fees || { subtotal: 0, deliveryFee: 0, serviceFee: 0, discount: 0, total: 0 },
          paymentMethod: dt.paymentMethod,
          createdAt: dt.createdAt
        });
      });
      ords.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      setMerchantOrders(ords);

      // Payouts from merchantPayouts collection
      const pRef = collection(db, 'merchantPayouts');
      const pSnap = await getDocs(query(pRef, where('merchantId', '==', merchantId), limit(50)));
      const pList: any[] = [];
      pSnap.forEach((d) => pList.push({ id: d.id, ...d.data() }));
      pList.sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
      setPayouts(pList);
    } catch (err) {
      console.error('Failed to load orders/payouts:', err);
    }
  };

  // Fetch Change Requests
  const fetchChangeRequests = async (merchantId: string) => {
    try {
      const q = query(collection(db, 'changeRequests'), where('merchantId', '==', merchantId), limit(50));
      const snap = await getDocs(q);
      const list: ChangeRequest[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as ChangeRequest));
      setChangeRequests(list);
    } catch (err) {
      console.error('Failed to load change requests:', err);
    }
  };

  // Fetch Edit History
  const fetchEditHistory = async (merchantId: string) => {
    try {
      const q = query(collection(db, 'editHistory'), where('entityId', '==', merchantId), limit(50));
      const snap = await getDocs(q);
      const list: EditHistoryEntry[] = [];
      snap.forEach((d) => list.push({ id: d.id, ...d.data() } as EditHistoryEntry));
      list.sort((a, b) => (b.at?.seconds || 0) - (a.at?.seconds || 0));
      setEditHistory(list);
    } catch (err) {
      console.error('Failed to load edit history:', err);
    }
  };

  // Location Tab Leaflet Map with draggable marker & Nominatim search
  useEffect(() => {
    if (activeTab !== 'location' || !selectedMerchant || !locationMapRef.current) return;

    if (mapInstanceRef.current) {
      mapInstanceRef.current.remove();
      mapInstanceRef.current = null;
    }

    const lat = locLat || 9.7392;
    const lng = locLng || 118.7353;

    const map = L.map(locationMapRef.current, {
      center: [lat, lng],
      zoom: 15,
      zoomControl: false
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap'
    }).addTo(map);

    const marker = L.marker([lat, lng], { draggable: true }).addTo(map);
    marker.on('dragend', () => {
      const pos = marker.getLatLng();
      setLocLat(pos.lat);
      setLocLng(pos.lng);
      setPinAddressDirty(true);
    });

    markerRef.current = marker;
    mapInstanceRef.current = map;

    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [activeTab, selectedMerchant]);

  // Nominatim Search (countrycodes=ph, addressdetails=1)
  const handleNominatimSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nominatimSearch.trim()) return;
    try {
      setSearchingNominatim(true);
      const res = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&addressdetails=1&countrycodes=ph&q=${encodeURIComponent(
          nominatimSearch.trim()
        )}`
      );
      const data = await res.json();
      setNominatimResults(data || []);
    } catch (err) {
      showError('Failed to search address on OpenStreetMap');
    } finally {
      setSearchingNominatim(false);
    }
  };

  const selectNominatimResult = (res: any) => {
    const lat = parseFloat(res.lat);
    const lng = parseFloat(res.lon);
    const formattedAddress = formatGeocoderAddress(res);
    setLocLat(lat);
    setLocLng(lng);
    setLocAddress(formattedAddress);
    setPinAddressDirty(false);
    setAddressManuallyEdited(false);
    setNominatimResults([]);

    if (mapInstanceRef.current && markerRef.current) {
      mapInstanceRef.current.flyTo([lat, lng], 16);
      markerRef.current.setLatLng([lat, lng]);
    }
  };

  const handleRebuildAddressFromPin = async () => {
    if (!Number.isFinite(locLat) || !Number.isFinite(locLng)) {
      showError('Invalid pin coordinates.');
      return;
    }
    try {
      setRebuildingAddress(true);
      const formatted = await reverseGeocodePin(locLat, locLng);
      if (!formatted) {
        showError('No address details found for these coordinates.');
        return;
      }
      setLocAddress(formatted);
      setPinAddressDirty(false);
      setAddressManuallyEdited(false);
      showSuccess('Address rebuilt from pin coordinates.');
    } catch (err: any) {
      showError(err?.message || 'Failed to rebuild address from pin.');
    } finally {
      setRebuildingAddress(false);
    }
  };

  // Save Location
  const handleSaveLocation = async () => {
    if (!selectedMerchant) return;
    try {
      setSavingLocation(true);
      let finalAddress = locAddress.trim();
      if (!finalAddress || (pinAddressDirty && !addressManuallyEdited)) {
        try {
          const reversed = await reverseGeocodePin(locLat, locLng);
          if (reversed) {
            finalAddress = reversed;
            setLocAddress(reversed);
          }
        } catch (geoErr) {
          console.warn('Reverse geocode fallback during Save Store Pin failed:', geoErr);
        }
      }

      const mRef = doc(db, 'merchants', selectedMerchant.id);
      await updateDoc(mRef, {
        address: finalAddress,
        lat: locLat,
        lng: locLng,
        updatedAt: nowTs()
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'UPDATE_MERCHANT_LOCATION',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Updated coordinates to [${locLat}, ${locLng}], Address: ${finalAddress}`
      });

      showSuccess('Store location updated.');
      setPinAddressDirty(false);
      setAddressManuallyEdited(false);
      setSelectedMerchant((prev) =>
        prev ? { ...prev, address: finalAddress, lat: locLat, lng: locLng } : null
      );
      setMerchants((prev) =>
        prev.map((m) =>
          m.id === selectedMerchant.id
            ? { ...m, address: finalAddress, lat: locLat, lng: locLng }
            : m
        )
      );
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingLocation(false);
    }
  };

  // Allow merchant to change location now (clears cooldown)
  const handleResetLocationCooldown = async () => {
    if (!selectedMerchant) return;
    try {
      setResettingLocationCooldown(true);
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      await updateDoc(mRef, {
        locationChangedAt: null,
        updatedAt: nowTs()
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'ALLOW_MERCHANT_LOCATION_CHANGE',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Reset 30-day merchant location cooldown for ${selectedMerchant.name}`
      });

      setSelectedMerchant((prev) => (prev ? { ...prev, locationChangedAt: null } : null));
      showSuccess('Merchant is now allowed to change location immediately.');
    } catch (err: any) {
      showError(err);
    } finally {
      setResettingLocationCooldown(false);
    }
  };

  // Fix text-saved merchant cityId to matching city document id
  const handleFixMerchantCity = async (targetCity?: City | null) => {
    if (!selectedMerchant) return;
    const matched = targetCity || findMatchingCity(selectedMerchant.cityId, cities);
    if (!matched) {
      showError(
        `No matching city found for "${selectedMerchant.cityId || ''}". Please pick a city from the dropdown and save.`
      );
      return;
    }

    try {
      setFixingCity(true);
      const now = nowTs();
      await updateDoc(doc(db, 'merchants', selectedMerchant.id), {
        cityId: matched.id,
        updatedAt: now
      });

      await logEditHistory({
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        field: 'cityId',
        oldValue: selectedMerchant.cityId || '',
        newValue: matched.id,
        editedBy: adminProfile?.uid || 'admin',
        editedByName: adminProfile?.name || 'Administrator'
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'FIX_MERCHANT_CITY',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Fixed merchant cityId from "${selectedMerchant.cityId || ''}" to "${matched.id}" (${matched.name})`
      });

      setEditCityId(matched.id);
      setSelectedMerchant((prev) => (prev ? { ...prev, cityId: matched.id } : null));
      setMerchants((prev) =>
        prev.map((m) => (m.id === selectedMerchant.id ? { ...m, cityId: matched.id } : m))
      );
      showSuccess(`City fixed to ${matched.name} (${matched.id}).`);
    } catch (err: any) {
      showError(err);
    } finally {
      setFixingCity(false);
    }
  };

  // Save Details
  const handleSaveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMerchant) return;
    try {
      setSavingDetails(true);
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      const groupCats =
        selectedMerchant.type === 'convenience'
          ? mainCategories.convenience
          : mainCategories.food;
      const activeTagNames = new Set(
        groupCats.filter((c) => c.active !== false).map((c) => c.name)
      );
      const cleanedCuisineTags = Array.from(
        new Set(selectedCuisineTags.filter((tag) => activeTagNames.has(tag)))
      );

      const trimmedComm = commissionRateInput.trim();
      const isUsingDefault = useDefaultCommission || trimmedComm === '';
      let parsedComm: number | null = null;
      if (!isUsingDefault) {
        const num = Number(trimmedComm);
        if (!Number.isFinite(num) || num < 0 || num > 100) {
          showError('Commission fee (%) must be a number between 0 and 100.');
          setSavingDetails(false);
          return;
        }
        parsedComm = num;
      }

      const updates: Record<string, any> = {
        name: shopName.trim(),
        ownerName: ownerName.trim(),
        phone: phone.trim(),
        email: email.trim(),
        cityId: editCityId.trim(),
        description: description.trim(),
        logoUrl: logoUrl.trim(),
        cuisineTags: cleanedCuisineTags,
        commissionRate: isUsingDefault ? deleteField() : parsedComm,
        updatedAt: nowTs()
      };

      await updateDoc(mRef, updates);

      // Track edit history
      const old = selectedMerchant;
      for (const key of ['name', 'ownerName', 'phone', 'email', 'cityId'] as const) {
        if ((old[key] as any) !== (updates[key] as any)) {
          await logEditHistory({
            entityType: 'merchant',
            entityId: selectedMerchant.id,
            field: key,
            oldValue: old[key],
            newValue: updates[key],
            editedBy: adminProfile?.uid || 'admin',
            editedByName: adminProfile?.name || 'Administrator'
          });
        }
      }
      const oldCommVal = typeof old.commissionRate === 'number' ? old.commissionRate : null;
      if (oldCommVal !== parsedComm) {
        await logEditHistory({
          entityType: 'merchant',
          entityId: selectedMerchant.id,
          field: 'commissionRate',
          oldValue: oldCommVal ?? `Default (${defaultMerchantCommission}%)`,
          newValue: parsedComm ?? `Default (${defaultMerchantCommission}%)`,
          editedBy: adminProfile?.uid || 'admin',
          editedByName: adminProfile?.name || 'Administrator'
        });
      }
      if (JSON.stringify(old.cuisineTags || []) !== JSON.stringify(cleanedCuisineTags)) {
        await logEditHistory({
          entityType: 'merchant',
          entityId: selectedMerchant.id,
          field: 'cuisineTags',
          oldValue: (old.cuisineTags || []).join(', '),
          newValue: cleanedCuisineTags.join(', '),
          editedBy: adminProfile?.uid || 'admin',
          editedByName: adminProfile?.name || 'Administrator'
        });
      }

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'EDIT_MERCHANT_DETAILS',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Updated details for store ${shopName} (commission: ${parsedComm === null ? `default ${defaultMerchantCommission}%` : `${parsedComm}%`})`
      });

      const localUpdates = {
        ...updates,
        commissionRate: parsedComm,
        updatedAt: Timestamp.now()
      };
      setUseDefaultCommission(parsedComm === null);
      setCommissionRateInput(parsedComm === null ? '' : String(parsedComm));
      showSuccess('Merchant details saved.');
      setSelectedMerchant((prev) => (prev ? { ...prev, ...localUpdates } : null));
      setMerchants((prev) =>
        prev.map((m) => (m.id === selectedMerchant.id ? { ...m, ...localUpdates } : m))
      );
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingDetails(false);
    }
  };

  // Suspend / Restore Merchant
  const handleToggleSuspend = async () => {
    if (!selectedMerchant) return;
    try {
      const isSuspended = selectedMerchant.status === 'suspended';
      const newStatus = isSuspended ? 'active' : 'suspended';

      const batch = writeBatch(db);
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      batch.update(mRef, {
        status: newStatus,
        isOpen: isSuspended ? selectedMerchant.isOpen : false,
        updatedAt: nowTs()
      });

      const ownerUid = selectedMerchant.ownerUid || selectedMerchant.id;
      if (ownerUid) {
        if (newStatus === 'active') {
          batch.update(doc(db, 'users', ownerUid), { status: 'active' });
        } else {
          // Only suspend owner login account if no other active outlets remain for this owner
          const otherActiveOutlets = merchants.some(
            (m) => m.id !== selectedMerchant.id && (m.ownerUid || m.id) === ownerUid && m.status !== 'suspended'
          );
          if (!otherActiveOutlets) {
            batch.update(doc(db, 'users', ownerUid), { status: 'suspended' });
          }
        }
      }

      await batch.commit();

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: isSuspended ? 'RESTORE_MERCHANT' : 'SUSPEND_MERCHANT',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `${isSuspended ? 'Restored' : 'Suspended'} merchant ${formatShopDisplayName(selectedMerchant, true)}`
      });

      showSuccess(`Merchant marked as ${newStatus}.`);
      setSelectedMerchant((prev) =>
        prev
          ? {
              ...prev,
              status: newStatus,
              isOpen: isSuspended ? prev.isOpen : false
            }
          : null
      );
      setMerchants((prev) =>
        prev.map((m) =>
          m.id === selectedMerchant.id
            ? {
                ...m,
                status: newStatus,
                isOpen: isSuspended ? m.isOpen : false
              }
            : m
        )
      );
    } catch (err: any) {
      showError(err);
    }
  };

  // Reset Outlets PIN on users/{ownerUid}
  const handleResetOutletsPin = async () => {
    if (!selectedMerchant) return;
    const ownerUid = selectedMerchant.ownerUid || selectedMerchant.id;
    try {
      setResettingPin(true);
      await updateDoc(doc(db, 'users', ownerUid), {
        outletsPinHash: deleteField(),
        outletsPinSalt: deleteField(),
        updatedAt: nowTs()
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email,
        action: 'RESET_OUTLETS_PIN',
        entityType: 'user',
        entityId: ownerUid,
        details: `Reset Outlets PIN for owner ${selectedMerchant.ownerName || ownerUid} (${formatShopDisplayName(selectedMerchant, true)})`
      });

      setOwnerPinSet(false);
      setConfirmResetPinOpen(false);
      showSuccess('Outlets PIN cleared. The owner can set a new PIN in the Merchant app.');
    } catch (err: any) {
      showError(err);
    } finally {
      setResettingPin(false);
    }
  };

  // Deactivate / Activate specific outlet
  const handleToggleDeactivateOutlet = async (outlet: Merchant) => {
    try {
      const isSuspended = outlet.status === 'suspended';
      const newStatus: 'active' | 'suspended' = isSuspended ? 'active' : 'suspended';
      const batch = writeBatch(db);
      batch.update(doc(db, 'merchants', outlet.id), {
        status: newStatus,
        ...(newStatus === 'suspended' ? { isOpen: false } : {}),
        updatedAt: nowTs()
      });

      const ownerUid = outlet.ownerUid || outlet.id;
      if (ownerUid) {
        if (newStatus === 'active') {
          batch.update(doc(db, 'users', ownerUid), { status: 'active' });
        } else {
          const otherActive = merchants.some(
            (m) => m.id !== outlet.id && (m.ownerUid || m.id) === ownerUid && m.status !== 'suspended'
          );
          if (!otherActive) {
            batch.update(doc(db, 'users', ownerUid), { status: 'suspended' });
          }
        }
      }

      await batch.commit();

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: newStatus === 'suspended' ? 'DEACTIVATE_OUTLET' : 'ACTIVATE_OUTLET',
        entityType: 'merchant',
        entityId: outlet.id,
        details: `${newStatus === 'suspended' ? 'Deactivated' : 'Activated'} outlet ${formatShopDisplayName(outlet, true)}`
      });

      setMerchants((prev) =>
        prev.map((m) =>
          m.id === outlet.id ? { ...m, status: newStatus, ...(newStatus === 'suspended' ? { isOpen: false } : {}) } : m
        )
      );
      if (selectedMerchant?.id === outlet.id) {
        setSelectedMerchant((prev) =>
          prev ? { ...prev, status: newStatus, ...(newStatus === 'suspended' ? { isOpen: false } : {}) } : null
        );
      }
      showSuccess(`Outlet ${formatShopDisplayName(outlet, true)} ${newStatus === 'suspended' ? 'deactivated' : 'reactivated'}.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Delete outlet (ONLY allowed when outlet has 0 orders)
  const handleDeleteOutlet = async () => {
    if (!outletToDelete) return;
    try {
      setDeletingOutlet(true);
      // Verify live in Firestore that this outlet has 0 orders
      const ordersCheck = await getDocs(
        query(collection(db, 'orders'), where('merchantId', '==', outletToDelete.id), limit(1))
      );
      if (!ordersCheck.empty) {
        showError('Cannot delete an outlet that has existing orders. Deactivate it instead.');
        setOutletOrderCountMap((prev) => ({ ...prev, [outletToDelete.id]: Math.max(1, prev[outletToDelete.id] || 1) }));
        setOutletToDelete(null);
        return;
      }

      await deleteDoc(doc(db, 'merchants', outletToDelete.id));

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'DELETE_OUTLET',
        entityType: 'merchant',
        entityId: outletToDelete.id,
        details: `Deleted zero-order outlet ${formatShopDisplayName(outletToDelete, true)} from chain ${outletToDelete.chainId || ''}`
      });

      const deletedId = outletToDelete.id;
      const updatedList = merchants.filter((m) => m.id !== deletedId);
      setMerchants(updatedList);
      setOutletToDelete(null);

      if (selectedMerchant?.id === deletedId) {
        const fallback =
          updatedList.find((m) => m.chainId && m.chainId === outletToDelete.chainId) || null;
        setSelectedMerchant(fallback);
      } else if (selectedMerchant) {
        fetchOutletsAndOwnerData(selectedMerchant, updatedList);
      }

      showSuccess(`Outlet ${formatShopDisplayName(outletToDelete, true)} permanently deleted.`);
    } catch (err: any) {
      showError(err);
    } finally {
      setDeletingOutlet(false);
    }
  };

  // Open / Close Toggle
  const handleToggleOpenClose = async () => {
    if (!selectedMerchant) return;
    try {
      const newOpenState = !selectedMerchant.isOpen;
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      await updateDoc(mRef, {
        isOpen: newOpenState,
        updatedAt: nowTs()
      });

      showSuccess(`Store is now ${newOpenState ? 'OPEN' : 'CLOSED'}`);
      setSelectedMerchant((prev) => (prev ? { ...prev, isOpen: newOpenState } : null));
      setMerchants((prev) =>
        prev.map((m) => (m.id === selectedMerchant.id ? { ...m, isOpen: newOpenState } : m))
      );
    } catch (err: any) {
      showError(err);
    }
  };

  // Force Close (closedUntil = next opening or 2100-01-01)
  const handleForceCloseMerchant = async (merchantToClose: Merchant) => {
    try {
      const nextOpening = getNextOpeningDate(merchantToClose, platformTimezone);
      const closedUntilTs = dateToTs(nextOpening.date);
      const mRef = doc(db, 'merchants', merchantToClose.id);
      await updateDoc(mRef, {
        closedUntil: closedUntilTs,
        isOpen: false,
        updatedAt: nowTs()
      });

      const adminId = adminProfile?.uid || 'admin';
      const adminName = adminProfile?.name || 'Administrator';

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'MERCHANT_FORCE_CLOSE',
        entityType: 'merchant',
        entityId: merchantToClose.id,
        details: `Force closed merchant "${merchantToClose.name}" until ${nextOpening.displayString} (${nextOpening.isoString})`,
        oldValue: { closedUntil: merchantToClose.closedUntil || null, isOpen: merchantToClose.isOpen },
        newValue: { closedUntil: nextOpening.isoString, isOpen: false }
      });

      setMerchants((prev) =>
        prev.map((m) =>
          m.id === merchantToClose.id
            ? { ...m, closedUntil: closedUntilTs, isOpen: false }
            : m
        )
      );
      if (selectedMerchant && selectedMerchant.id === merchantToClose.id) {
        setSelectedMerchant((prev) =>
          prev ? { ...prev, closedUntil: closedUntilTs, isOpen: false } : null
        );
      }

      showSuccess(`Force closed "${merchantToClose.name}" until ${nextOpening.displayString}.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Reopen (closedUntil null)
  const handleReopenMerchant = async (merchantToReopen: Merchant) => {
    try {
      const mRef = doc(db, 'merchants', merchantToReopen.id);
      await updateDoc(mRef, {
        closedUntil: null,
        isOpen: true,
        updatedAt: nowTs()
      });

      const adminId = adminProfile?.uid || 'admin';
      const adminName = adminProfile?.name || 'Administrator';

      await logAuditEvent({
        adminId,
        adminName,
        adminEmail: adminProfile?.email,
        action: 'MERCHANT_REOPEN',
        entityType: 'merchant',
        entityId: merchantToReopen.id,
        details: `Reopened merchant "${merchantToReopen.name}" (cleared closedUntil, set isOpen true)`,
        oldValue: { closedUntil: merchantToReopen.closedUntil || null, isOpen: merchantToReopen.isOpen },
        newValue: { closedUntil: null, isOpen: true }
      });

      setMerchants((prev) =>
        prev.map((m) =>
          m.id === merchantToReopen.id
            ? { ...m, closedUntil: null, isOpen: true }
            : m
        )
      );
      if (selectedMerchant && selectedMerchant.id === merchantToReopen.id) {
        setSelectedMerchant((prev) =>
          prev ? { ...prev, closedUntil: null, isOpen: true } : null
        );
      }

      showSuccess(`Reopened "${merchantToReopen.name}". Store is now available.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Recompute merchants/{id}.cuisineTags only if the shop does not already have explicit cuisineTags
  const recomputeMerchantCuisineTags = async (merchantId: string, currentItems: MenuItem[]) => {
    try {
      const targetShop =
        selectedMerchant?.id === merchantId
          ? selectedMerchant
          : merchants.find((m) => m.id === merchantId);
      const existingTags = Array.isArray(targetShop?.cuisineTags) ? targetShop!.cuisineTags : [];
      if (existingTags.length > 0) {
        return existingTags;
      }

      const availableItems = currentItems.filter((i) => i.available !== false);
      const tags = Array.from(
        new Set(availableItems.map((i) => i.category || i.categoryId).filter(Boolean))
      ) as string[];

      if (tags.length === 0) return existingTags;

      const mRef = doc(db, 'merchants', merchantId);
      await updateDoc(mRef, {
        cuisineTags: tags,
        updatedAt: nowTs()
      });

      setSelectedMerchant((prev) =>
        prev && prev.id === merchantId ? { ...prev, cuisineTags: tags } : prev
      );
      setMerchants((prev) =>
        prev.map((m) => (m.id === merchantId ? { ...m, cuisineTags: tags } : m))
      );
      return tags;
    } catch (err) {
      console.error('Failed to recompute cuisineTags:', err);
    }
  };

  // Business Type Switch - Step 1: Warning prompt
  const handleChangeBusinessType = (newType: 'food' | 'convenience') => {
    if (!selectedMerchant || selectedMerchant.type === newType) return;
    setPendingNewType(newType);
    setTypeWarningModalOpen(true);
  };

  // Business Type Switch - Step 2: Confirmation & check items outside new category list
  const confirmChangeBusinessType = async () => {
    if (!selectedMerchant || !pendingNewType) return;
    const newType = pendingNewType;
    try {
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      await updateDoc(mRef, {
        type: newType,
        updatedAt: nowTs()
      });

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'CHANGE_MERCHANT_TYPE',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Changed business type to ${newType}`
      });

      setSelectedMerchant((prev) => (prev ? { ...prev, type: newType } : null));
      setMerchants((prev) =>
        prev.map((m) => (m.id === selectedMerchant.id ? { ...m, type: newType } : m))
      );
      setTypeWarningModalOpen(false);

      // Check items outside new type's active category list
      const targetActiveCats = getActiveMainCategoriesForType(mainCategories, newType);
      const invalidItems = menuItems.filter(
        (item) => !resolveItemMainCategory(item, targetActiveCats).matched
      );

      if (invalidItems.length > 0) {
        setItemsToReview(invalidItems);
        const initialMap: Record<string, string> = {};
        const fallbackCatId = targetActiveCats[0]?.id || 'others';
        invalidItems.forEach((it) => {
          initialMap[it.id] = fallbackCatId;
        });
        setReviewAssignments(initialMap);
        setReviewBulkCategory(fallbackCatId);
        setReviewCategoriesModalOpen(true);
      } else {
        await recomputeMerchantCuisineTags(selectedMerchant.id, menuItems);
        showSuccess(`Business type changed to ${newType}. All categories match!`);
      }
    } catch (err: any) {
      showError(err);
    }
  };

  // Save Category Review after Business Type Change
  const handleSaveCategoryReview = async () => {
    if (!selectedMerchant || itemsToReview.length === 0) return;
    try {
      setSavingCategoryReview(true);
      const batch = writeBatch(db);
      const activeCats = getActiveMainCategoriesForType(mainCategories, selectedMerchant.type);

      const updatedItems = menuItems.map((item) => {
        if (reviewAssignments[item.id]) {
          const itemDoc = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
          const assignedVal = reviewAssignments[item.id];
          const targetCat =
            activeCats.find((c) => c.id === assignedVal || normalizeCategoryMatchKey(c.name) === normalizeCategoryMatchKey(assignedVal)) ||
            activeCats[activeCats.length - 1];
          const newCatId = targetCat ? targetCat.id : assignedVal;
          const newCatName = targetCat ? targetCat.name : assignedVal;
          batch.update(itemDoc, {
            category: newCatName,
            categoryId: newCatId,
            updatedAt: nowTs()
          });
          return { ...item, category: newCatName, categoryId: newCatId };
        }
        return item;
      });

      await batch.commit();
      setMenuItems(updatedItems);
      await recomputeMerchantCuisineTags(selectedMerchant.id, updatedItems);

      showSuccess(`Reassigned ${itemsToReview.length} item(s) to new category catalog.`);
      setReviewCategoriesModalOpen(false);
      setItemsToReview([]);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingCategoryReview(false);
    }
  };

  // Bulk Reassign items needing category
  const handleBulkReassignNeedingCategory = async () => {
    if (!selectedMerchant || !bulkReassignTarget || selectedNeedingCategoryIds.length === 0) return;
    try {
      setBulkReassigning(true);
      const batch = writeBatch(db);
      const activeCats = getActiveMainCategoriesForType(mainCategories, selectedMerchant.type);
      const targetCat =
        activeCats.find((c) => c.id === bulkReassignTarget || normalizeCategoryMatchKey(c.name) === normalizeCategoryMatchKey(bulkReassignTarget)) ||
        activeCats[activeCats.length - 1];
      const newCatId = targetCat ? targetCat.id : bulkReassignTarget;
      const newCatName = targetCat ? targetCat.name : bulkReassignTarget;

      const updatedItems = menuItems.map((item) => {
        if (selectedNeedingCategoryIds.includes(item.id)) {
          const itemDoc = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
          batch.update(itemDoc, {
            category: newCatName,
            categoryId: newCatId,
            updatedAt: nowTs()
          });
          return { ...item, category: newCatName, categoryId: newCatId };
        }
        return item;
      });

      await batch.commit();
      setMenuItems(updatedItems);
      await recomputeMerchantCuisineTags(selectedMerchant.id, updatedItems);

      showSuccess(`Reassigned ${selectedNeedingCategoryIds.length} item(s) to ${newCatName}.`);
      setSelectedNeedingCategoryIds([]);
    } catch (err: any) {
      showError(err);
    } finally {
      setBulkReassigning(false);
    }
  };

  // Subcategories (Category Classes) Handlers
  const handleQuickAddSubcategory = async () => {
    if (!selectedMerchant) return;
    const trimmed = newSubcategoryName.trim();
    if (!trimmed) {
      showError('Please enter a Category Class name.');
      return;
    }
    if (subcategories.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      showError(`Category Class "${trimmed}" already exists.`);
      return;
    }
    try {
      setAddingSubcategory(true);
      const subCol = collection(db, 'merchants', selectedMerchant.id, 'subcategories');
      const newDoc = await addDoc(subCol, {
        name: trimmed,
        sortOrder: subcategories.length,
        createdAt: nowTs(),
        updatedAt: nowTs()
      });
      const newSub: Subcategory = {
        id: newDoc.id,
        name: trimmed,
        sortOrder: subcategories.length,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      };
      setSubcategories((prev) => [...prev, newSub]);
      setItemSubcategoryId(newDoc.id);
      setNewSubcategoryName('');
      setQuickAddSubOpen(false);
      showSuccess(`Category Class "${trimmed}" created.`);
    } catch (err: any) {
      showError(err);
    } finally {
      setAddingSubcategory(false);
    }
  };

  const handleAddSubcategoryFromManage = async () => {
    if (!selectedMerchant) return;
    const trimmed = newSubcategoryName.trim();
    if (!trimmed) {
      showError('Please enter a Category Class name.');
      return;
    }
    if (subcategories.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      showError(`Category Class "${trimmed}" already exists.`);
      return;
    }
    try {
      setAddingSubcategory(true);
      const subCol = collection(db, 'merchants', selectedMerchant.id, 'subcategories');
      const newDoc = await addDoc(subCol, {
        name: trimmed,
        sortOrder: subcategories.length,
        createdAt: nowTs(),
        updatedAt: nowTs()
      });
      const newSub: Subcategory = {
        id: newDoc.id,
        name: trimmed,
        sortOrder: subcategories.length,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now()
      };
      setSubcategories((prev) => [...prev, newSub]);
      setNewSubcategoryName('');
      showSuccess(`Category Class "${trimmed}" created.`);
    } catch (err: any) {
      showError(err);
    } finally {
      setAddingSubcategory(false);
    }
  };

  const handleRenameSubcategory = async (subId: string) => {
    if (!selectedMerchant) return;
    const trimmed = editingSubcategoryName.trim();
    if (!trimmed) {
      showError('Category Class name cannot be empty.');
      return;
    }
    try {
      setSavingSubcategoryEdit(true);
      const subDoc = doc(db, 'merchants', selectedMerchant.id, 'subcategories', subId);
      await updateDoc(subDoc, {
        name: trimmed,
        updatedAt: nowTs()
      });

      // Update all associated items in Firestore
      const affectedItems = menuItems.filter((i) => i.subcategoryId === subId);
      if (affectedItems.length > 0) {
        const batch = writeBatch(db);
        affectedItems.forEach((item) => {
          const itemRef = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
          batch.update(itemRef, {
            subcategoryName: trimmed,
            updatedAt: nowTs()
          });
        });
        await batch.commit();
      }

      setSubcategories((prev) =>
        prev.map((s) => (s.id === subId ? { ...s, name: trimmed, updatedAt: Timestamp.now() } : s))
      );
      setMenuItems((prev) =>
        prev.map((i) => (i.subcategoryId === subId ? { ...i, subcategoryName: trimmed } : i))
      );
      setEditingSubcategoryId(null);
      setEditingSubcategoryName('');
      showSuccess(`Category Class renamed to "${trimmed}".`);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingSubcategoryEdit(false);
    }
  };

  const handleDeleteSubcategory = async (sub: Subcategory) => {
    if (!selectedMerchant) return;
    const affectedItems = menuItems.filter(
      (i) => i.subcategoryId === sub.id || (i.subcategoryName && i.subcategoryName.toLowerCase() === sub.name.toLowerCase())
    );
    const confirmMsg = affectedItems.length > 0
      ? `Delete Category Class "${sub.name}"? ${affectedItems.length} product(s) will be moved to "Other".`
      : `Delete Category Class "${sub.name}"?`;
    if (!confirm(confirmMsg)) return;

    try {
      setDeletingSubcategoryId(sub.id);
      const subDoc = doc(db, 'merchants', selectedMerchant.id, 'subcategories', sub.id);
      await deleteDoc(subDoc);

      // Delete moves products to "Other"
      if (affectedItems.length > 0) {
        const batch = writeBatch(db);
        affectedItems.forEach((item) => {
          const itemRef = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
          batch.update(itemRef, {
            subcategoryId: null,
            subcategoryName: 'Other',
            updatedAt: nowTs()
          });
        });
        await batch.commit();
      }

      setSubcategories((prev) => prev.filter((s) => s.id !== sub.id));
      setMenuItems((prev) =>
        prev.map((i) =>
          affectedItems.some((a) => a.id === i.id)
            ? { ...i, subcategoryId: null, subcategoryName: 'Other' }
            : i
        )
      );
      if (itemSubcategoryId === sub.id) {
        setItemSubcategoryId('');
      }
      showSuccess(`Category Class "${sub.name}" deleted. ${affectedItems.length} product(s) moved to "Other".`);
    } catch (err: any) {
      showError(err);
    } finally {
      setDeletingSubcategoryId(null);
    }
  };

  // Menu CRUD Operations (merchants/{id}/menus)
  const handleOpenCreateMenu = () => {
    setEditingMenu(null);
    setMenuFormName('');
    setMenuFormActive(true);
    setMenuFormSortOrder(menus.length);
    setMenuFormHasSchedule(true);
    setMenuFormDays([0, 1, 2, 3, 4, 5, 6]);
    setMenuFormStart('08:00');
    setMenuFormEnd('22:00');
    setMenuModalOpen(true);
  };

  const handleOpenEditMenu = (menu: MerchantMenu) => {
    setEditingMenu(menu);
    setMenuFormName(menu.name);
    setMenuFormActive(menu.active !== false);
    setMenuFormSortOrder(typeof menu.sortOrder === 'number' ? menu.sortOrder : 0);
    if (menu.schedule) {
      setMenuFormHasSchedule(true);
      setMenuFormDays(
        Array.isArray(menu.schedule.days) && menu.schedule.days.length > 0
          ? menu.schedule.days.map((d: any) => (typeof d === 'string' ? d.toLowerCase().trim() : Number(d)))
          : [1, 2, 3, 4, 5, 6, 0]
      );
      setMenuFormStart(menu.schedule.start || '08:00');
      setMenuFormEnd(menu.schedule.end || '22:00');
    } else {
      setMenuFormHasSchedule(false);
      setMenuFormDays([1, 2, 3, 4, 5, 6, 0]);
      setMenuFormStart('08:00');
      setMenuFormEnd('22:00');
    }
    setMenuModalOpen(true);
  };

  const handleSaveMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMerchant) return;
    const trimmed = menuFormName.trim();
    if (!trimmed) {
      showError('Menu name is required.');
      return;
    }
    try {
      setSavingMenu(true);
      const scheduleObj: MerchantMenuSchedule | null = menuFormHasSchedule
        ? {
            days:
              menuFormDays.length > 0
                ? menuFormDays.map((d: any) => (typeof d === 'string' ? d.toLowerCase().trim() : Number(d)))
                : [1, 2, 3, 4, 5, 6, 0],
            start: menuFormStart || '00:00',
            end: menuFormEnd || '23:59'
          }
        : null;

      if (editingMenu) {
        const menuDocRef = doc(db, 'merchants', selectedMerchant.id, 'menus', editingMenu.id);
        const updateData: Record<string, any> = {
          name: trimmed,
          active: menuFormActive,
          sortOrder: Number(menuFormSortOrder) || 0,
          schedule: scheduleObj,
          updatedAt: nowTs()
        };
        await updateDoc(menuDocRef, updateData);
        const localUpdateData = { ...updateData, updatedAt: Timestamp.now() };
        setMenus((prev) =>
          prev
            .map((m) => (m.id === editingMenu.id ? { ...m, ...localUpdateData } : m))
            .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        );
        showSuccess(`Menu "${trimmed}" updated.`);
      } else {
        const menusCol = collection(db, 'merchants', selectedMerchant.id, 'menus');
        const newDocRef = await addDoc(menusCol, {
          name: trimmed,
          active: menuFormActive,
          sortOrder: Number(menuFormSortOrder) || 0,
          schedule: scheduleObj,
          createdAt: nowTs()
        });
        const newMenu: MerchantMenu = {
          id: newDocRef.id,
          name: trimmed,
          active: menuFormActive,
          sortOrder: Number(menuFormSortOrder) || 0,
          schedule: scheduleObj,
          createdAt: Timestamp.now()
        };
        setMenus((prev) =>
          [...prev, newMenu].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
        );
        showSuccess(`Menu "${trimmed}" created.`);
      }

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        adminEmail: adminProfile?.email || 'admin@delivio.com',
        action: editingMenu ? 'MERCHANT_MENU_UPDATED' : 'MERCHANT_MENU_CREATED',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Saved menu "${trimmed}" for ${selectedMerchant.name}`
      });

      setMenuModalOpen(false);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleMenuActive = async (menu: MerchantMenu) => {
    if (!selectedMerchant) return;
    try {
      const newActive = !menu.active;
      const menuDocRef = doc(db, 'merchants', selectedMerchant.id, 'menus', menu.id);
      await updateDoc(menuDocRef, {
        active: newActive,
        updatedAt: nowTs()
      });
      setMenus((prev) =>
        prev.map((m) => (m.id === menu.id ? { ...m, active: newActive } : m))
      );
      showSuccess(`Menu "${menu.name}" is now ${newActive ? 'Active' : 'Inactive'}.`);
    } catch (err: any) {
      showError(err);
    }
  };

  const handleDeleteMenu = async (menu: MerchantMenu) => {
    if (!selectedMerchant) return;
    const affectedItems = menuItems.filter((i) => i.menuIds?.includes(menu.id));
    const confirmMsg =
      affectedItems.length > 0
        ? `Delete Menu "${menu.name}"? ${affectedItems.length} product(s) will be unlinked from this menu schedule.`
        : `Delete Menu "${menu.name}"?`;
    if (!confirm(confirmMsg)) return;

    try {
      const menuDocRef = doc(db, 'merchants', selectedMerchant.id, 'menus', menu.id);
      await deleteDoc(menuDocRef);

      if (affectedItems.length > 0) {
        const batch = writeBatch(db);
        affectedItems.forEach((i) => {
          const itemRef = doc(db, 'merchants', selectedMerchant.id, 'items', i.id);
          const nextMenuIds = (i.menuIds || []).filter((id) => id !== menu.id);
          batch.update(itemRef, {
            menuIds: nextMenuIds,
            updatedAt: nowTs()
          });
        });
        await batch.commit();

        setMenuItems((prev) =>
          prev.map((i) =>
            i.menuIds?.includes(menu.id)
              ? { ...i, menuIds: (i.menuIds || []).filter((id) => id !== menu.id) }
              : i
          )
        );
      }

      setMenus((prev) => prev.filter((m) => m.id !== menu.id));
      showSuccess(`Menu "${menu.name}" deleted.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Products in Menu Picker
  const handleOpenProductsMenuPicker = (menu: MerchantMenu) => {
    setTargetMenuForPicker(menu);
    const assignedIds = menuItems.filter((i) => i.menuIds?.includes(menu.id)).map((i) => i.id);
    setPickerSelectedProductIds(assignedIds);
    setPickerSearchQuery('');
    setPickerCategoryFilter('all');
    setProductsMenuPickerOpen(true);
  };

  const handleSaveProductsInMenu = async () => {
    if (!selectedMerchant || !targetMenuForPicker) return;
    try {
      setSavingMenuProducts(true);
      const batch = writeBatch(db);
      const mId = targetMenuForPicker.id;

      let changedCount = 0;
      const updatedItems = menuItems.map((item) => {
        const wasSelected = Boolean(item.menuIds?.includes(mId));
        const nowSelected = pickerSelectedProductIds.includes(item.id);

        if (wasSelected !== nowSelected) {
          changedCount++;
          const nextMenuIds = nowSelected
            ? Array.from(new Set([...(item.menuIds || []), mId]))
            : (item.menuIds || []).filter((id) => id !== mId);

          const itemRef = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
          batch.update(itemRef, {
            menuIds: nextMenuIds,
            updatedAt: nowTs()
          });

          return { ...item, menuIds: nextMenuIds };
        }
        return item;
      });

      if (changedCount > 0) {
        await batch.commit();
        setMenuItems(updatedItems);
      }

      showSuccess(`Updated products for menu "${targetMenuForPicker.name}".`);
      setProductsMenuPickerOpen(false);
      setTargetMenuForPicker(null);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingMenuProducts(false);
    }
  };

  // Menu: Add / Edit Item
  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMerchant) return;
    try {
      setSavingItem(true);
      const itemsCol = collection(db, 'merchants', selectedMerchant.id, 'items');
      let updatedItems: MenuItem[] = [];

      // Determine subcategory (Category Class)
      const selectedSub = subcategories.find((s) => s.id === itemSubcategoryId);
      const subcategoryIdVal = selectedSub ? selectedSub.id : null;
      const subcategoryNameVal = selectedSub
        ? selectedSub.name
        : itemSubcategoryId === 'other'
        ? 'Other'
        : null;

      // Validate sets if any
      const sanitizedSets: MenuSet[] = [];
      for (let sIdx = 0; sIdx < itemSets.length; sIdx++) {
        const s = itemSets[sIdx];
        const rawName = s.name || (typeof s.customName === 'string' ? s.customName : '') || s.subcategoryName || '';
        const sName = (rawName || '').trim();
        if (!sName) {
          showError(`Option Set #${sIdx + 1} requires a Set Name.`);
          setSavingItem(false);
          return;
        }
        if (!s.choices || s.choices.length === 0) {
          showError(`Option Set "${sName}" must have at least one choice.`);
          setSavingItem(false);
          return;
        }

        const isRequired = Boolean(s.required);
        const minVal = Math.max(0, Number(s.minSelect) || (isRequired ? 1 : 0));
        const maxVal = Math.max(1, Number(s.maxSelect) || 1);

        if (maxVal < 1) {
          showError(`Maximum for set "${sName}" must be at least 1.`);
          setSavingItem(false);
          return;
        }
        if (minVal > maxVal) {
          showError(`Maximum (${maxVal}) must be greater than or equal to Minimum (${minVal}) for set "${sName}".`);
          setSavingItem(false);
          return;
        }
        if (isRequired && minVal < 1) {
          showError(`Set "${sName}" is marked as Required, so Minimum must be at least 1.`);
          setSavingItem(false);
          return;
        }

        const validChoices: MenuChoice[] = [];
        for (let cIdx = 0; cIdx < s.choices.length; cIdx++) {
          const c = s.choices[cIdx];
          const cName = (c.name || '').trim();
          if (!cName) {
            showError(`Choice #${cIdx + 1} in set "${sName}" requires a name.`);
            setSavingItem(false);
            return;
          }
          const price = Math.max(0, Number(c.price) || 0);
          validChoices.push({
            id: c.id || `c_${sIdx}_${cIdx}_${Date.now().toString(36)}`,
            name: cName,
            price,
            available: c.available !== false
          });
        }

        sanitizedSets.push({
          id: s.id || `set_${sIdx}_${Date.now().toString(36)}`,
          name: sName,
          customName: sName,
          subcategoryId: null,
          subcategoryName: null,
          required: isRequired,
          minSelect: minVal,
          maxSelect: maxVal,
          sortOrder: typeof s.sortOrder === 'number' ? s.sortOrder : sIdx,
          choices: validChoices
        });
      }
      const hasSets = sanitizedSets.length > 0;

      // Never drop itemSize or availability when saving other fields
      const finalItemSize = selectedMerchant.type === 'convenience'
        ? (itemSize.trim().slice(0, 20) || null)
        : (editingItem ? (editingItem.itemSize ?? null) : null);

      const finalAvailability: ItemAvailability | null = itemHasAvailability
        ? {
            days:
              itemAvailabilityDays && itemAvailabilityDays.length > 0
                ? itemAvailabilityDays.map((d: any) => (typeof d === 'string' ? d.toLowerCase().trim() : Number(d)))
                : [1, 2, 3, 4, 5, 6, 0],
            start: itemAvailabilityStart || '08:00',
            end: itemAvailabilityEnd || '22:00',
            dateFrom: itemAvailabilityDateFrom ? itemAvailabilityDateFrom.trim() : null,
            dateTo: itemAvailabilityDateTo ? itemAvailabilityDateTo.trim() : null
          }
        : null;

      const shopActiveCats = getActiveMainCategoriesForType(mainCategories, selectedMerchant.type);
      const selectedCat =
        shopActiveCats.find((c) => c.id === itemCategory) ||
        shopActiveCats.find(
          (c) => normalizeCategoryMatchKey(c.name) === normalizeCategoryMatchKey(itemCategory)
        ) ||
        shopActiveCats.find((c) => isOthersCategory(c)) ||
        shopActiveCats[shopActiveCats.length - 1];
      const savedCategoryName = selectedCat ? selectedCat.name : 'Others';
      const savedCategoryId = selectedCat ? selectedCat.id : 'others';

      if (editingItem) {
        // Edit - never drop menuIds, sets, subcategoryId, customName, itemSize, availability,
        // variationsEnabled, variations, variants, price, priceMax, stockCount, inStock, or sale fields
        const itemDoc = doc(db, 'merchants', selectedMerchant.id, 'items', editingItem.id);
        const hasVars = Boolean(editingItem.variationsEnabled);
        const existingVariants = Array.isArray(editingItem.variants) ? editingItem.variants : [];
        const derivedPrice = hasVars
          ? (existingVariants.length > 0
              ? Math.min(...existingVariants.map((v) => Number(v.price) || 0))
              : Number(editingItem.price) || 0)
          : (Number(itemPrice) || 0);
        const derivedPriceMax = hasVars
          ? (existingVariants.length > 0
              ? Math.max(...existingVariants.map((v) => Number(v.price) || 0))
              : (typeof editingItem.priceMax === 'number' ? editingItem.priceMax : derivedPrice))
          : editingItem.priceMax;
        const derivedStockCount = hasVars
          ? (existingVariants.length > 0
              ? existingVariants.reduce((sum, v) => sum + Math.max(0, Number(v.stock) || 0), 0)
              : (typeof editingItem.stockCount === 'number' ? editingItem.stockCount : 0))
          : editingItem.stockCount;
        const derivedInStock = hasVars
          ? (existingVariants.length > 0
              ? (derivedStockCount ?? 0) > 0
              : Boolean(editingItem.inStock ?? (derivedStockCount ?? 0) > 0))
          : editingItem.inStock;

        const updatePayload: Record<string, any> = {
          name: itemName.trim(),
          price: derivedPrice,
          description: itemDesc.trim(),
          imageUrl: itemImageUrl.trim(),
          category: savedCategoryName,
          categoryId: savedCategoryId,
          subcategoryId: subcategoryIdVal,
          subcategoryName: subcategoryNameVal,
          customName: editingItem.customName ?? null,
          itemSize: finalItemSize,
          availability: finalAvailability,
          menuIds: itemMenuIds,
          available: itemAvailable,
          hasSets,
          sets: sanitizedSets,
          ...(hasVars
            ? {
                priceMax: derivedPriceMax,
                stockCount: derivedStockCount,
                inStock: derivedInStock
              }
            : {}),
          updatedAt: nowTs()
        };
        await updateDoc(itemDoc, updatePayload);
        updatedItems = menuItems.map((i) =>
          i.id === editingItem.id
            ? {
                ...i,
                name: itemName.trim(),
                price: derivedPrice,
                ...(hasVars
                  ? {
                      priceMax: derivedPriceMax,
                      stockCount: derivedStockCount,
                      inStock: derivedInStock
                    }
                  : {}),
                description: itemDesc.trim(),
                imageUrl: itemImageUrl.trim(),
                category: savedCategoryName,
                categoryId: savedCategoryId,
                subcategoryId: subcategoryIdVal,
                subcategoryName: subcategoryNameVal,
                customName: editingItem.customName ?? null,
                itemSize: finalItemSize,
                availability: finalAvailability,
                menuIds: itemMenuIds,
                available: itemAvailable,
                hasSets,
                sets: sanitizedSets
              }
            : i
        );
        showSuccess('Item updated.');
      } else {
        // Add
        const newDocRef = await addDoc(itemsCol, {
          name: itemName.trim(),
          price: Number(itemPrice) || 0,
          description: itemDesc.trim(),
          imageUrl: itemImageUrl.trim(),
          category: savedCategoryName,
          categoryId: savedCategoryId,
          subcategoryId: subcategoryIdVal,
          subcategoryName: subcategoryNameVal,
          customName: null,
          itemSize: finalItemSize,
          availability: finalAvailability,
          menuIds: itemMenuIds,
          available: itemAvailable,
          hasSets,
          sets: sanitizedSets,
          createdAt: nowTs()
        });
        const newItem: MenuItem = {
          id: newDocRef.id,
          name: itemName.trim(),
          price: Number(itemPrice) || 0,
          description: itemDesc.trim(),
          imageUrl: itemImageUrl.trim(),
          category: savedCategoryName,
          categoryId: savedCategoryId,
          subcategoryId: subcategoryIdVal,
          subcategoryName: subcategoryNameVal,
          customName: null,
          itemSize: finalItemSize,
          availability: finalAvailability,
          menuIds: itemMenuIds,
          available: itemAvailable,
          hasSets,
          sets: sanitizedSets,
          createdAt: Timestamp.now()
        };
        updatedItems = [...menuItems, newItem];
        showSuccess('Item created.');
      }

      setMenuItems(updatedItems);
      await recomputeMerchantCuisineTags(selectedMerchant.id, updatedItems);
      setItemModalOpen(false);
    } catch (err: any) {
      showError(err);
    } finally {
      setSavingItem(false);
    }
  };

  // Delete Item
  const handleDeleteItem = async (itemId: string) => {
    if (!selectedMerchant) return;
    if (!confirm('Are you sure you want to delete this menu item?')) return;
    try {
      const itemDoc = doc(db, 'merchants', selectedMerchant.id, 'items', itemId);
      await deleteDoc(itemDoc);
      const updatedItems = menuItems.filter((i) => i.id !== itemId);
      setMenuItems(updatedItems);
      await recomputeMerchantCuisineTags(selectedMerchant.id, updatedItems);
      showSuccess('Item deleted.');
    } catch (err: any) {
      showError(err);
    }
  };

  // Toggle item availability (In Stock / Unavailable)
  const handleToggleItemAvailability = async (item: MenuItem) => {
    if (!selectedMerchant) return;
    try {
      const newAvail = !item.available;
      const itemDoc = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
      await updateDoc(itemDoc, {
        available: newAvail,
        updatedAt: nowTs()
      });
      const updatedItems = menuItems.map((i) =>
        i.id === item.id ? { ...i, available: newAvail } : i
      );
      setMenuItems(updatedItems);
      await recomputeMerchantCuisineTags(selectedMerchant.id, updatedItems);
      showSuccess(`${item.name} is now ${newAvail ? 'In Stock' : 'Unavailable'}.`);
    } catch (err: any) {
      showError(err);
    }
  };

  // Bulk Price Change
  const handleApplyBulkPrice = async () => {
    if (!selectedMerchant || !menuItems.length) return;
    try {
      setApplyingBulk(true);
      const batch = writeBatch(db);

      const eligibleItems = menuItems.filter((item) => !item.variationsEnabled);
      if (eligibleItems.length === 0) {
        showError('No non-variation items available to adjust. Variation prices are managed per combination.');
        setApplyingBulk(false);
        return;
      }

      eligibleItems.forEach((item) => {
        let newPrice = item.price;
        if (bulkMode === 'percent') {
          const factor = bulkDirection === 'increase' ? 1 + bulkValue / 100 : 1 - bulkValue / 100;
          newPrice = Math.max(1, Math.round(item.price * factor));
        } else {
          newPrice =
            bulkDirection === 'increase'
              ? item.price + bulkValue
              : Math.max(1, item.price - bulkValue);
        }

        const itemRef = doc(db, 'merchants', selectedMerchant.id, 'items', item.id);
        batch.update(itemRef, { price: newPrice });
      });

      await batch.commit();

      await logAuditEvent({
        adminId: adminProfile?.uid || 'admin',
        adminName: adminProfile?.name || 'Administrator',
        action: 'BULK_PRICE_CHANGE',
        entityType: 'merchant',
        entityId: selectedMerchant.id,
        details: `Bulk adjusted ${eligibleItems.length} non-variation menu items by ${bulkDirection} of ${bulkValue}${bulkMode === 'percent' ? '%' : ' PHP'}`
      });

      showSuccess(`Applied bulk price changes to ${eligibleItems.length} items.`);
      setBulkPriceModalOpen(false);
      fetchMenuData(selectedMerchant.id);
    } catch (err: any) {
      showError(err);
    } finally {
      setApplyingBulk(false);
    }
  };

  // Create Payout Request
  const handleCreatePayout = async () => {
    if (!selectedMerchant || payoutAmount <= 0) return;
    try {
      setCreatingPayout(true);
      const pRef = collection(db, 'merchantPayouts');
      await addDoc(pRef, {
        merchantId: selectedMerchant.id,
        merchantName: selectedMerchant.name,
        branchName: selectedMerchant.branchName || '',
        branchCode: selectedMerchant.branchCode || '',
        chainId: selectedMerchant.chainId || null,
        amount: Number(payoutAmount),
        status: 'Pending',
        createdAt: nowTs()
      });

      showSuccess('Payout request generated.');
      setPayoutAmount(0);
      fetchOrdersAndPayouts(selectedMerchant.id);
      fetchOutletsAndOwnerData(selectedMerchant);
    } catch (err: any) {
      showError(err);
    } finally {
      setCreatingPayout(false);
    }
  };

  // Mark Payout as Paid
  const handleMarkPayoutPaid = async (payoutId: string) => {
    try {
      const pRef = doc(db, 'merchantPayouts', payoutId);
      await updateDoc(pRef, {
        status: 'Paid',
        paidAt: nowTs(),
        paidBy: adminProfile?.name || 'Admin'
      });
      showSuccess('Payout marked as Paid.');
      if (selectedMerchant) fetchOrdersAndPayouts(selectedMerchant.id);
    } catch (err: any) {
      showError(err);
    }
  };

  // Change Requests: Approve
  const handleApproveChange = async (req: ChangeRequest) => {
    if (!selectedMerchant) return;
    try {
      const mRef = doc(db, 'merchants', selectedMerchant.id);
      const batch = writeBatch(db);

      if (req.kind === 'type') {
        batch.update(mRef, { type: req.newValue });
      } else if (req.kind === 'shopName') {
        batch.update(mRef, { name: req.newValue });
      } else if (req.kind === 'email') {
        batch.update(mRef, { email: req.newValue });
      } else if (req.kind === 'location') {
        const val = req.requestedValue || req.newValue;
        if (val) {
          const newAddress = val.address || locAddress;
          const newLat = Number(val.lat || locLat);
          const newLng = Number(val.lng || locLng);
          batch.update(mRef, {
            address: newAddress,
            lat: newLat,
            lng: newLng,
            locationChangedAt: nowTs(),
            updatedAt: nowTs()
          });
          setLocAddress(newAddress);
          setLocLat(newLat);
          setLocLng(newLng);
          if (markerRef.current && mapInstanceRef.current) {
            markerRef.current.setLatLng([newLat, newLng]);
            mapInstanceRef.current.setView([newLat, newLng], 16);
          }
          setSelectedMerchant((prev) =>
            prev ? { ...prev, address: newAddress, lat: newLat, lng: newLng, locationChangedAt: Timestamp.now() } : null
          );
        }
      }

      const reqRef = doc(db, 'changeRequests', req.id);
      batch.update(reqRef, {
        status: 'Approved',
        reviewedBy: adminProfile?.name || 'Admin',
        reviewedAt: nowTs()
      });

      await batch.commit();

      // Automatic inbox notice to merchant
      try {
        const displayVal =
          req.kind === 'location'
            ? (req.requestedValue?.address || req.newValue?.address || 'Updated Coordinates')
            : String(req.newValue);
        await addDoc(collection(db, 'inbox'), {
          title: `Change Request Approved: ${req.kind}`,
          body: `Your request to update ${req.kind} has been approved and applied. (New value: ${displayVal})`,
          category: 'update',
          imageUrl: null,
          link: null,
          audience: null,
          customerId: null,
          riderId: null,
          merchantId: req.merchantId || selectedMerchant.id,
          merchantName: selectedMerchant.name || null,
          createdAt: nowTs(),
          createdBy: adminProfile?.uid || 'admin',
          createdByName: adminProfile?.name || 'Administrator'
        });
      } catch (inboxErr) {
        console.warn('Failed to send inbox notice for change request approval:', inboxErr);
      }

      showSuccess('Change request approved and applied.');
      fetchChangeRequests(selectedMerchant.id);
      fetchMerchants();
    } catch (err: any) {
      showError(err);
    }
  };

  // Change Requests: Reject
  const handleRejectChange = async (reason: string) => {
    if (!targetChangeRequest) return;
    if (!reason || !reason.trim()) {
      showError('A reason is required to reject this change request.');
      return;
    }
    try {
      const reqRef = doc(db, 'changeRequests', targetChangeRequest.id);
      await updateDoc(reqRef, {
        status: 'Rejected',
        rejectReason: reason.trim(),
        reviewedBy: adminProfile?.name || 'Admin',
        reviewedAt: nowTs()
      });

      // Automatic inbox notice to merchant
      try {
        await addDoc(collection(db, 'inbox'), {
          title: `Change Request Rejected: ${targetChangeRequest.kind}`,
          body: `Your request to update ${targetChangeRequest.kind} was rejected by administration. Reason: ${reason || 'Does not comply with platform policy'}`,
          category: 'update',
          imageUrl: null,
          link: null,
          audience: null,
          customerId: null,
          riderId: null,
          merchantId: targetChangeRequest.merchantId || selectedMerchant?.id,
          merchantName: selectedMerchant?.name || null,
          createdAt: nowTs(),
          createdBy: adminProfile?.uid || 'admin',
          createdByName: adminProfile?.name || 'Administrator'
        });
      } catch (inboxErr) {
        console.warn('Failed to send inbox notice for change request rejection:', inboxErr);
      }

      showSuccess('Change request rejected.');
      if (selectedMerchant) fetchChangeRequests(selectedMerchant.id);
    } catch (err: any) {
      showError(err);
    }
  };

  // Financials Calculation for merchant
  const financials = useMemo(() => {
    let grossSubtotal = 0;
    merchantOrders.forEach((o) => {
      if (o.status === 'Delivered') {
        grossSubtotal += Number(o.fees?.subtotal || 0);
      }
    });
    const commRate = selectedMerchant?.commissionRate ?? defaultMerchantCommission;
    const commission = (grossSubtotal * commRate) / 100;
    const netEarnings = grossSubtotal - commission;

    return { grossSubtotal, commission, netEarnings };
  }, [merchantOrders, selectedMerchant, defaultMerchantCommission]);

  const availableCategoriesForFilter = useMemo(() => {
    const foodNames = mainCategories.food.filter((c) => c.active !== false).map((c) => c.name);
    const convNames = mainCategories.convenience.filter((c) => c.active !== false).map((c) => c.name);
    if (typeFilter === 'food') return foodNames;
    if (typeFilter === 'convenience') return convNames;
    return Array.from(new Set([...foodNames, ...convNames]));
  }, [typeFilter, mainCategories]);

  // Filter list
  const chainOptions: ChainOption[] = useMemo(() => getChainOptions(merchants), [merchants]);

  const currentChainOutlets: Merchant[] = useMemo(() => {
    if (!selectedMerchant) return [];
    if (!selectedMerchant.chainId) return [selectedMerchant];
    return merchants
      .filter((m) => m.chainId === selectedMerchant.chainId)
      .sort((a, b) => {
        const aMain = a.isBranch === false || a.id === selectedMerchant.chainId ? 0 : 1;
        const bMain = b.isBranch === false || b.id === selectedMerchant.chainId ? 0 : 1;
        if (aMain !== bMain) return aMain - bMain;
        return (a.branchName || a.name).localeCompare(b.branchName || b.name);
      });
  }, [selectedMerchant, merchants]);

  const currentMainShop: Merchant | null = useMemo(() => {
    if (!selectedMerchant) return null;
    if (!selectedMerchant.chainId) return selectedMerchant;
    return (
      currentChainOutlets.find((o) => o.isBranch === false || o.id === selectedMerchant.chainId) ||
      currentChainOutlets[0] ||
      selectedMerchant
    );
  }, [selectedMerchant, currentChainOutlets]);

  const filteredMerchants = useMemo(() => {
    const allCategoryObjects: MainCategoryItem[] = [
      ...mainCategories.food,
      ...mainCategories.convenience
    ];

    return merchants.filter((m) => {
      if (selectedCityId !== 'all' && m.cityId && m.cityId !== selectedCityId) return false;
      if (typeFilter !== 'all' && m.type !== typeFilter) return false;
      if (categoryFilter !== 'all') {
        const catObj = allCategoryObjects.find(
          (c) =>
            c.name === categoryFilter &&
            (typeFilter === 'all' ||
              (m.type === 'convenience'
                ? mainCategories.convenience.some((mc) => mc.id === c.id && mc.name === c.name)
                : mainCategories.food.some((mf) => mf.id === c.id && mf.name === c.name)))
        );
        const tags = Array.isArray(m.cuisineTags) ? m.cuisineTags : [];
        const matched = catObj
          ? tags.some((t) => categoryMatchesTag(catObj, t))
          : tags.includes(categoryFilter);
        if (!matched) return false;
      }
      if (statusFilter !== 'all' && m.status !== statusFilter) return false;
      if (chainFilter === 'chains_only' && !m.chainId) return false;
      if (chainFilter === 'single_only' && m.chainId) return false;
      if (chainFilter !== 'all' && chainFilter !== 'chains_only' && chainFilter !== 'single_only') {
        if (m.chainId !== chainFilter) return false;
      }
      const sOn = isMerchantServiceOn(m);
      const cObj = cities.find((c) => c.id === m.cityId);
      const eff = effectiveOpen(m, platformTimezone, sOn, cObj?.name);
      if (openFilter === 'open' && !eff.isOpen) return false;
      if (openFilter === 'closed' && eff.isOpen) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const n = (m.name || '').toLowerCase();
        const bn = (m.branchName || '').toLowerCase();
        const bc = (m.branchCode || '').toLowerCase();
        const cn = (m.chainName || '').toLowerCase();
        const o = (m.ownerName || '').toLowerCase();
        const p = (m.phone || '').toLowerCase();
        if (!n.includes(q) && !bn.includes(q) && !bc.includes(q) && !cn.includes(q) && !o.includes(q) && !p.includes(q)) return false;
      }
      return true;
    });
  }, [merchants, selectedCityId, typeFilter, categoryFilter, statusFilter, chainFilter, openFilter, searchQuery, platformTimezone, platformServices, cities, mainCategories]);

  // Group filteredMerchants into expandable chain rows and standalone single shop rows
  const groupedDisplayRows = useMemo(() => {
    const chainMap = new Map<string, Merchant[]>();
    const standaloneRows: Array<{ kind: 'single'; merchant: Merchant }> = [];

    filteredMerchants.forEach((m) => {
      if (m.chainId) {
        const arr = chainMap.get(m.chainId) || [];
        arr.push(m);
        chainMap.set(m.chainId, arr);
      } else {
        standaloneRows.push({ kind: 'single', merchant: m });
      }
    });

    type DisplayRow =
      | { kind: 'single'; sortKey: string; merchant: Merchant }
      | { kind: 'chain'; sortKey: string; chainId: string; chainName: string; mainShop: Merchant; outlets: Merchant[] };

    const rows: DisplayRow[] = [];

    chainMap.forEach((outlets, chainId) => {
      const sorted = [...outlets].sort((a, b) => {
        const aMain = a.isBranch === false || a.id === chainId ? 0 : 1;
        const bMain = b.isBranch === false || b.id === chainId ? 0 : 1;
        if (aMain !== bMain) return aMain - bMain;
        return (a.branchName || a.name).localeCompare(b.branchName || b.name);
      });
      const mainShop = sorted[0];
      const chainName = mainShop.chainName || mainShop.name;
      rows.push({
        kind: 'chain',
        sortKey: chainName.toLowerCase(),
        chainId,
        chainName,
        mainShop,
        outlets: sorted
      });
    });

    standaloneRows.forEach((r) => {
      rows.push({
        kind: 'single',
        sortKey: (r.merchant.name || '').toLowerCase(),
        merchant: r.merchant
      });
    });

    rows.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    return rows;
  }, [filteredMerchants]);

  const [exportModalOpen, setExportModalOpen] = useState(false);

  const handleExportMerchantsWithDateFilter = (startDate?: string, endDate?: string) => {
    let list = [...filteredMerchants];
    if (startDate) {
      const startMs = new Date(`${startDate}T00:00:00`).getTime();
      list = list.filter((m) => {
        const t = m.createdAt?.toMillis ? m.createdAt.toMillis() : new Date(m.createdAt || 0).getTime();
        return t >= startMs;
      });
    }
    if (endDate) {
      const endMs = new Date(`${endDate}T23:59:59`).getTime();
      list = list.filter((m) => {
        const t = m.createdAt?.toMillis ? m.createdAt.toMillis() : new Date(m.createdAt || 0).getTime();
        return t <= endMs;
      });
    }
    const rows = list.map((m) => {
      const eff = effectiveOpen(m, platformTimezone);
      return {
        ID: m.id,
        Name: m.name,
        Owner: m.ownerName,
        Phone: m.phone,
        Type: m.type,
        Status: m.status,
        EffectiveStatus: eff.isOpen ? 'Open' : 'Closed',
        EffectiveReason: eff.reason,
        CommissionRate: m.commissionRate ?? defaultMerchantCommission,
        CreatedAt: m.createdAt?.toDate ? m.createdAt.toDate().toISOString() : m.createdAt || 'N/A'
      };
    });
    exportToCsv(`delivio_merchants_${new Date().toISOString().slice(0, 10)}`, rows);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 dark:text-white tracking-tight">
            Merchant Partners
          </h1>
          <p className="text-sm text-gray-500 dark:text-zinc-400 mt-0.5">
            Manage restaurant & store profiles, live availability, catalog menus, and payouts.
          </p>
        </div>

        <button
          onClick={() => setExportModalOpen(true)}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-gray-700 dark:text-zinc-300 hover:bg-gray-50 text-xs font-bold shadow-xs self-start sm:self-auto"
        >
          <Download className="w-4 h-4" />
          <span>Export Merchants (CSV)</span>
        </button>
      </div>

      {/* Merchant radius (all merchants) Card */}
      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Radio className="w-5 h-5 text-amber-500" />
            <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
              Merchant radius (all merchants)
            </h3>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border border-amber-300 dark:border-amber-700">
              {globalDispatchRadiusKm} km active
            </span>
          </div>
          <p className="text-xs text-gray-500 dark:text-zinc-400">
            How far from a merchant the system looks for riders, in km (default 5).
          </p>
          <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
            Merchants with a Special Radius use their own value.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-auto">
          <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-zinc-800 px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-700">
            <input
              type="number"
              min="0.5"
              max="50"
              step="0.5"
              value={globalSearchRadiusInput}
              onChange={(e) => setGlobalSearchRadiusInput(Number(e.target.value))}
              className="w-16 text-center text-xs font-black bg-transparent text-gray-900 dark:text-white focus:outline-hidden"
            />
            <span className="text-xs font-bold text-gray-400">km</span>
          </div>
          <button
            type="button"
            onClick={() => setConfirmGlobalRadiusModalOpen(true)}
            disabled={savingGlobalRadius}
            className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
          >
            {savingGlobalRadius ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            <span>Save Radius</span>
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3.5 top-3 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search store, branch, code, owner..."
              className="w-full pl-9 pr-4 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            />
          </div>

          <div>
            <select
              value={chainFilter}
              onChange={(e) => setChainFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400 font-semibold"
            >
              <option value="all">All Chains &amp; Shops</option>
              <option value="chains_only">Multi-Outlet Chains Only</option>
              <option value="single_only">Single Shops Only</option>
              {chainOptions.map((c) => (
                <option key={c.chainId} value={c.chainId}>
                  Chain: {c.chainName} ({c.outlets.length} outlets)
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={typeFilter}
              onChange={(e) => {
                setTypeFilter(e.target.value as any);
                setCategoryFilter('all');
              }}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            >
              <option value="all">All Types</option>
              <option value="food">Delivio Food</option>
              <option value="convenience">Delivio Mart</option>
            </select>
          </div>

          <div>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400 font-medium"
            >
              <option value="all">All Categories</option>
              {availableCategoriesForFilter.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active Only</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          <div>
            <select
              value={openFilter}
              onChange={(e) => setOpenFilter(e.target.value as any)}
              className="w-full px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-amber-400"
            >
              <option value="all">All Open/Closed</option>
              <option value="open">Open Now</option>
              <option value="closed">Closed Now</option>
            </select>
          </div>
        </div>

        {/* Toolbar Bottom: Count & Recompute All Best Sellers */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 mt-3 border-t border-gray-100 dark:border-zinc-800">
          <div className="text-xs font-semibold text-gray-500">
            Showing {filteredMerchants.length} of {merchants.length} merchant partners
          </div>
          <button
            type="button"
            onClick={handleRecomputeAllBestSellers}
            disabled={recomputingAll}
            className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-2 shadow-xs self-start sm:self-auto"
            title="Recomputes best sellers ranking for all merchants from delivered orders in the last 30 days"
          >
            {recomputingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" />
            )}
            <span>Recompute All Best Sellers (30 Days)</span>
          </button>
        </div>
      </div>

      {/* Merchants Table */}
      {loading ? (
        <TableSkeleton rows={8} cols={8} />
      ) : (
        <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-gray-50 dark:bg-zinc-850/60 uppercase font-bold text-gray-500 dark:text-zinc-400 border-b border-gray-200 dark:border-zinc-800">
                <tr>
                  <th className="px-4 py-3.5">Store / Business</th>
                  <th className="px-4 py-3.5">Owner & Contact</th>
                  <th className="px-4 py-3.5">Type</th>
                  <th className="px-4 py-3.5">Rating</th>
                  <th className="px-4 py-3.5">Live Status</th>
                  <th className="px-4 py-3.5">POS</th>
                  <th className="px-4 py-3.5">Commission</th>
                  <th className="px-4 py-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 font-medium">
                {groupedDisplayRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="text-center py-12 text-gray-400 text-xs">
                      No matching merchants found.
                    </td>
                  </tr>
                ) : (
                  groupedDisplayRows.map((row) => {
                    if (row.kind === 'chain') {
                      const isExpanded =
                        Boolean(expandedChainIds[row.chainId]) ||
                        (chainFilter !== 'all' && chainFilter !== 'chains_only' && chainFilter !== 'single_only') ||
                        Boolean(searchQuery.trim());
                      const openCount = row.outlets.filter((o) => {
                        if (o.status === 'suspended') return false;
                        const sOn = isMerchantServiceOn(o);
                        const cObj = cities.find((c) => c.id === o.cityId);
                        return effectiveOpen(o, platformTimezone, sOn, cObj?.name).isOpen;
                      }).length;
                      const suspendedCount = row.outlets.filter((o) => o.status === 'suspended').length;
                      const closedCount = row.outlets.length - openCount - suspendedCount;

                      return (
                        <React.Fragment key={`chain-${row.chainId}`}>
                          {/* Expandable Chain Summary Row */}
                          <tr
                            onClick={() =>
                              setExpandedChainIds((prev) => ({
                                ...prev,
                                [row.chainId]: !prev[row.chainId]
                              }))
                            }
                            className="bg-amber-50/40 dark:bg-zinc-850/70 hover:bg-amber-50 dark:hover:bg-zinc-800/80 cursor-pointer transition-colors"
                          >
                            <td className="px-4 py-3.5">
                              <div className="flex items-center gap-3">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedChainIds((prev) => ({
                                      ...prev,
                                      [row.chainId]: !prev[row.chainId]
                                    }));
                                  }}
                                  className="p-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 shrink-0"
                                >
                                  {isExpanded ? (
                                    <ChevronDown className="w-4 h-4" />
                                  ) : (
                                    <ChevronRight className="w-4 h-4" />
                                  )}
                                </button>
                                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold flex items-center justify-center shrink-0 overflow-hidden">
                                  {row.mainShop.logoUrl ? (
                                    <img
                                      src={row.mainShop.logoUrl}
                                      alt={row.chainName}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <Building2 className="w-5 h-5 text-amber-600" />
                                  )}
                                </div>
                                <div>
                                  <div className="font-extrabold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                                    <span>
                                      {row.chainName} - {row.outlets.length} {row.outlets.length === 1 ? 'outlet' : 'outlets'}
                                    </span>
                                    <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-400 text-black">
                                      Chain
                                    </span>
                                    {(() => {
                                      const outletsWithWarnings = row.outlets.filter(
                                        (o) => getMerchantSetupWarnings(o).length > 0
                                      );
                                      if (outletsWithWarnings.length === 0) return null;
                                      return (
                                        <span
                                          title={`${outletsWithWarnings.length} outlet(s) missing coordinates or valid city`}
                                          className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-400"
                                        >
                                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                                          <span>{outletsWithWarnings.length} setup warning</span>
                                        </span>
                                      );
                                    })()}
                                  </div>
                                  <div className="text-[10px] text-gray-500 dark:text-zinc-400">
                                    Click to {isExpanded ? 'collapse' : 'expand'} outlets
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="font-semibold text-gray-900 dark:text-white">
                                {row.mainShop.ownerName || '—'}
                              </div>
                              <div className="text-[11px] text-gray-400">{row.mainShop.email || row.mainShop.phone}</div>
                            </td>
                            <td className="px-4 py-3.5">
                              <span className="capitalize px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-zinc-200">
                                {row.mainShop.type}
                              </span>
                            </td>
                            <td className="px-4 py-3.5">
                              {(() => {
                                const totalCount = row.outlets.reduce((acc, o) => acc + (Number(o.ratingCount) || 0), 0);
                                const totalSum = row.outlets.reduce((acc, o) => acc + (Number(o.ratingSum) || 0), 0);
                                if (totalCount > 0) {
                                  return (
                                    <span className="inline-flex items-center gap-1 font-bold text-gray-900 dark:text-white tabular-nums whitespace-nowrap">
                                      <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                                      <span>{(totalSum / totalCount).toFixed(1)}</span>
                                      <span className="text-gray-400 font-medium">({totalCount})</span>
                                    </span>
                                  );
                                }
                                return <span className="text-[11px] text-gray-400 whitespace-nowrap">No ratings yet</span>;
                              })()}
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                                {openCount > 0 && (
                                  <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                    {openCount} Open
                                  </span>
                                )}
                                {closedCount > 0 && (
                                  <span className="px-2 py-0.5 rounded-full bg-gray-200 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300">
                                    {closedCount} Closed
                                  </span>
                                )}
                                {suspendedCount > 0 && (
                                  <span className="px-2 py-0.5 rounded-full bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300">
                                    {suspendedCount} Suspended
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 whitespace-nowrap">
                              {(() => {
                                const activeDates = row.outlets
                                  .map((o) => posLastSaleMap[o.id])
                                  .filter((d): d is Date => Boolean(d));
                                if (activeDates.length === 0) {
                                  return <span className="text-[11px] text-gray-400">Not used</span>;
                                }
                                const latest = activeDates.reduce((a, b) => (b > a ? b : a));
                                return (
                                  <div className="flex flex-col">
                                    <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400 text-[11px]">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                      <span>Active ({activeDates.length}/{row.outlets.length})</span>
                                    </span>
                                    <span className="text-[10px] text-gray-400">
                                      {formatRelativeTime(latest)}
                                    </span>
                                  </div>
                                );
                              })()}
                            </td>
                            <td className="px-4 py-3.5 font-bold text-amber-600">
                              {(() => {
                                const rates = Array.from(new Set(row.outlets.map((o) => o.commissionRate ?? defaultMerchantCommission)));
                                return rates.length === 1 ? `${rates[0]}%` : `${Math.min(...rates)}–${Math.max(...rates)}%`;
                              })()}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedMerchant(row.mainShop);
                                  setActiveTab('outlets');
                                }}
                                className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 hover:bg-amber-200 transition-colors"
                              >
                                Manage Chain &rarr;
                              </button>
                            </td>
                          </tr>

                          {/* Nested Outlet Rows */}
                          {isExpanded &&
                            row.outlets.map((m) => (
                              <tr
                                key={m.id}
                                onClick={() => setSelectedMerchant(m)}
                                className="bg-gray-50/40 dark:bg-zinc-900/40 hover:bg-amber-50/60 dark:hover:bg-zinc-800/60 cursor-pointer transition-colors"
                              >
                                <td className="px-4 py-3 pl-12">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-2 h-2 rounded-full bg-amber-400 shrink-0" />
                                    <div>
                                      <div className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                        <span>{formatShopDisplayName(m, false)}</span>
                                        {(() => {
                                          const warnings = getMerchantSetupWarnings(m);
                                          if (warnings.length === 0) return null;
                                          return (
                                            <span
                                              title={warnings.join(' • ')}
                                              className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-400"
                                            >
                                              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                              <span className="sr-only">{warnings.join(' • ')}</span>
                                            </span>
                                          );
                                        })()}
                                        {m.branchCode && (
                                          <span className="px-1.5 py-0.5 rounded bg-zinc-200 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 font-mono text-[10px] font-bold">
                                            {m.branchCode}
                                          </span>
                                        )}
                                        {(m.isBranch === false || m.id === row.chainId) && (
                                          <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[9px] font-extrabold uppercase">
                                            Main
                                          </span>
                                        )}
                                        {m.branchSetupDone === false && (
                                          <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300 text-[9px] font-bold">
                                            Setup pending
                                          </span>
                                        )}
                                      </div>
                                      <div className="text-[10px] text-gray-400 truncate max-w-[240px]">
                                        {m.address || 'No address set'}
                                      </div>
                                    </div>
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="font-semibold text-gray-900 dark:text-white">
                                    {m.ownerName || '—'}
                                  </div>
                                  <div className="text-[11px] text-gray-400">{m.phone || '—'}</div>
                                </td>
                                <td className="px-4 py-3">
                                  <span className="capitalize px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-zinc-200">
                                    {m.type}
                                  </span>
                                </td>
                                <td className="px-4 py-3">
                                  {(() => {
                                    const r = getMerchantRealRating(m);
                                    return r.hasRatings ? (
                                      <span className="inline-flex items-center gap-1 font-bold text-gray-900 dark:text-white tabular-nums whitespace-nowrap">
                                        <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                                        <span>{r.avg}</span>
                                        <span className="text-gray-400 font-medium">({r.count})</span>
                                      </span>
                                    ) : (
                                      <span className="text-[11px] text-gray-400 whitespace-nowrap">No ratings yet</span>
                                    );
                                  })()}
                                </td>
                                <td className="px-4 py-3">
                                  {(() => {
                                    const sOn = isMerchantServiceOn(m);
                                    const cObj = cities.find((c) => c.id === m.cityId);
                                    const eff = effectiveOpen(m, platformTimezone, sOn, cObj?.name);
                                    const isSuspended = m.status === 'suspended';
                                    return (
                                      <div className="flex flex-col gap-1">
                                        <div className="flex items-center gap-1.5" title={eff.reason}>
                                          <span
                                            className={`w-2 h-2 rounded-full shrink-0 ${
                                              isSuspended
                                                ? 'bg-red-500'
                                                : eff.isOpen
                                                ? 'bg-emerald-500'
                                                : 'bg-gray-400'
                                            }`}
                                          />
                                          <span
                                            className={`font-bold ${
                                              isSuspended
                                                ? 'text-red-600 dark:text-red-400'
                                                : eff.isOpen
                                                ? 'text-emerald-700 dark:text-emerald-400'
                                                : 'text-gray-700 dark:text-zinc-300'
                                            }`}
                                          >
                                            {isSuspended ? 'Suspended' : eff.isOpen ? 'Open' : 'Closed'}
                                          </span>
                                        </div>
                                        <span className="text-[10px] text-gray-500 dark:text-zinc-400 truncate max-w-[180px]" title={eff.reason}>
                                          {eff.reason}
                                        </span>
                                      </div>
                                    );
                                  })()}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  {posLastSaleMap[m.id] ? (
                                    <div className="flex flex-col">
                                      <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400 text-[11px]">
                                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                        <span>Active</span>
                                      </span>
                                      <span className="text-[10px] text-gray-400">
                                        {formatRelativeTime(posLastSaleMap[m.id]!)}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-[11px] text-gray-400">Not used</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 font-bold text-amber-600">
                                  <span>{m.commissionRate ?? defaultMerchantCommission}%</span>
                                  {m.commissionRate == null && (
                                    <span className="ml-1 text-[10px] font-medium text-gray-400">(default)</span>
                                  )}
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <div className="flex items-center justify-end gap-1.5">
                                    {(() => {
                                      const isForceClosed = Boolean(
                                        m.closedUntil &&
                                        parseDate(m.closedUntil) &&
                                        new Date().getTime() < parseDate(m.closedUntil)!.getTime()
                                      );
                                      if (isForceClosed) {
                                        return (
                                          <button
                                            type="button"
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              handleReopenMerchant(m);
                                            }}
                                            className="px-2 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100"
                                          >
                                            Reopen
                                          </button>
                                        );
                                      }
                                      return (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleForceCloseMerchant(m);
                                          }}
                                          className="px-2 py-1 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800 hover:bg-amber-100"
                                        >
                                          Force close
                                        </button>
                                      );
                                    })()}
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setSelectedMerchant(m);
                                      }}
                                      className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                                    >
                                      Manage &rarr;
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                        </React.Fragment>
                      );
                    }

                    const m = row.merchant;
                    return (
                      <tr
                        key={m.id}
                        onClick={() => setSelectedMerchant(m)}
                        className="hover:bg-amber-50/50 dark:hover:bg-zinc-800/50 cursor-pointer transition-colors"
                      >
                        <td className="px-4 py-3">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 font-bold flex items-center justify-center shrink-0 overflow-hidden">
                              {m.logoUrl ? (
                                <img
                                  src={m.logoUrl}
                                  alt={m.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <Store className="w-5 h-5 text-amber-600" />
                              )}
                            </div>
                            <div>
                              <div className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                <span>{formatShopDisplayName(m, true)}</span>
                                {(() => {
                                  const warnings = getMerchantSetupWarnings(m);
                                  if (warnings.length === 0) return null;
                                  return (
                                    <span
                                      title={warnings.join(' • ')}
                                      className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-700 dark:text-amber-400"
                                    >
                                      <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                      <span className="sr-only">{warnings.join(' • ')}</span>
                                    </span>
                                  );
                                })()}
                              </div>
                              <div className="text-[10px] text-gray-400 truncate max-w-[180px]">
                                {m.address || 'No address set'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-gray-900 dark:text-white">
                            {m.ownerName || '—'}
                          </div>
                          <div className="text-[11px] text-gray-400">{m.phone}</div>
                        </td>
                        <td className="px-4 py-3">
                          <span className="capitalize px-2 py-0.5 rounded-md text-[10px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-zinc-200">
                            {m.type}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {(() => {
                            const r = getMerchantRealRating(m);
                            return r.hasRatings ? (
                              <span className="inline-flex items-center gap-1 font-bold text-gray-900 dark:text-white tabular-nums whitespace-nowrap">
                                <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400 shrink-0" />
                                <span>{r.avg}</span>
                                <span className="text-gray-400 font-medium">({r.count})</span>
                              </span>
                            ) : (
                              <span className="text-[11px] text-gray-400 whitespace-nowrap">No ratings yet</span>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3">
                          {(() => {
                            const sOn = isMerchantServiceOn(m);
                            const cObj = cities.find((c) => c.id === m.cityId);
                            const eff = effectiveOpen(m, platformTimezone, sOn, cObj?.name);
                            const isSuspended = m.status === 'suspended';
                            return (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center gap-1.5" title={eff.reason}>
                                  <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${
                                      isSuspended
                                        ? 'bg-red-500'
                                        : eff.isOpen
                                        ? 'bg-emerald-500'
                                        : 'bg-gray-400'
                                    }`}
                                  />
                                  <span
                                    className={`font-bold ${
                                      isSuspended
                                        ? 'text-red-600 dark:text-red-400'
                                        : eff.isOpen
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-gray-700 dark:text-zinc-300'
                                    }`}
                                  >
                                    {isSuspended ? 'Suspended' : eff.isOpen ? 'Open' : 'Closed'}
                                  </span>
                                </div>
                                {!sOn && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-md text-[9px] font-extrabold bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border border-red-300 w-fit">
                                    <AlertTriangle className="w-2.5 h-2.5 text-red-500" />
                                    <span>Service off in {cObj?.name || 'city'}</span>
                                  </span>
                                )}
                                <span
                                  className="text-[10px] text-gray-500 dark:text-zinc-400 truncate max-w-[200px]"
                                  title={eff.reason}
                                >
                                  {eff.reason}
                                </span>
                              </div>
                            );
                          })()}
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">
                          {posLastSaleMap[m.id] ? (
                            <div className="flex flex-col">
                              <span className="inline-flex items-center gap-1 font-bold text-emerald-700 dark:text-emerald-400 text-[11px]">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                <span>Active</span>
                              </span>
                              <span className="text-[10px] text-gray-400">
                                {formatRelativeTime(posLastSaleMap[m.id]!)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-gray-400">Not used</span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-bold text-amber-600">
                          <span>{m.commissionRate ?? defaultMerchantCommission}%</span>
                          {m.commissionRate == null && (
                            <span className="ml-1 text-[10px] font-medium text-gray-400">(default)</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {(() => {
                              const isForceClosed = Boolean(
                                m.closedUntil &&
                                parseDate(m.closedUntil) &&
                                new Date().getTime() < parseDate(m.closedUntil)!.getTime()
                              );
                              if (isForceClosed) {
                                return (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleReopenMerchant(m);
                                    }}
                                    title="Clear closedUntil and reopen this merchant"
                                    className="px-2 py-1 rounded-lg text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-100 transition-colors"
                                  >
                                    Reopen
                                  </button>
                                );
                              }
                              return (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleForceCloseMerchant(m);
                                  }}
                                  title="Force close until next opening or 2100-01-01"
                                  className="px-2 py-1 rounded-lg text-[11px] font-bold bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800 hover:bg-amber-100 transition-colors"
                                >
                                  Force close
                                </button>
                              );
                            })()}
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedMerchant(m);
                              }}
                              className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 transition-colors"
                            >
                              Manage &rarr;
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Selected Merchant Detail Drawer */}
      {selectedMerchant && (
        <div className="fixed inset-0 z-50 overflow-hidden flex justify-end bg-black/60 backdrop-blur-xs">
          <div
            className="w-full max-w-3xl bg-white dark:bg-zinc-950 border-l border-gray-200 dark:border-zinc-800 shadow-2xl flex flex-col h-full animate-in slide-in-from-right duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="p-5 border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950 text-amber-800 font-bold flex items-center justify-center overflow-hidden shrink-0">
                  {selectedMerchant.logoUrl ? (
                    <img
                      src={selectedMerchant.logoUrl}
                      alt={selectedMerchant.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Store className="w-6 h-6 text-amber-600" />
                  )}
                </div>
                <div>
                  <h3 className="font-extrabold text-lg text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                    <span>{formatShopDisplayName(selectedMerchant, true)}</span>
                    {selectedMerchant.chainId && (
                      <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                        {selectedMerchant.isBranch === false || selectedMerchant.id === selectedMerchant.chainId
                          ? 'Main Shop'
                          : 'Branch Outlet'}
                      </span>
                    )}
                    {(() => {
                      const sOn = isMerchantServiceOn(selectedMerchant);
                      const cObj = cities.find((c) => c.id === selectedMerchant.cityId);
                      const eff = effectiveOpen(selectedMerchant, platformTimezone, sOn, cObj?.name);
                      return (
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            title={eff.reason}
                            className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full flex items-center gap-1.5 ${
                              eff.isOpen
                                ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300'
                                : 'bg-gray-100 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300 border border-gray-300'
                            }`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${eff.isOpen ? 'bg-emerald-500' : 'bg-gray-400'}`} />
                            <span>{eff.isOpen ? 'Open' : 'Closed'}</span>
                            <span className="font-normal opacity-80">({eff.reason})</span>
                          </span>
                          {!sOn && (
                            <span className="text-[10px] font-extrabold px-2 py-0.5 rounded-full bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300 border border-red-300 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3 text-red-500" />
                              <span>Service off in {cObj?.name || 'city'}</span>
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </h3>
                  <p className="text-xs text-gray-400 flex items-center gap-2 flex-wrap">
                    <span>ID: {selectedMerchant.id}</span>
                    {selectedMerchant.chainId && (
                      <span>• Chain: <code className="font-mono text-amber-600">{selectedMerchant.chainId}</code></span>
                    )}
                    <span>•</span>
                    {(() => {
                      const r = getMerchantRealRating(selectedMerchant);
                      return r.hasRatings ? (
                        <span className="inline-flex items-center gap-1 font-bold text-gray-700 dark:text-zinc-200 tabular-nums">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          <span>{r.avg} ({r.count})</span>
                        </span>
                      ) : (
                        <span>No ratings yet</span>
                      );
                    })()}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {(() => {
                  const isForceClosed = Boolean(
                    selectedMerchant.closedUntil &&
                    parseDate(selectedMerchant.closedUntil) &&
                    new Date().getTime() < parseDate(selectedMerchant.closedUntil)!.getTime()
                  );
                  if (isForceClosed) {
                    return (
                      <button
                        type="button"
                        onClick={() => handleReopenMerchant(selectedMerchant)}
                        className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow-xs transition-colors"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Reopen</span>
                      </button>
                    );
                  }
                  return (
                    <button
                      type="button"
                      onClick={() => handleForceCloseMerchant(selectedMerchant)}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1.5 shadow-xs transition-colors"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Force close</span>
                    </button>
                  );
                })()}

                <button
                  onClick={() => setSelectedMerchant(null)}
                  className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Navigation Tabs */}
            <div className="flex border-b border-gray-200 dark:border-zinc-800 px-5 pt-2 overflow-x-auto">
              {[
                { id: 'details', label: 'Details' },
                { id: 'outlets', label: selectedMerchant.chainId ? `Outlets (${currentChainOutlets.length})` : 'Outlets' },
                { id: 'status', label: 'Status & Hours' },
                { id: 'wallet', label: 'Wallet' },
                { id: 'location', label: 'Location Map' },
                { id: 'specialRadius', label: 'Special Radius' },
                { id: 'menu', label: `Menu (${menuItems.length})` },
                { id: 'vouchers', label: 'Vouchers' },
                { id: 'reviews', label: `Reviews (${merchantReviews.length})` },
                { id: 'orders', label: 'Orders & Payouts' },
                { id: 'pos', label: 'POS' },
                { id: 'changes', label: `Change Requests (${changeRequests.length})` },
                { id: 'history', label: 'Edit History' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`pb-3 text-xs font-bold border-b-2 mr-5 whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? 'border-amber-500 text-amber-600 dark:text-amber-400'
                      : 'border-transparent text-gray-500 hover:text-gray-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Tab Contents */}
            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* TAB 1: DETAILS */}
              {activeTab === 'details' && (
                <div className="space-y-5">
                  {/* Customer Visibility Diagnostic */}
                  <CustomerVisibilityCheckPanel
                    merchant={selectedMerchant}
                    cities={cities}
                    platformServices={platformServices}
                    platformTimezone={platformTimezone}
                    globalDispatchRadiusKm={globalDispatchRadiusKm}
                    onFixCity={(matched) => handleFixMerchantCity(matched)}
                    fixingCity={fixingCity}
                  />

                  {/* Best Sellers Card */}
                  <div className="p-4 rounded-2xl border border-amber-300 dark:border-amber-900/60 bg-gradient-to-r from-amber-50 to-amber-100/30 dark:from-amber-950/20 dark:to-zinc-900 shadow-xs space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <div className="p-2 rounded-xl bg-amber-400 text-black shadow-xs shrink-0 mt-0.5">
                          <Sparkles className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="text-xs font-extrabold text-gray-900 dark:text-white uppercase tracking-wider">
                              Best Sellers (Last 30 Days)
                            </h4>
                            {bestSellers && (
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                {bestSellers.items?.length || 0} items ranked
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-gray-600 dark:text-zinc-400 mt-0.5">
                            {bestSellers
                              ? `Aggregated from ${bestSellers.orderCount || 0} delivered order(s) in the past 30 days. Last updated ${formatRelativeTime(bestSellers.recomputedAt)}.`
                              : 'No best sellers calculated yet. Click recompute to scan delivered orders from the last 30 days.'}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={handleRecomputeSingleBestSellers}
                        disabled={recomputingSingle}
                        className="delivio-btn-yellow px-3.5 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs shrink-0"
                      >
                        {recomputingSingle ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
                        <span>Recompute Best Sellers</span>
                      </button>
                    </div>

                    {bestSellers && bestSellers.items && bestSellers.items.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 pt-1">
                        {bestSellers.items.slice(0, 6).map((item: BestSellerItem, idx: number) => (
                          <div
                            key={item.id || idx}
                            className="p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200/70 dark:border-zinc-800 text-xs flex items-center justify-between shadow-2xs"
                          >
                            <div className="flex items-center gap-2 overflow-hidden pr-2">
                              <span className="w-5 h-5 rounded-full bg-amber-400 text-black font-extrabold text-[10px] flex items-center justify-center shrink-0">
                                #{idx + 1}
                              </span>
                              <span className="font-bold text-gray-900 dark:text-white truncate" title={item.name}>
                                {item.name}
                              </span>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="font-extrabold text-gray-900 dark:text-white block">
                                {item.qty} sold
                              </span>
                              <span className="text-[10px] text-emerald-600 font-bold block">
                                ₱{Number(item.revenue || 0).toLocaleString()}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : bestSellers && (
                      <div className="text-xs text-gray-500 italic p-2 bg-white dark:bg-zinc-900 rounded-xl border border-gray-100 dark:border-zinc-800">
                        No items were ordered from delivered orders in the last 30 days.
                      </div>
                    )}
                  </div>

                  <form onSubmit={handleSaveDetails} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                        Shop Name
                      </label>
                      <input
                        type="text"
                        value={shopName}
                        onChange={(e) => setShopName(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                        Owner Name
                      </label>
                      <input
                        type="text"
                        value={ownerName}
                        onChange={(e) => setOwnerName(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                        Contact Phone
                      </label>
                      <input
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                      />
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400">
                          Commission fee (%)
                        </label>
                        <button
                          type="button"
                          role="switch"
                          aria-checked={useDefaultCommission}
                          onClick={() => {
                            const next = !useDefaultCommission;
                            setUseDefaultCommission(next);
                            if (next) {
                              setCommissionRateInput('');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 text-[11px] font-bold text-gray-700 dark:text-zinc-300 cursor-pointer"
                        >
                          <span
                            className={`w-8 h-4 rounded-full p-0.5 transition-colors flex items-center ${
                              useDefaultCommission ? 'bg-amber-500 justify-end' : 'bg-gray-300 dark:bg-zinc-700 justify-start'
                            }`}
                          >
                            <span className="w-3 h-3 rounded-full bg-white shadow-xs" />
                          </span>
                          <span>Use default ({defaultMerchantCommission}%)</span>
                        </button>
                      </div>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.1"
                        disabled={useDefaultCommission}
                        value={useDefaultCommission ? '' : commissionRateInput}
                        onChange={(e) => {
                          setCommissionRateInput(e.target.value);
                          if (useDefaultCommission) setUseDefaultCommission(false);
                        }}
                        placeholder={`Using platform default: ${defaultMerchantCommission}%`}
                        className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-amber-600 font-bold disabled:bg-gray-100 dark:disabled:bg-zinc-900 disabled:text-gray-400"
                      />
                      <span className="text-[10px] text-gray-400 mt-1 block">
                        {useDefaultCommission || commissionRateInput.trim() === ''
                          ? `Blank or switch on uses settings/commission.merchantDefault (${defaultMerchantCommission}%).`
                          : `Custom commission override: ${commissionRateInput}%`}
                      </span>
                    </div>
                  </div>

                  {/* City Dropdown + Text City Fix */}
                  <div>
                    <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                      City
                    </label>
                    <select
                      value={editCityId}
                      onChange={(e) => setEditCityId(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-semibold text-gray-900 dark:text-white"
                    >
                      <option value="">Select City</option>
                      {editCityId && cities.length > 0 && !isExistingCityId(editCityId, cities) && (
                        <option value={editCityId}>
                          {editCityId} (unmatched text)
                        </option>
                      )}
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>

                    {selectedMerchant.cityId &&
                      cities.length > 0 &&
                      !isExistingCityId(selectedMerchant.cityId, cities) && (() => {
                        const proposedCity = findMatchingCity(selectedMerchant.cityId, cities);
                        return (
                          <div className="mt-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-bold text-amber-900 dark:text-amber-200">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                              <span>City saved as text: {selectedMerchant.cityId}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleFixMerchantCity(proposedCity)}
                              disabled={fixingCity}
                              title={
                                proposedCity
                                  ? `Match to ${proposedCity.name} (${proposedCity.id})`
                                  : 'Try auto-matching city'
                              }
                              className="px-3 py-1 rounded-lg bg-amber-400 hover:bg-amber-500 text-black text-[11px] font-extrabold flex items-center gap-1 shadow-2xs disabled:opacity-50"
                            >
                              {fixingCity ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Wrench className="w-3 h-3" />
                              )}
                              <span>Fix</span>
                            </button>
                          </div>
                        );
                      })()}
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                      Store Email Address
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                    />
                    <div className="mt-1.5 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 flex items-start gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                      <span>This does not change the merchant's login email.</span>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                      Store Description
                    </label>
                    <textarea
                      rows={2}
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="w-full px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                      Logo Image URL
                    </label>
                    <input
                      type="url"
                      value={logoUrl}
                      onChange={(e) => setLogoUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                    />
                  </div>

                  {/* Shop Categories (cuisineTags) Multi-Select */}
                  <div className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-900/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <label className="block text-xs font-extrabold uppercase text-gray-700 dark:text-zinc-300">
                          Shop categories
                        </label>
                        <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                          Active {selectedMerchant.type === 'convenience' ? 'Convenience' : 'Food'} categories shown on the customer home screen.
                        </p>
                      </div>
                      {(() => {
                        const groupCats =
                          selectedMerchant.type === 'convenience'
                            ? mainCategories.convenience
                            : mainCategories.food;
                        const activeCats = groupCats.filter((c) => c.active !== false);
                        const hasMatchingActive = selectedCuisineTags.some((tag) =>
                          activeCats.some((c) => categoryMatchesTag(c, tag))
                        );
                        if (hasMatchingActive) return null;
                        return (
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-amber-100 text-amber-900 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                            Others
                          </span>
                        );
                      })()}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {(selectedMerchant.type === 'convenience'
                        ? mainCategories.convenience
                        : mainCategories.food
                      )
                        .filter((c) => c.active !== false)
                        .map((cat) => {
                          const isSelected = selectedCuisineTags.includes(cat.name);
                          return (
                            <button
                              key={cat.id}
                              type="button"
                              onClick={() => {
                                setSelectedCuisineTags((prev) =>
                                  prev.includes(cat.name)
                                    ? prev.filter((name) => name !== cat.name)
                                    : [...prev, cat.name]
                                );
                              }}
                              className={`px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-2 transition-colors ${
                                isSelected
                                  ? 'border-amber-500 bg-amber-100 text-amber-950 dark:bg-amber-950/60 dark:text-amber-200 dark:border-amber-700'
                                  : 'border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-700'
                              }`}
                            >
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center border ${
                                  isSelected
                                    ? 'bg-amber-500 border-amber-500 text-white'
                                    : 'border-gray-300 dark:border-zinc-600'
                                }`}
                              >
                                {isSelected && <Check className="w-3 h-3" />}
                              </span>
                              {cat.imageUrl && (
                                <img
                                  src={cat.imageUrl}
                                  alt={cat.name}
                                  referrerPolicy="no-referrer"
                                  className="w-4 h-4 rounded object-contain shrink-0"
                                />
                              )}
                              <span>{cat.name}</span>
                            </button>
                          );
                        })}
                    </div>

                    {selectedCuisineTags.length === 0 && (
                      <p className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                        No matching active category selected — this shop will appear under <strong>Others</strong>.
                      </p>
                    )}
                  </div>

                  <div className="flex justify-end pt-2">
                    <button
                      type="submit"
                      disabled={savingDetails}
                      className="delivio-btn-yellow px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2"
                    >
                      {savingDetails && <Loader2 className="w-4 h-4 animate-spin" />}
                      Save Store Details
                    </button>
                  </div>
                </form>

                  {/* Owner & Outlets PIN Security Card */}
                  <div className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-amber-500" />
                        <h4 className="font-extrabold text-xs uppercase tracking-wider text-gray-900 dark:text-white">
                          Owner Account &amp; Outlets PIN
                        </h4>
                        {loadingOwnerPin ? (
                          <Loader2 className="w-3 h-3 animate-spin text-gray-400" />
                        ) : ownerPinSet ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                            Outlets PIN Active
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-200 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300">
                            No PIN Set
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                        Owner UID: <code className="font-mono">{selectedMerchant.ownerUid || selectedMerchant.id}</code>
                        {selectedMerchant.chainId && ' • Shared login across all outlets in this chain.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setConfirmResetPinOpen(true)}
                      disabled={resettingPin}
                      className="px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 text-xs font-bold hover:bg-amber-100 transition-colors flex items-center gap-1.5 self-start sm:self-auto shrink-0"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Reset Outlets PIN</span>
                    </button>
                  </div>
              </div>
            )}

              {/* TAB: OUTLETS */}
              {activeTab === 'outlets' && (
                <div className="space-y-5">
                  {/* Owner Section & Actions */}
                  <div className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <Building2 className="w-4 h-4 text-amber-500" />
                        <h4 className="font-extrabold text-xs uppercase tracking-wider text-gray-900 dark:text-white">
                          {selectedMerchant.chainId
                            ? `${selectedMerchant.chainName || selectedMerchant.name} — Chain Outlets (${currentChainOutlets.length})`
                            : `${selectedMerchant.name} — Single Shop`}
                        </h4>
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                        Owner: <strong>{selectedMerchant.ownerName || selectedMerchant.email || 'Owner'}</strong> (<code className="font-mono">{selectedMerchant.ownerUid || selectedMerchant.id}</code>)
                        {' • '}
                        {loadingOwnerPin ? 'Checking PIN...' : ownerPinSet ? 'Outlets PIN configured' : 'Outlets PIN not set'}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setConfirmResetPinOpen(true)}
                        disabled={resettingPin}
                        className="px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-800 dark:text-zinc-200 text-xs font-bold hover:bg-gray-100 dark:hover:bg-zinc-700 flex items-center gap-1.5"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                        <span>Reset Outlets PIN</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setAddOutletModalOpen(true)}
                        className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-extrabold flex items-center gap-1.5 shadow-xs"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{selectedMerchant.chainId ? 'Add outlet' : 'Add the first outlet'}</span>
                      </button>
                    </div>
                  </div>

                  {!selectedMerchant.chainId ? (
                    <div className="p-8 rounded-2xl border border-dashed border-amber-300 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/10 text-center space-y-3">
                      <div className="w-12 h-12 rounded-2xl bg-amber-100 dark:bg-amber-950 text-amber-600 flex items-center justify-center mx-auto">
                        <Building2 className="w-6 h-6" />
                      </div>
                      <div className="max-w-md mx-auto space-y-1.5">
                        <h5 className="font-extrabold text-sm text-gray-900 dark:text-white">
                          This shop currently operates as a single location
                        </h5>
                        <p className="text-xs text-gray-600 dark:text-zinc-400 leading-relaxed">
                          Adding an outlet converts <strong>{selectedMerchant.name}</strong> into a multi-branch chain. All branches share the owner's single login (email and password), while keeping their own branch name, code, address, hours, wallet, and menu.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAddOutletModalOpen(true)}
                        className="delivio-btn-yellow px-5 py-2.5 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 shadow-xs"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Add the first outlet</span>
                      </button>
                    </div>
                  ) : loadingOutletsStats ? (
                    <div className="py-10 text-center text-xs text-gray-400">
                      <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                      Loading outlets overview...
                    </div>
                  ) : (
                    <div className="border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-xs">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-gray-50 dark:bg-zinc-850/60 uppercase font-bold text-gray-500 dark:text-zinc-400 border-b border-gray-200 dark:border-zinc-800">
                            <tr>
                              <th className="px-4 py-3">Branch Name</th>
                              <th className="px-4 py-3">Code</th>
                              <th className="px-4 py-3">Phone</th>
                              <th className="px-4 py-3">Status</th>
                              <th className="px-4 py-3">Orders Today</th>
                              <th className="px-4 py-3">Wallet Balance</th>
                              <th className="px-4 py-3 text-right">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 font-medium">
                            {currentChainOutlets.map((o) => {
                              const isMain = o.isBranch === false || o.id === selectedMerchant.chainId;
                              const isCurrent = o.id === selectedMerchant.id;
                              const orderCount = outletOrderCountMap[o.id] || 0;
                              const ordersToday = outletOrdersTodayMap[o.id] || 0;
                              const sOn = isMerchantServiceOn(o);
                              const cObj = cities.find((c) => c.id === o.cityId);
                              const eff = effectiveOpen(o, platformTimezone, sOn, cObj?.name);

                              return (
                                <tr
                                  key={o.id}
                                  className={isCurrent ? 'bg-amber-50/50 dark:bg-amber-950/20' : 'hover:bg-gray-50 dark:hover:bg-zinc-800/40'}
                                >
                                  <td className="px-4 py-3">
                                    <div className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                      <span>{o.branchName || (o.branchSetupDone === false ? 'Pending setup' : o.name)}</span>
                                      {isMain && (
                                        <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 text-[9px] font-extrabold uppercase">
                                          Main
                                        </span>
                                      )}
                                      {isCurrent && (
                                        <span className="px-1.5 py-0.5 rounded bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-200 text-[9px] font-bold">
                                          Viewing
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-gray-400 truncate max-w-[180px]">{o.address || 'No address'}</div>
                                  </td>
                                  <td className="px-4 py-3">
                                    {o.branchCode ? (
                                      <span className="px-2 py-0.5 rounded bg-zinc-100 dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 font-mono font-bold text-[11px] text-gray-900 dark:text-white">
                                        {o.branchCode}
                                      </span>
                                    ) : (
                                      <span className="text-[10px] text-amber-600 italic">Not set</span>
                                    )}
                                  </td>
                                  <td className="px-4 py-3 text-gray-600 dark:text-zinc-300">
                                    {o.phone || '—'}
                                  </td>
                                  <td className="px-4 py-3">
                                    <div className="flex flex-col gap-0.5">
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold w-fit ${
                                          o.status === 'suspended'
                                            ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                                            : eff.isOpen
                                            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                                            : 'bg-gray-100 text-gray-700 dark:bg-zinc-800 dark:text-zinc-300'
                                        }`}
                                      >
                                        {o.status === 'suspended' ? 'Deactivated' : eff.isOpen ? 'Active • Open' : 'Active • Closed'}
                                      </span>
                                    </div>
                                  </td>
                                  <td className="px-4 py-3 font-extrabold text-gray-900 dark:text-white">
                                    {ordersToday}
                                  </td>
                                  <td className="px-4 py-3 font-bold text-emerald-600">
                                    ₱{Number(o.walletBalance || 0).toFixed(2)}
                                  </td>
                                  <td className="px-4 py-3 text-right">
                                    <div className="flex items-center justify-end gap-1 flex-wrap">
                                      {!isCurrent && (
                                        <button
                                          type="button"
                                          onClick={() => setSelectedMerchant(o)}
                                          className="px-2 py-1 rounded-lg text-[11px] font-bold text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/40"
                                        >
                                          Open
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() => setEditOutletTarget(o)}
                                        className="px-2 py-1 rounded-lg text-[11px] font-bold bg-gray-100 dark:bg-zinc-800 text-gray-700 dark:text-zinc-200 hover:bg-gray-200"
                                      >
                                        Edit
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleToggleDeactivateOutlet(o)}
                                        className={`px-2 py-1 rounded-lg text-[11px] font-bold ${
                                          o.status === 'suspended'
                                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 hover:bg-emerald-100'
                                            : 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 hover:bg-amber-100'
                                        }`}
                                      >
                                        {o.status === 'suspended' ? 'Activate' : 'Deactivate'}
                                      </button>
                                      {!isMain && orderCount === 0 && (
                                        <button
                                          type="button"
                                          onClick={() => setOutletToDelete(o)}
                                          className="px-2 py-1 rounded-lg text-[11px] font-bold bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-300 hover:bg-red-100"
                                        >
                                          Delete
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: STATUS & OPERATING HOURS */}
              {activeTab === 'status' && (
                <div className="space-y-6">
                  {/* Effective Live Status Indicator Card */}
                  {(() => {
                    const eff = effectiveOpen(selectedMerchant, platformTimezone);
                    const isForceClosed = Boolean(
                      selectedMerchant.closedUntil &&
                      parseDate(selectedMerchant.closedUntil) &&
                      new Date().getTime() < parseDate(selectedMerchant.closedUntil)!.getTime()
                    );
                    const nextOpening = getNextOpeningDate(selectedMerchant, platformTimezone);

                    return (
                      <div className="space-y-3">
                        <div
                          className={`p-4 rounded-2xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                            eff.isOpen
                              ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                              : 'bg-gray-50 dark:bg-zinc-900 border-gray-200 dark:border-zinc-800'
                          }`}
                        >
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <span
                                className={`w-3 h-3 rounded-full ${
                                  eff.isOpen ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
                                }`}
                              />
                              <span className="font-extrabold text-sm text-gray-900 dark:text-white">
                                Effective Status: {eff.isOpen ? 'OPEN FOR ORDERS' : 'CLOSED TO CUSTOMERS'}
                              </span>
                            </div>
                            <p className="text-xs text-gray-600 dark:text-zinc-400">
                              Reason: <strong className="text-gray-900 dark:text-white">{eff.reason}</strong> (Timezone: <code className="font-mono text-amber-600">{platformTimezone}</code>)
                            </p>
                          </div>

                          <span
                            className={`self-start sm:self-auto px-3 py-1 rounded-full text-xs font-bold ${
                              eff.isOpen
                                ? 'bg-emerald-600 text-white'
                                : 'bg-gray-200 dark:bg-zinc-700 text-gray-800 dark:text-zinc-200'
                            }`}
                          >
                            {eff.isOpen ? 'Active Online' : 'Offline / Closed'}
                          </span>
                        </div>

                        {/* Force Close & Reopen Override Controls */}
                        <div className="p-4 rounded-2xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <div className="font-bold text-xs text-amber-950 dark:text-amber-200 flex items-center gap-1.5">
                              <ShieldAlert className="w-4 h-4 text-amber-600" />
                              <span>Admin Override Availability</span>
                            </div>
                            <p className="text-[11px] text-amber-800/90 dark:text-amber-300 mt-0.5">
                              {isForceClosed ? (
                                <span>
                                  Store is currently Force Closed until <strong>{eff.closedUntilDate ? formatInPlatformTz(eff.closedUntilDate, platformTimezone) : 'reopen'}</strong>.
                                </span>
                              ) : (
                                <span>
                                  Force close sets <code>closedUntil</code> to next scheduled opening (<strong>{nextOpening.displayString}</strong>) or <strong>2100-01-01</strong> if unscheduled.
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-2">
                            {isForceClosed ? (
                              <button
                                type="button"
                                onClick={() => handleReopenMerchant(selectedMerchant)}
                                className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white flex items-center gap-1.5 shadow-xs transition-colors"
                              >
                                <Play className="w-3.5 h-3.5" />
                                <span>Reopen</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleForceCloseMerchant(selectedMerchant)}
                                className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-500 hover:bg-amber-600 text-white flex items-center gap-1.5 shadow-xs transition-colors"
                              >
                                <Ban className="w-3.5 h-3.5" />
                                <span>Force close</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Weekly Operating Hours & AutoSchedule Editor */}
                  <div className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100 dark:border-zinc-800">
                      <div>
                        <div className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                          <Clock className="w-4 h-4 text-amber-500" />
                          <span>Weekly Operating Hours & Auto-Schedule</span>
                        </div>
                        <p className="text-xs text-gray-500">
                          Automatically opens and closes the store based on weekly time windows in {platformTimezone}.
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={handleSaveOperatingHours}
                        disabled={savingHours}
                        className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto"
                      >
                        {savingHours ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
                        <span>Save Schedule</span>
                      </button>
                    </div>

                    {/* AutoSchedule Toggle */}
                    <div className="flex items-center justify-between p-3 rounded-xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800">
                      <div>
                        <span className="font-bold text-xs text-gray-900 dark:text-white block">
                          Enable Auto-Schedule Mode
                        </span>
                        <span className="text-[11px] text-gray-500">
                          When turned on, store availability strictly follows the day schedules below (overnight windows supported).
                        </span>
                      </div>
                      <input
                        type="checkbox"
                        checked={merchantAutoSchedule}
                        onChange={(e) => setMerchantAutoSchedule(e.target.checked)}
                        className="w-5 h-5 rounded-md accent-amber-500 cursor-pointer"
                      />
                    </div>

                    {/* Schedule Grid: Monday - Sunday */}
                    <div className="space-y-2">
                      {[
                        { dayKey: 'monday', label: 'Monday' },
                        { dayKey: 'tuesday', label: 'Tuesday' },
                        { dayKey: 'wednesday', label: 'Wednesday' },
                        { dayKey: 'thursday', label: 'Thursday' },
                        { dayKey: 'friday', label: 'Friday' },
                        { dayKey: 'saturday', label: 'Saturday' },
                        { dayKey: 'sunday', label: 'Sunday' }
                      ].map(({ dayKey, label }) => {
                        const dayData: MerchantOperatingDay = merchantHours[dayKey] || {
                          open: '08:00',
                          close: '22:00',
                          isOpen: true,
                          closed: false
                        };
                        const isDayClosed = Boolean(dayData.closed || dayData.isOpen === false);

                        const updateDayField = (field: 'open' | 'close' | 'closed', val: any) => {
                          setMerchantHours((prev) => ({
                            ...prev,
                            [dayKey]: {
                              ...(prev[dayKey] || { open: '08:00', close: '22:00' }),
                              [field]: val,
                              ...(field === 'closed' ? { isOpen: !val } : {})
                            }
                          }));
                        };

                        return (
                          <div
                            key={dayKey}
                            className={`p-2.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs transition-colors ${
                              isDayClosed
                                ? 'bg-gray-50/60 dark:bg-zinc-850/60 border-gray-200 dark:border-zinc-800 opacity-60'
                                : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800'
                            }`}
                          >
                            <div className="flex items-center gap-3 sm:w-32">
                              <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={!isDayClosed}
                                  onChange={(e) => updateDayField('closed', !e.target.checked)}
                                  className="w-4 h-4 rounded-sm accent-amber-500"
                                />
                                <span className="font-bold text-gray-900 dark:text-white">
                                  {label}
                                </span>
                              </label>
                            </div>

                            <div className="flex items-center gap-2 flex-1 justify-end">
                              {!isDayClosed ? (
                                <>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-gray-400">Open:</span>
                                    <input
                                      type="time"
                                      value={dayData.open || '08:00'}
                                      onChange={(e) => updateDayField('open', e.target.value)}
                                      className="px-2 py-1 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-mono text-xs"
                                    />
                                  </div>
                                  <span className="text-gray-400">—</span>
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-[11px] text-gray-400">Close:</span>
                                    <input
                                      type="time"
                                      value={dayData.close || '22:00'}
                                      onChange={(e) => updateDayField('close', e.target.value)}
                                      className="px-2 py-1 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-mono text-xs"
                                    />
                                  </div>
                                  {dayData.close && dayData.open && dayData.close < dayData.open && (
                                    <span className="text-[10px] font-bold text-purple-600 dark:text-purple-400 bg-purple-50 dark:bg-purple-950 px-1.5 py-0.5 rounded">
                                      Overnight
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className="text-gray-400 italic text-[11px] py-1">
                                  Closed all day
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Manual Open / Close Switch */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-sm text-gray-900 dark:text-white">
                        Manual Open / Closed Override Switch
                      </div>
                      <p className="text-xs text-gray-500">
                        When manually closed or autoSchedule is off, controls store availability.
                      </p>
                    </div>
                    <button
                      onClick={handleToggleOpenClose}
                      className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-colors ${
                        selectedMerchant.isOpen
                          ? 'bg-emerald-600 text-white'
                          : 'bg-gray-300 dark:bg-zinc-700 text-gray-800 dark:text-zinc-200'
                      }`}
                    >
                      <Power className="w-4 h-4" />
                      {selectedMerchant.isOpen ? 'Manual: Open' : 'Manual: Closed'}
                    </button>
                  </div>

                  {/* Business Type Switch */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 space-y-3">
                    <div>
                      <div className="font-bold text-sm text-gray-900 dark:text-white">
                        Business Type Selection
                      </div>
                      <p className="text-xs text-gray-500">
                        Current categorization: <strong>{selectedMerchant.type}</strong>
                      </p>
                    </div>

                    <div className="flex gap-3">
                      <button
                        onClick={() => handleChangeBusinessType('food')}
                        className={`flex-1 py-2.5 rounded-xl text-xs font-bold border transition-all ${
                          selectedMerchant.type === 'food'
                            ? 'delivio-btn-yellow border-amber-500'
                            : 'bg-white dark:bg-zinc-800 border-gray-200'
                        }`}
                      >
                        Food & Restaurant
                      </button>
                      <button
                        onClick={() => handleChangeBusinessType('convenience')}
                        className={`flex-1 py-2.5 rounded-xl text-xs font-bold border transition-all ${
                          selectedMerchant.type === 'convenience'
                            ? 'delivio-btn-yellow border-amber-500'
                            : 'bg-white dark:bg-zinc-800 border-gray-200'
                        }`}
                      >
                        Convenience / Grocery
                      </button>
                    </div>

                    <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-500" />
                      <span>
                        Notice: Changing the business type may require reviewing existing menu
                        categories and catalog listings.
                      </span>
                    </div>
                  </div>

                  {/* Suspend / Restore */}
                  <div className="p-4 rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-sm text-red-900 dark:text-red-300">
                        Suspend Merchant Operations
                      </div>
                      <p className="text-xs text-red-700/80 dark:text-red-400/80">
                        Suspending marks store and owner account as suspended and closes the store.
                      </p>
                    </div>
                    <button
                      onClick={handleToggleSuspend}
                      className={`px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                        selectedMerchant.status === 'suspended'
                          ? 'bg-emerald-600 text-white'
                          : 'bg-red-600 text-white hover:bg-red-700'
                      }`}
                    >
                      {selectedMerchant.status === 'suspended'
                        ? 'Restore Merchant'
                        : 'Suspend Merchant'}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB: WALLET & SHARED ACCOUNT */}
              {activeTab === 'wallet' && (
                <div className="space-y-6">
                  {/* Balance & Linking Status Banner */}
                  <div className="p-5 rounded-3xl bg-gradient-to-br from-amber-50 via-white to-amber-50/40 dark:from-zinc-900 dark:via-zinc-900 dark:to-zinc-850 border border-amber-200 dark:border-zinc-800 shadow-xs space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          <Wallet className="w-5 h-5 text-amber-500" />
                          <h4 className="font-extrabold text-sm text-gray-900 dark:text-white uppercase tracking-wider">
                            {selectedMerchant.linkedCustomerUid ? 'Shared Delivio Wallet' : 'Merchant Wallet Balance'}
                          </h4>
                          {selectedMerchant.linkedCustomerUid ? (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300">
                              Shared with Customer
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400">
                              Direct Merchant Account
                            </span>
                          )}
                        </div>

                        <div className="flex items-baseline gap-2">
                          <span className="text-3xl font-black text-gray-900 dark:text-white">
                            ₱
                            {selectedMerchant.linkedCustomerUid
                              ? (linkedCustomer ? linkedCustomer.walletBalance : 0).toFixed(2)
                              : (selectedMerchant.walletBalance || 0).toFixed(2)}
                          </span>
                          <span className="text-xs text-gray-400 font-semibold">Available Funds</span>
                        </div>
                      </div>

                      {/* Top-up and Adjust Action Buttons */}
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setCashInAmount(0);
                            setCashInNote('');
                            setCashInModalOpen(true);
                          }}
                          className="delivio-btn-yellow px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Add Cash</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setAdjustAmount(0);
                            setAdjustReason('');
                            setAdjustType('deduct');
                            setAdjustModalOpen(true);
                          }}
                          className="px-4 py-2.5 rounded-xl text-xs font-bold border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-800 dark:text-zinc-200 hover:bg-gray-50 flex items-center gap-1.5 shadow-xs"
                        >
                          <Edit className="w-4 h-4 text-amber-500" />
                          <span>Adjust / Deduct</span>
                        </button>
                      </div>
                    </div>

                    {/* Customer Account Linking Card */}
                    <div className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-850/80 space-y-3">
                      {selectedMerchant.linkedCustomerUid ? (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <div className="p-2.5 rounded-xl bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 shrink-0">
                              <LinkIcon className="w-4 h-4" />
                            </div>
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-bold text-xs text-gray-900 dark:text-white">
                                  Linked to Customer Account: {selectedMerchant.linkedCustomerEmail}
                                </span>
                                <span className="text-[10px] text-gray-400">
                                  ({selectedMerchant.linkedCustomerName || 'Customer'})
                                </span>
                              </div>
                              <p className="text-[11px] text-gray-500 mt-0.5">
                                Wallet is unified across store merchant operations and personal customer ordering. Top-ups and deductions affect the shared customer account balance.
                              </p>
                              {selectedMerchant.linkedAt && (
                                <p className="text-[10px] text-gray-400 mt-0.5">
                                  Linked on: {formatTimestamp(selectedMerchant.linkedAt)}
                                </p>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setUnlinkReason('');
                              setUnlinkModalOpen(true);
                            }}
                            className="px-3 py-1.5 rounded-xl border border-red-300 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto shrink-0 transition-colors"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                            <span>Unlink Account</span>
                          </button>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div>
                            <span className="font-bold text-xs text-gray-900 dark:text-white block">
                              Link to Registered Customer Account
                            </span>
                            <p className="text-[11px] text-gray-500">
                              Merge store wallet balance into an existing Delivio customer account to enable a single unified wallet.
                            </p>
                          </div>

                          <button
                            type="button"
                            onClick={handleOpenLinkModal}
                            className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 self-start sm:self-auto"
                          >
                            <LinkIcon className="w-3.5 h-3.5" />
                            <span>Link to Customer</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Wallet Transactions History Table */}
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="font-bold text-xs uppercase tracking-wider text-gray-700 dark:text-zinc-300">
                        Wallet Transaction History ({merchantWalletTxns.length})
                      </h4>
                      <button
                        type="button"
                        onClick={() => fetchMerchantWallet(selectedMerchant)}
                        className="text-xs text-amber-600 font-semibold hover:underline flex items-center gap-1"
                      >
                        <RotateCw className="w-3 h-3" /> Refresh
                      </button>
                    </div>

                    {loadingWalletTxns ? (
                      <div className="py-8 text-center text-xs text-gray-400">
                        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                        Loading transaction ledger...
                      </div>
                    ) : merchantWalletTxns.length === 0 ? (
                      <div className="p-8 text-center text-xs text-gray-400 rounded-2xl border border-dashed border-gray-200 dark:border-zinc-800">
                        No recorded wallet transactions found for this merchant.
                      </div>
                    ) : (
                      <div className="border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-xs">
                        <table className="w-full text-left text-xs">
                          <thead className="bg-gray-50 dark:bg-zinc-850/60 uppercase font-bold text-gray-500 dark:text-zinc-400 border-b border-gray-200 dark:border-zinc-800">
                            <tr>
                              <th className="px-4 py-3">Date / Time</th>
                              <th className="px-4 py-3">Type</th>
                              <th className="px-4 py-3">Amount</th>
                              <th className="px-4 py-3">Balance After</th>
                              <th className="px-4 py-3">Details / Note</th>
                              <th className="px-4 py-3">Admin</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 font-medium">
                            {merchantWalletTxns.map((tx) => (
                              <tr key={tx.id} className="hover:bg-gray-50 dark:hover:bg-zinc-800/40">
                                <td className="px-4 py-3 whitespace-nowrap text-gray-500">
                                  {formatTimestamp(tx.createdAt)}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                      tx.type === 'credit'
                                        ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                        : tx.type === 'merge'
                                        ? 'bg-purple-100 text-purple-800 dark:bg-purple-950 dark:text-purple-300'
                                        : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                                    }`}
                                  >
                                    {tx.type}
                                  </span>
                                </td>
                                <td
                                  className={`px-4 py-3 font-bold whitespace-nowrap ${
                                    tx.type === 'debit' ? 'text-red-600' : 'text-emerald-600'
                                  }`}
                                >
                                  {tx.type === 'debit' ? '-' : '+'}₱{Number(tx.amount || 0).toFixed(2)}
                                </td>
                                <td className="px-4 py-3 font-bold text-gray-900 dark:text-white whitespace-nowrap">
                                  ₱{Number(tx.balanceAfter || 0).toFixed(2)}
                                </td>
                                <td className="px-4 py-3 text-gray-600 dark:text-zinc-300 max-w-xs truncate">
                                  {tx.note || '—'}
                                </td>
                                <td className="px-4 py-3 text-gray-500 text-[11px] whitespace-nowrap">
                                  {tx.adminName || 'Admin'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* TAB 3: LOCATION MAP */}
              {activeTab === 'location' && (
                <div className="space-y-4">
                  {/* Cooldown Information Card */}
                  {(() => {
                    const parseDate = (val: any): Date | null => {
                      if (!val) return null;
                      if (typeof val.toDate === 'function') return val.toDate();
                      if (val.seconds) return new Date(val.seconds * 1000);
                      if (val instanceof Date) return val;
                      const d = new Date(val);
                      return isNaN(d.getTime()) ? null : d;
                    };
                    const locChangedDate = parseDate(selectedMerchant.locationChangedAt);
                    const nextDate = locChangedDate ? new Date(locChangedDate.getTime() + 30 * 24 * 60 * 60 * 1000) : null;
                    const isCooldownActive = nextDate ? nextDate.getTime() > Date.now() : false;

                    return (
                      <div className="p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-extrabold text-amber-900 dark:text-amber-200">
                              Merchant Pin Cooldown:
                            </span>
                            {selectedMerchant.locationChangedAt ? (
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                  isCooldownActive
                                    ? 'bg-amber-200 dark:bg-amber-900 text-amber-900 dark:text-amber-100'
                                    : 'bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300'
                                }`}
                              >
                                {isCooldownActive ? '30-Day Merchant Cooldown Active' : 'Eligible to Change'}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300">
                                No Cooldown (Can Change Now)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-600 dark:text-zinc-400">
                            {selectedMerchant.locationChangedAt ? (
                              <span>
                                Last changed: <strong>{formatTimestamp(selectedMerchant.locationChangedAt)}</strong>. Next merchant change date: <strong>{nextDate?.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</strong>.
                              </span>
                            ) : (
                              <span>Merchant currently has no location lock and can change their pin immediately.</span>
                            )}
                            <span className="block text-[10px] text-amber-700 dark:text-amber-400 font-semibold mt-0.5">
                              * Administrators can reposition the pin and save at any time with no 30-day limit.
                            </span>
                          </div>
                        </div>

                        {selectedMerchant.locationChangedAt && (
                          <button
                            type="button"
                            onClick={handleResetLocationCooldown}
                            disabled={resettingLocationCooldown}
                            className="shrink-0 px-3.5 py-2 rounded-xl border border-amber-300 dark:border-amber-800 bg-white dark:bg-zinc-850 text-amber-800 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-zinc-800 font-bold text-xs flex items-center gap-1.5 shadow-2xs"
                          >
                            {resettingLocationCooldown && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            <span>Allow merchant to change now</span>
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {/* Address Search */}
                  <form onSubmit={handleNominatimSearch} className="flex gap-2">
                    <input
                      type="text"
                      value={nominatimSearch}
                      onChange={(e) => setNominatimSearch(e.target.value)}
                      placeholder="Search address in Philippines via Nominatim..."
                      className="flex-1 px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={searchingNominatim}
                      className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      {searchingNominatim && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Search Pin
                    </button>
                  </form>

                  {/* Search results list */}
                  {nominatimResults.length > 0 && (
                    <div className="border border-gray-200 dark:border-zinc-800 rounded-xl overflow-hidden divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
                      {nominatimResults.map((r, i) => (
                        <div
                          key={i}
                          onClick={() => selectNominatimResult(r)}
                          className="p-2.5 hover:bg-amber-50 dark:hover:bg-zinc-800 cursor-pointer text-gray-800 dark:text-zinc-200"
                        >
                          {formatGeocoderAddress(r) || r.display_name}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Map */}
                  <div
                    ref={locationMapRef}
                    className="h-72 w-full rounded-2xl border border-gray-200 dark:border-zinc-800 overflow-hidden shadow-xs"
                  />

                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-semibold uppercase text-gray-500">
                        Store Address String
                      </label>
                      <button
                        type="button"
                        onClick={handleRebuildAddressFromPin}
                        disabled={rebuildingAddress}
                        className="px-2.5 py-1 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-gray-50 dark:hover:bg-zinc-700 text-[11px] font-bold text-gray-700 dark:text-zinc-200 flex items-center gap-1.5 disabled:opacity-50"
                      >
                        {rebuildingAddress ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RotateCw className="w-3 h-3 text-amber-500" />
                        )}
                        <span>Rebuild address from pin</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      value={locAddress}
                      onChange={(e) => {
                        setLocAddress(e.target.value);
                        setAddressManuallyEdited(true);
                      }}
                      className="w-full px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                    />
                  </div>

                  <div className="flex justify-between items-center pt-2">
                    <div className="text-xs text-gray-400 font-mono">
                      Coordinates: {locLat.toFixed(6)}, {locLng.toFixed(6)}
                    </div>
                    <button
                      onClick={handleSaveLocation}
                      disabled={savingLocation}
                      className="delivio-btn-yellow px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5"
                    >
                      {savingLocation && <Loader2 className="w-4 h-4 animate-spin" />}
                      Save Store Pin
                    </button>
                  </div>
                </div>
              )}

              {/* TAB: SPECIAL RADIUS (merchants/{id}.specialRadius) */}
              {(activeTab === 'specialRadius' || activeTab === 'radius') && (
                <div className="space-y-6">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-gray-100 dark:border-zinc-800">
                    <div>
                      <div className="flex items-center gap-2">
                        <Compass className="w-5 h-5 text-amber-500" />
                        <h4 className="font-extrabold text-base text-gray-900 dark:text-white">
                          Special Radius
                        </h4>
                        {specialRadiusEnabled ? (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300">
                            Custom Radius Active ({specialRadiusKm} km)
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400">
                            Using the global radius ({globalDispatchRadiusKm} km)
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-400 mt-0.5">
                        Saved in <code className="font-mono text-amber-600">merchants/{'{id}'}.specialRadius</code>. Overrides courier pooling distance and sets customer/rider delivery adjustments.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setConfirmSaveSpecialRadiusModalOpen(true)}
                      disabled={savingSpecialRadius}
                      className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs self-start sm:self-auto"
                    >
                      {savingSpecialRadius ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                      <span>Save Special Radius</span>
                    </button>
                  </div>

                  {/* Global Radius Reference Banner */}
                  <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 flex items-start gap-3">
                    <Radio className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                    <div className="space-y-1 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-extrabold text-gray-900 dark:text-white uppercase tracking-wider">
                          Platform Global Radius:
                        </span>
                        <span className="px-2 py-0.5 rounded-md text-xs font-black bg-amber-400 text-black">
                          {globalDispatchRadiusKm} km
                        </span>
                        <span className="text-[10px] text-gray-400 font-mono">
                          (settings/dispatch.searchRadiusKm)
                        </span>
                      </div>
                      <p className="text-gray-600 dark:text-zinc-400 leading-relaxed">
                        By default, dispatch searches drivers within {globalDispatchRadiusKm} km of this merchant. Activating a special radius overrides driver search distance for this shop and allows applying extra fees.
                      </p>
                    </div>
                  </div>

                  {/* Toggle Card */}
                  <div className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-sm text-gray-900 dark:text-white">
                        Special Radius for {selectedMerchant.name}
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {specialRadiusEnabled
                          ? `Active: couriers within ${specialRadiusKm} km can receive orders from this shop.`
                          : `Using the global radius (${globalDispatchRadiusKm} km)`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSpecialRadiusEnabled(!specialRadiusEnabled)}
                      className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-all shadow-xs ${
                        specialRadiusEnabled
                          ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                          : 'bg-gray-200 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300 hover:bg-gray-300'
                      }`}
                    >
                      {specialRadiusEnabled ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>

                  {!specialRadiusEnabled && (
                    <div className="p-4 rounded-2xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300 font-bold flex items-center gap-2">
                      <Radio className="w-4 h-4 text-amber-500 shrink-0" />
                      <span>Using the global radius ({globalDispatchRadiusKm} km)</span>
                    </div>
                  )}

                  {/* Settings Grid */}
                  <div className={`grid grid-cols-1 md:grid-cols-3 gap-4 transition-opacity ${specialRadiusEnabled ? 'opacity-100' : 'opacity-50'}`}>
                    {/* Radius Km */}
                    <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 space-y-2">
                      <label className="block text-xs font-extrabold uppercase text-gray-700 dark:text-zinc-300">
                        Special Radius (km)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min="0.5"
                          max="50"
                          step="0.5"
                          disabled={!specialRadiusEnabled}
                          value={specialRadiusKm}
                          onChange={(e) => setSpecialRadiusKm(Number(e.target.value))}
                          className="w-full px-3 py-2 text-xs font-black rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                        />
                        <span className="text-xs font-bold text-gray-400">km</span>
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                        Rider search for orders from this shop will search up to this distance.
                      </p>
                    </div>

                    {/* Customer Extra Fee */}
                    <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 space-y-2">
                      <label className="block text-xs font-extrabold uppercase text-gray-700 dark:text-zinc-300">
                        Customer Extra Fee (₱)
                      </label>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-gray-400">₱</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          disabled={!specialRadiusEnabled}
                          value={specialCustomerExtraFee}
                          onChange={(e) => setSpecialCustomerExtraFee(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 text-xs font-black rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-amber-600"
                        />
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                        Added to customer delivery fee (combined, never itemized to the customer).
                      </p>
                    </div>

                    {/* Rider Extra Fee */}
                    <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 space-y-2">
                      <label className="block text-xs font-extrabold uppercase text-gray-700 dark:text-zinc-300">
                        Rider Extra Fee (₱)
                      </label>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-gray-400">₱</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          disabled={!specialRadiusEnabled}
                          value={specialRiderExtraFee}
                          onChange={(e) => setSpecialRiderExtraFee(Math.max(0, Number(e.target.value)))}
                          className="w-full px-3 py-2 text-xs font-black rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-emerald-600"
                        />
                      </div>
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                        Added to driver earnings for delivering this shop's order (shown as one total).
                      </p>
                    </div>
                  </div>

                  {/* Admin Live Preview Box */}
                  <div className="p-5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 space-y-3">
                    <div className="flex items-center justify-between pb-2 border-b border-amber-200/60 dark:border-amber-900/40">
                      <span className="font-extrabold text-xs uppercase tracking-wider text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                        <Sparkles className="w-4 h-4 text-amber-600" />
                        Admin Impact Preview
                      </span>
                      <span className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">
                        Sample order with Base ₱45 delivery / ₱35 rider pay
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200 dark:border-zinc-800">
                        <span className="text-[11px] font-bold text-gray-500 uppercase block mb-1">
                          Customer View (Combined Delivery Fee)
                        </span>
                        <div className="flex items-baseline gap-2">
                          <span className="text-2xl font-black text-gray-900 dark:text-white">
                            ₱{(45 + (specialRadiusEnabled ? Number(specialCustomerExtraFee) || 0 : 0)).toFixed(2)}
                          </span>
                          {specialRadiusEnabled && Number(specialCustomerExtraFee) > 0 && (
                            <span className="text-xs font-bold text-amber-600">
                              (₱45 base + ₱{Number(specialCustomerExtraFee).toFixed(2)} extra combined)
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-gray-400 mt-1 block">
                          Customer sees one clean total; never itemized as extra surcharge.
                        </span>
                      </div>

                      <div className="p-3.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200 dark:border-zinc-800">
                        <span className="text-[11px] font-bold text-gray-500 uppercase block mb-1">
                          Rider View (Combined Delivery Payout)
                        </span>
                        <div className="flex items-baseline gap-2">
                          <span className="text-2xl font-black text-emerald-600">
                            ₱{(35 + (specialRadiusEnabled ? Number(specialRiderExtraFee) || 0 : 0)).toFixed(2)}
                          </span>
                          {specialRadiusEnabled && Number(specialRiderExtraFee) > 0 && (
                            <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                              (₱35 base + ₱{Number(specialRiderExtraFee).toFixed(2)} extra)
                            </span>
                          )}
                        </div>
                        <span className="text-[10px] text-gray-400 mt-1 block">
                          Driver sees one combined payout total for accepting and delivering this shop.
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 4: MENU */}
              {activeTab === 'menu' && (() => {
                const activeMenuCategories = getActiveMainCategoriesForType(
                  mainCategories,
                  selectedMerchant.type
                );
                const resolvedByItemId = new Map<
                  string,
                  { matched: boolean; category: MainCategoryItem; rawOldValue: string }
                >();
                menuItems.forEach((item) => {
                  resolvedByItemId.set(
                    item.id,
                    resolveItemMainCategory(item, activeMenuCategories)
                  );
                });

                const itemsNeedingCategory = menuItems.filter(
                  (i) => !resolvedByItemId.get(i.id)?.matched
                );

                // Category counts (in App Designer order with Others last; unmatched items counted under Others)
                const countsMap: Record<string, number> = {};
                activeMenuCategories.forEach((c) => {
                  countsMap[c.id] = 0;
                });
                menuItems.forEach((i) => {
                  const res = resolvedByItemId.get(i.id);
                  if (res) {
                    countsMap[res.category.id] = (countsMap[res.category.id] || 0) + 1;
                  }
                });

                const effectiveActiveTab =
                  activeCategoryTab === 'all' ||
                  activeMenuCategories.some((c) => c.id === activeCategoryTab)
                    ? activeCategoryTab
                    : 'all';

                // Display items based on category tab filter
                const displayedItems = menuItems.filter((item) => {
                  if (effectiveActiveTab === 'all') return true;
                  const res = resolvedByItemId.get(item.id);
                  return res?.category.id === effectiveActiveTab;
                });

                return (
                  <div className="space-y-4">
                    {/* Menus & Schedules Section (merchants/{id}/menus) */}
                    <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-xs space-y-3.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-3 border-b border-gray-100 dark:border-zinc-800">
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="font-extrabold text-sm text-gray-900 dark:text-white flex items-center gap-1.5">
                              <Calendar className="w-4 h-4 text-amber-500" />
                              <span>Menus & Schedules</span>
                            </h4>
                            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 font-bold">
                              merchants/{selectedMerchant.id}/menus
                            </span>
                          </div>
                          <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                            Targeted menu hours (e.g. Breakfast, Lunch, Late Night). Items without assigned menus are available all day.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleOpenCreateMenu}
                          className="delivio-btn-yellow px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 self-start sm:self-auto shadow-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Create Menu</span>
                        </button>
                      </div>

                      {/* Overlap Note */}
                      <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/40 text-xs text-blue-900 dark:text-blue-300 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                        <div className="text-[11px] leading-relaxed">
                          <strong>Overlap note:</strong> When schedules overlap or multiple menus are active at the same time, customers see all items from any currently scheduled active menu. If an item belongs to no specific menu or an all-day menu, it is available during regular shop opening hours.
                        </div>
                      </div>

                      {/* Menus Cards Grid */}
                      {menus.length === 0 ? (
                        <div className="p-6 text-center rounded-xl bg-gray-50 dark:bg-zinc-850/50 border border-dashed border-gray-200 dark:border-zinc-800 text-xs text-gray-400 space-y-1">
                          <Calendar className="w-6 h-6 mx-auto text-gray-300 dark:text-zinc-700" />
                          <p className="font-bold text-gray-600 dark:text-zinc-400">No scheduled menus defined</p>
                          <p className="text-[11px]">All items are currently accessible all day during standard merchant opening hours.</p>
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                          {menus.map((menu) => {
                            const productCount = menuItems.filter((i) => i.menuIds?.includes(menu.id)).length;
                            const isActiveNow = isMenuAvailableNow(menu);

                            const dayLabels =
                              menu.schedule?.days && menu.schedule.days.length > 0
                                ? menu.schedule.days.length === 7
                                  ? 'Every day'
                                  : menu.schedule.days
                                      .map((d: any) => {
                                        if (typeof d === 'string') {
                                          const match = DAYS_OF_WEEK.find(
                                            (x) => x.key === d.toLowerCase() || x.short.toLowerCase() === d.toLowerCase()
                                          );
                                          return match?.short || d;
                                        }
                                        return DAYS_OF_WEEK.find((x) => x.id === Number(d))?.short || d;
                                      })
                                      .join(', ')
                                : 'All days';

                            const timeLabel =
                              menu.schedule?.start && menu.schedule?.end
                                ? `${menu.schedule.start} - ${menu.schedule.end}`
                                : 'All day';

                            return (
                              <div
                                key={menu.id}
                                className={`p-3.5 rounded-xl border transition-all text-xs flex flex-col justify-between ${
                                  menu.active
                                    ? 'bg-gray-50/70 dark:bg-zinc-850/70 border-gray-200 dark:border-zinc-800'
                                    : 'bg-gray-100/50 dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 opacity-60'
                                }`}
                              >
                                <div>
                                  <div className="flex items-start justify-between gap-2">
                                    <div>
                                      <h5 className="font-extrabold text-sm text-gray-900 dark:text-white leading-tight">
                                        {menu.name}
                                      </h5>
                                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                                        <span
                                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold ${
                                            !menu.active
                                              ? 'bg-gray-200 text-gray-700 dark:bg-zinc-700 dark:text-zinc-300'
                                              : isActiveNow
                                              ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800'
                                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300 border border-amber-300 dark:border-amber-800'
                                          }`}
                                        >
                                          <span
                                            className={`w-1.5 h-1.5 rounded-full ${
                                              !menu.active
                                                ? 'bg-gray-400'
                                                : isActiveNow
                                                ? 'bg-emerald-500'
                                                : 'bg-amber-500'
                                            }`}
                                          />
                                          <span>{!menu.active ? 'Disabled' : isActiveNow ? 'Active now' : 'Off-schedule'}</span>
                                        </span>
                                        <span className="text-[10px] font-medium text-gray-400">
                                          Order #{menu.sortOrder ?? 0}
                                        </span>
                                      </div>
                                    </div>

                                    <button
                                      type="button"
                                      onClick={() => handleToggleMenuActive(menu)}
                                      className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full transition-colors ${
                                        menu.active
                                          ? 'bg-emerald-600 text-white'
                                          : 'bg-gray-300 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300'
                                      }`}
                                      title="Toggle menu active status"
                                    >
                                      {menu.active ? 'Active' : 'Paused'}
                                    </button>
                                  </div>

                                  {/* Schedule detail */}
                                  <div className="mt-2.5 p-2 rounded-lg bg-white dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 text-[11px] space-y-1">
                                    <div className="flex items-center justify-between text-gray-600 dark:text-zinc-400">
                                      <span className="flex items-center gap-1">
                                        <Calendar className="w-3 h-3 text-amber-500" />
                                        <span>Days:</span>
                                      </span>
                                      <span className="font-bold text-gray-900 dark:text-white truncate max-w-[140px] text-right">
                                        {dayLabels}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-gray-600 dark:text-zinc-400">
                                      <span className="flex items-center gap-1">
                                        <Clock className="w-3 h-3 text-amber-500" />
                                        <span>Hours:</span>
                                      </span>
                                      <span className="font-mono font-bold text-gray-900 dark:text-white">
                                        {timeLabel}
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="mt-3 pt-2.5 border-t border-gray-200/70 dark:border-zinc-800 flex items-center justify-between">
                                  <span className="text-[11px] font-bold text-gray-500 dark:text-zinc-400">
                                    {productCount} product{productCount === 1 ? '' : 's'} assigned
                                  </span>

                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => handleOpenProductsMenuPicker(menu)}
                                      className="px-2 py-1 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 hover:bg-amber-200 text-[10px] font-bold flex items-center gap-1 transition-colors"
                                      title="Pick products assigned to this menu"
                                    >
                                      <ShoppingBag className="w-3 h-3" />
                                      <span>Products</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleOpenEditMenu(menu)}
                                      className="p-1 text-gray-400 hover:text-amber-600 rounded-md hover:bg-gray-100 dark:hover:bg-zinc-800"
                                      title="Edit Menu"
                                    >
                                      <Edit className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteMenu(menu)}
                                      className="p-1 text-gray-400 hover:text-red-600 rounded-md hover:bg-gray-100 dark:hover:bg-zinc-800"
                                      title="Delete Menu"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Category Counts & Filter Bar */}
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-gray-700 dark:text-zinc-300">
                          Menu Categories ({selectedMerchant.type === 'food' ? 'Food & Restaurant' : 'Convenience Store'} Catalog)
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setManageSubcategoriesOpen(true)}
                            className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-50 flex items-center gap-1.5"
                          >
                            <FolderTree className="w-3.5 h-3.5 text-amber-500" />
                            <span>Category Classes ({subcategories.length})</span>
                          </button>
                          <button
                            onClick={() => setBulkPriceModalOpen(true)}
                            className="px-3 py-1.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-50"
                          >
                            Bulk Price Change
                          </button>
                          <button
                            onClick={() => {
                              setEditingItem(null);
                              setItemName('');
                              setItemPrice(0);
                              setItemDesc('');
                              setItemImageUrl('');
                              setItemCategory(activeMenuCategories[0]?.id || 'others');
                              setItemSubcategoryId(subcategories.length > 0 ? subcategories[0].id : '');
                              setItemAvailable(true);
                              setItemSets([]);
                              setItemMenuIds([]);
                              setItemSize('');
                              setItemHasAvailability(false);
                              setItemAvailabilityDays([1, 2, 3, 4, 5, 6, 0]);
                              setItemAvailabilityStart('08:00');
                              setItemAvailabilityEnd('22:00');
                              setItemAvailabilityDateFrom('');
                              setItemAvailabilityDateTo('');
                              setItemModalOpen(true);
                            }}
                            className="delivio-btn-yellow px-3.5 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1 shadow-xs"
                          >
                            <Plus className="w-3.5 h-3.5" /> Add Menu Item
                          </button>
                        </div>
                      </div>

                      {/* Category Chips with Counts (live from settings/mainCategories) */}
                      <div className="flex flex-wrap gap-1.5 p-2 rounded-xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800">
                        <button
                          onClick={() => setActiveCategoryTab('all')}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
                            effectiveActiveTab === 'all'
                              ? 'bg-amber-400 text-black shadow-xs'
                              : 'bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900'
                          }`}
                        >
                          All ({menuItems.length})
                        </button>

                        {activeMenuCategories.map((cat) => (
                          <button
                            key={cat.id}
                            onClick={() => setActiveCategoryTab(cat.id)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                              effectiveActiveTab === cat.id
                                ? 'bg-amber-400 text-black shadow-xs'
                                : 'bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900'
                            }`}
                          >
                            <span>{cat.name}</span>
                            <span
                              className={`text-[10px] px-1.5 py-0.2 rounded-full tabular-nums ${
                                effectiveActiveTab === cat.id
                                  ? 'bg-black/20 text-black'
                                  : 'bg-gray-100 dark:bg-zinc-700 text-gray-500 dark:text-zinc-300'
                              }`}
                            >
                              {countsMap[cat.id] || 0}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Items with Unmatched Categories Alert & Bulk Reassign Box */}
                    {itemsNeedingCategory.length > 0 && (
                      <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-800 space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                            <h4 className="font-bold text-xs text-amber-900 dark:text-amber-200">
                              Unmatched item categories ({itemsNeedingCategory.length} item{itemsNeedingCategory.length > 1 ? 's' : ''} shown as Others)
                            </h4>
                          </div>
                          <span className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                            Items without a matching active {selectedMerchant.type} category fall back to Others.
                          </span>
                        </div>

                        {/* Bulk Reassign Controls */}
                        <div className="flex flex-wrap items-center gap-2 p-2.5 rounded-xl bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-900/60">
                          <button
                            onClick={() => {
                              if (selectedNeedingCategoryIds.length === itemsNeedingCategory.length) {
                                setSelectedNeedingCategoryIds([]);
                              } else {
                                setSelectedNeedingCategoryIds(itemsNeedingCategory.map((i) => i.id));
                              }
                            }}
                            className="text-xs font-bold px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-zinc-700 bg-gray-50 dark:bg-zinc-800 text-gray-700 dark:text-zinc-300 hover:bg-gray-100"
                          >
                            {selectedNeedingCategoryIds.length === itemsNeedingCategory.length
                              ? 'Deselect All'
                              : `Select All (${itemsNeedingCategory.length})`}
                          </button>

                          <div className="flex-1 min-w-[180px]">
                            <select
                              value={bulkReassignTarget}
                              onChange={(e) => setBulkReassignTarget(e.target.value)}
                              className="w-full px-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                            >
                              <option value="">-- Choose Active Category --</option>
                              {activeMenuCategories.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </div>

                          <button
                            onClick={handleBulkReassignNeedingCategory}
                            disabled={
                              bulkReassigning ||
                              !bulkReassignTarget ||
                              selectedNeedingCategoryIds.length === 0
                            }
                            className="delivio-btn-yellow px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1 disabled:opacity-50"
                          >
                            {bulkReassigning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            Bulk Reassign ({selectedNeedingCategoryIds.length})
                          </button>
                        </div>

                        {/* Checkbox list of items needing category */}
                        <div className="max-h-48 overflow-y-auto space-y-1 divide-y divide-amber-200/50 dark:divide-amber-900/40 text-xs">
                          {itemsNeedingCategory.map((item) => {
                            const isChecked = selectedNeedingCategoryIds.includes(item.id);
                            const oldVal = resolvedByItemId.get(item.id)?.rawOldValue || 'None';
                            return (
                              <div
                                key={item.id}
                                className="flex items-center justify-between py-1.5 px-2 hover:bg-amber-100/50 dark:hover:bg-amber-900/20 rounded-lg cursor-pointer"
                                onClick={() => {
                                  setSelectedNeedingCategoryIds((prev) =>
                                    prev.includes(item.id)
                                      ? prev.filter((id) => id !== item.id)
                                      : [...prev, item.id]
                                  );
                                }}
                              >
                                <div className="flex items-center gap-2">
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => {}}
                                    className="w-4 h-4 rounded-sm text-amber-500"
                                  />
                                  <span className="font-semibold text-gray-900 dark:text-white">
                                    {item.name}
                                  </span>
                                  <span className="text-[11px] text-amber-800 dark:text-amber-300">
                                    (Current: {oldVal})
                                  </span>
                                </div>
                                <span className="font-mono font-bold text-amber-700 dark:text-amber-400">
                                  ₱{Number(item.price).toFixed(2)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Menu Items Grouped by Category Class */}
                    {(() => {
                      const groupedBySubcategory: {
                        id: string;
                        name: string;
                        items: MenuItem[];
                      }[] = [];

                      subcategories.forEach((sub) => {
                        const matched = displayedItems.filter(
                          (item) =>
                            item.subcategoryId === sub.id ||
                            (item.subcategoryName &&
                              item.subcategoryName.toLowerCase() === sub.name.toLowerCase())
                        );
                        groupedBySubcategory.push({
                          id: sub.id,
                          name: sub.name,
                          items: matched
                        });
                      });

                      const subIds = new Set(subcategories.map((s) => s.id));
                      const subNames = new Set(subcategories.map((s) => s.name.toLowerCase()));
                      const otherItems = displayedItems.filter(
                        (item) =>
                          (!item.subcategoryId && (!item.subcategoryName || item.subcategoryName === 'Other')) ||
                          (item.subcategoryId && !subIds.has(item.subcategoryId)) ||
                          (item.subcategoryName && !subNames.has(item.subcategoryName.toLowerCase()))
                      );

                      if (otherItems.length > 0 || subcategories.length === 0) {
                        groupedBySubcategory.push({
                          id: 'other',
                          name: 'Other',
                          items: otherItems
                        });
                      }

                      const visibleGroups = groupedBySubcategory.filter((g) => g.items.length > 0);

                      if (displayedItems.length === 0) {
                        return (
                          <div className="p-8 text-center text-xs text-gray-400 bg-gray-50 dark:bg-zinc-850 rounded-2xl border border-gray-200 dark:border-zinc-800">
                            No menu items found in this category filter.
                          </div>
                        );
                      }

                      return (
                        <div className="space-y-6">
                          {visibleGroups.map((group) => (
                            <div
                              key={group.id}
                              className="p-4 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-white/70 dark:bg-zinc-900/70 shadow-xs space-y-3"
                            >
                              <div className="flex items-center justify-between pb-2 border-b border-gray-100 dark:border-zinc-800">
                                <div className="flex items-center gap-2">
                                  <div className="w-7 h-7 rounded-lg bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 flex items-center justify-center font-bold text-xs">
                                    <Layers className="w-3.5 h-3.5" />
                                  </div>
                                  <div>
                                    <h4 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                                      <span>{group.name}</span>
                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-400">
                                        {group.items.length} {group.items.length === 1 ? 'item' : 'items'}
                                      </span>
                                    </h4>
                                  </div>
                                </div>

                                {group.id !== 'other' && (
                                  <button
                                    onClick={() => setManageSubcategoriesOpen(true)}
                                    className="text-[11px] font-semibold text-gray-400 hover:text-amber-600 dark:hover:text-amber-400 transition-colors"
                                  >
                                    Manage Class
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                {group.items.map((item) => {
                                  const catRes = resolvedByItemId.get(item.id);
                                  return (
                          <div
                            key={item.id}
                            className="p-3.5 rounded-xl border border-gray-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex gap-3 text-xs shadow-xs"
                          >
                            <div className="w-16 h-16 rounded-xl bg-gray-100 dark:bg-zinc-800 shrink-0 overflow-hidden flex items-center justify-center">
                              {item.imageUrl ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <ShoppingBag className="w-6 h-6 text-gray-400" />
                              )}
                            </div>

                            <div className="flex-1 flex flex-col justify-between">
                              <div>
                                <div className="flex justify-between items-start gap-1">
                                  <div>
                                    <h5 className="font-bold text-gray-900 dark:text-white leading-tight">
                                      {item.name}
                                    </h5>
                                    <div className="flex items-center gap-1 flex-wrap mt-0.5">
                                      <span
                                        className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
                                          catRes?.matched
                                            ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                            : 'bg-amber-100 text-amber-900 border border-amber-300 dark:bg-amber-950/80 dark:text-amber-200 dark:border-amber-700'
                                        }`}
                                      >
                                        {catRes?.matched
                                          ? catRes.category.name
                                          : `Others (was: ${catRes?.rawOldValue || 'None'})`}
                                      </span>
                                      {item.subcategoryName && item.subcategoryName !== 'Other' && (
                                        <span className="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                                          {item.subcategoryName}
                                        </span>
                                      )}
                                      {item.itemSize && (
                                        <span
                                          className="inline-block text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700"
                                          title={`Size: ${item.itemSize}`}
                                        >
                                          {item.itemSize}
                                        </span>
                                      )}
                                      {(item.hasSets || (item.sets && item.sets.length > 0)) && (
                                        <span
                                          className="inline-block text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-purple-100 text-purple-800 dark:bg-purple-950/70 dark:text-purple-300 border border-purple-200 dark:border-purple-800"
                                          title={`${item.sets?.length || 0} option set(s)`}
                                        >
                                          Set {item.sets?.length ? `(${item.sets.length})` : ''}
                                        </span>
                                      )}
                                      {item.variationsEnabled && (() => {
                                        const vs = getVariationSummary(item);
                                        return (
                                          <span
                                            className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-md bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border border-sky-200 dark:border-sky-800 tabular-nums"
                                            title={`${vs.variationsCount} variation groups · ${vs.variants.length} combinations · ${vs.stockCount} total stock`}
                                          >
                                            <Layers className="w-2.5 h-2.5 shrink-0" />
                                            <span>
                                              {vs.variationsCount} {vs.variationsCount === 1 ? 'variation' : 'variations'}
                                            </span>
                                          </span>
                                        );
                                      })()}
                                      {/* Assigned Menus */}
                                      {item.menuIds && item.menuIds.length > 0 && item.menuIds.map((mId) => {
                                        const m = menus.find((x) => x.id === mId);
                                        if (!m) return null;
                                        return (
                                          <span
                                            key={mId}
                                            className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-teal-50 text-teal-800 dark:bg-teal-950/60 dark:text-teal-300 border border-teal-200 dark:border-teal-800"
                                            title={`Scheduled menu: ${m.name}`}
                                          >
                                            <Calendar className="w-2.5 h-2.5 shrink-0" />
                                            <span>{m.name}</span>
                                          </span>
                                        );
                                      })}
                                      {item.availability && (
                                        <span
                                          className="inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-md bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800"
                                          title={formatItemAvailabilitySummary(item.availability)}
                                        >
                                          <Clock className="w-2.5 h-2.5 shrink-0" />
                                          <span>Custom Hours</span>
                                        </span>
                                      )}
                                      {/* Not available now chip */}
                                      {(() => {
                                        const availStatus = isItemAvailableNow(item, menus);
                                        if (!availStatus.available) {
                                          return (
                                            <span
                                              className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800"
                                              title={availStatus.reason || 'Not available now'}
                                            >
                                              <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                                              <span>Not available now</span>
                                            </span>
                                          );
                                        }
                                        return null;
                                      })()}
                                      {/* Price drop chip */}
                                      {(() => {
                                        const drop = getActivePriceDrop(item);
                                        if (!drop) return null;
                                        return (
                                          <span
                                            className="inline-flex items-center gap-1 text-[10px] font-extrabold px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-200 dark:border-rose-800 tabular-nums"
                                            title={`Sale active: ₱${drop.salePrice.toFixed(2)} (-${drop.discountPercent}%)`}
                                          >
                                            <span>Price drop</span>
                                            <span>-{drop.discountPercent}%</span>
                                          </span>
                                        );
                                      })()}
                                    </div>
                                  </div>
                                  {(() => {
                                    const drop = getActivePriceDrop(item);
                                    const vs = item.variationsEnabled ? getVariationSummary(item) : null;
                                    const priceLabel =
                                      vs && vs.priceMax > vs.priceMin
                                        ? `₱${vs.priceMin.toFixed(2)}–₱${vs.priceMax.toFixed(2)}`
                                        : `₱${Number(vs ? vs.priceMin : item.price).toFixed(2)}`;

                                    if (drop) {
                                      return (
                                        <div className="text-right shrink-0 tabular-nums">
                                          <span className="block font-extrabold text-rose-600 dark:text-rose-400">
                                            {vs ? `From ₱${drop.salePrice.toFixed(2)}` : `₱${drop.salePrice.toFixed(2)}`}
                                          </span>
                                          <span className="block text-[10px] text-gray-400 line-through">
                                            {priceLabel}
                                          </span>
                                        </div>
                                      );
                                    }
                                    return (
                                      <span className="font-extrabold text-amber-600 shrink-0 tabular-nums">
                                        {priceLabel}
                                      </span>
                                    );
                                  })()}
                                </div>
                                {item.description && (
                                  <p className="text-[11px] text-gray-400 line-clamp-1 mt-1">
                                    {item.description}
                                  </p>
                                )}
                                {/* Read-only Variations Combinations Table inside item card */}
                                {item.variationsEnabled && (() => {
                                  const vs = getVariationSummary(item);
                                  if (vs.variants.length === 0) return null;
                                  return (
                                    <div className="mt-2 border border-gray-200 dark:border-zinc-800 rounded-lg overflow-hidden bg-gray-50/70 dark:bg-zinc-950/50">
                                      <div className="px-2.5 py-1 border-b border-gray-200 dark:border-zinc-800 flex items-center justify-between text-[10px] font-bold text-gray-600 dark:text-zinc-400">
                                        <span>Combinations ({vs.variants.length})</span>
                                        <span className={`tabular-nums ${vs.inStock ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                                          Total stock: {vs.stockCount}
                                        </span>
                                      </div>
                                      <div className="max-h-32 overflow-y-auto">
                                        <table className="w-full text-[11px]">
                                          <thead className="bg-gray-100/80 dark:bg-zinc-900 text-[10px] text-gray-500 dark:text-zinc-400 sticky top-0">
                                            <tr>
                                              <th className="text-left px-2.5 py-1 font-semibold">Combination</th>
                                              <th className="text-right px-2 py-1 font-semibold">Price</th>
                                              <th className="text-right px-2.5 py-1 font-semibold">Stock</th>
                                            </tr>
                                          </thead>
                                          <tbody className="divide-y divide-gray-200/70 dark:divide-zinc-800/80 tabular-nums">
                                            {vs.variants.map((v) => {
                                              const vHasSale =
                                                item.saleActive === true &&
                                                typeof v.salePrice === 'number' &&
                                                v.salePrice > 0 &&
                                                v.salePrice < v.price &&
                                                Boolean(getActivePriceDrop(item));
                                              return (
                                                <tr key={v.key} className="bg-white/70 dark:bg-zinc-900/50">
                                                  <td className="px-2.5 py-1 font-medium text-gray-800 dark:text-zinc-200 truncate max-w-[140px]" title={v.label}>
                                                    {v.label}
                                                  </td>
                                                  <td className="px-2 py-1 text-right font-semibold whitespace-nowrap">
                                                    {vHasSale ? (
                                                      <span>
                                                        <span className="text-rose-600 dark:text-rose-400">₱{Number(v.salePrice).toFixed(2)}</span>
                                                        <span className="text-[10px] text-gray-400 line-through ml-1">₱{Number(v.price).toFixed(2)}</span>
                                                      </span>
                                                    ) : (
                                                      <span className="text-gray-900 dark:text-white">₱{Number(v.price).toFixed(2)}</span>
                                                    )}
                                                  </td>
                                                  <td className={`px-2.5 py-1 text-right font-bold whitespace-nowrap ${Number(v.stock) > 0 ? 'text-gray-700 dark:text-zinc-300' : 'text-red-600 dark:text-red-400'}`}>
                                                    {Number(v.stock) || 0}
                                                  </td>
                                                </tr>
                                              );
                                            })}
                                          </tbody>
                                        </table>
                                      </div>
                                    </div>
                                  );
                                })()}
                              </div>

                              <div className="flex items-center justify-between pt-2 border-t border-gray-100 dark:border-zinc-800 mt-2">
                                <button
                                  onClick={() => handleToggleItemAvailability(item)}
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                                    item.available
                                      ? 'bg-emerald-100 text-emerald-800 hover:bg-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300'
                                      : 'bg-red-100 text-red-700 hover:bg-red-200 dark:bg-red-950/60 dark:text-red-300'
                                  }`}
                                  title="Click to toggle availability & update cuisine tags"
                                >
                                  {item.available ? '● In Stock' : '○ Unavailable'}
                                </button>
                                <div className="flex items-center gap-1">
                                  <button
                                    onClick={() => {
                                      setEditingItem(item);
                                      setItemName(item.name);
                                      setItemPrice(item.price);
                                      setItemDesc(item.description || '');
                                      setItemImageUrl(item.imageUrl || '');
                                      const resolvedForEdit = resolvedByItemId.get(item.id);
                                      setItemCategory(
                                        resolvedForEdit?.category.id ||
                                          activeMenuCategories[0]?.id ||
                                          'others'
                                      );
                                      setItemSubcategoryId(
                                        item.subcategoryId ||
                                          (item.subcategoryName === 'Other' ? 'other' : '')
                                      );
                                      setItemAvailable(item.available);
                                      setItemMenuIds(Array.isArray(item.menuIds) ? item.menuIds : []);
                                      setItemSize(item.itemSize || '');
                                      if (item.availability) {
                                        setItemHasAvailability(true);
                                        setItemAvailabilityDays(
                                          Array.isArray(item.availability.days) && item.availability.days.length > 0
                                            ? item.availability.days.map((d: any) => (typeof d === 'string' ? d.toLowerCase().trim() : Number(d)))
                                            : [1, 2, 3, 4, 5, 6, 0]
                                        );
                                        setItemAvailabilityStart(item.availability.start || '08:00');
                                        setItemAvailabilityEnd(item.availability.end || '22:00');
                                        setItemAvailabilityDateFrom(item.availability.dateFrom || '');
                                        setItemAvailabilityDateTo(item.availability.dateTo || '');
                                      } else {
                                        setItemHasAvailability(false);
                                        setItemAvailabilityDays([1, 2, 3, 4, 5, 6, 0]);
                                        setItemAvailabilityStart('08:00');
                                        setItemAvailabilityEnd('22:00');
                                        setItemAvailabilityDateFrom('');
                                        setItemAvailabilityDateTo('');
                                      }
                                      setItemSets(
                                        item.sets && Array.isArray(item.sets)
                                          ? JSON.parse(JSON.stringify(item.sets)).map(
                                              (s: any, idx: number) => {
                                                const resolvedName =
                                                  (typeof s.name === 'string' && s.name.trim())
                                                    ? s.name.trim()
                                                    : (typeof s.customName === 'string' && s.customName.trim())
                                                    ? s.customName.trim()
                                                    : (typeof s.subcategoryName === 'string' && s.subcategoryName.trim())
                                                    ? s.subcategoryName.trim()
                                                    : (s.name || '');
                                                return {
                                                  id: s.id || `set_${idx}`,
                                                  name: resolvedName,
                                                  customName: typeof s.customName === 'string' ? s.customName : (resolvedName || null),
                                                  subcategoryId: s.subcategoryId || null,
                                                  subcategoryName: s.subcategoryName || null,
                                                  required: Boolean(s.required),
                                                  minSelect:
                                                    typeof s.minSelect === 'number'
                                                      ? s.minSelect
                                                      : s.required
                                                      ? 1
                                                      : 0,
                                                  maxSelect: Math.max(1, Number(s.maxSelect) || 1),
                                                  sortOrder:
                                                    typeof s.sortOrder === 'number'
                                                      ? s.sortOrder
                                                      : idx,
                                                  choices: s.choices || []
                                                };
                                              }
                                            )
                                          : []
                                      );
                                      setItemModalOpen(true);
                                    }}
                                    className="p-1 text-gray-400 hover:text-amber-600 rounded-md hover:bg-gray-100 dark:hover:bg-zinc-800"
                                    title="Edit Item"
                                  >
                                    <Edit className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    onClick={() => handleDeleteItem(item.id)}
                                    className="p-1 text-gray-400 hover:text-red-600 rounded-md hover:bg-gray-100 dark:hover:bg-zinc-800"
                                    title="Delete Item"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                                  );
                                })}
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
          </div>
        );
      })()}

              {/* TAB: VOUCHERS */}
              {activeTab === 'vouchers' && (
                <div className="space-y-4">
                  <PromoCodesTab
                    embeddedMerchantId={selectedMerchant.id}
                    embeddedMerchantName={selectedMerchant.name}
                  />
                </div>
              )}

              {/* TAB 5: ORDERS & EARNINGS */}
              {activeTab === 'orders' && (
                <div className="space-y-6">
                  {selectedMerchant.chainId && currentChainOutlets.length > 1 && (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-2xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/50">
                      <div className="text-xs">
                        <span className="font-extrabold text-amber-900 dark:text-amber-200 block">
                          Chain Financials &amp; Payout Scope
                        </span>
                        <span className="text-[11px] text-amber-800/80 dark:text-amber-300/80">
                          Switch between this outlet and combined totals across all {currentChainOutlets.length} outlets.
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 bg-white dark:bg-zinc-900 p-1 rounded-xl border border-amber-200 dark:border-zinc-700 self-start sm:self-auto">
                        <button
                          type="button"
                          onClick={() => setPayoutScope('outlet')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                            payoutScope === 'outlet'
                              ? 'bg-amber-400 text-black'
                              : 'text-gray-600 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800'
                          }`}
                        >
                          This Outlet ({selectedMerchant.branchCode || 'Selected'})
                        </button>
                        <button
                          type="button"
                          onClick={() => setPayoutScope('chain')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
                            payoutScope === 'chain'
                              ? 'bg-amber-400 text-black'
                              : 'text-gray-600 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800'
                          }`}
                        >
                          Entire Chain ({currentChainOutlets.length} outlets)
                        </button>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const useChain = Boolean(selectedMerchant.chainId && currentChainOutlets.length > 1 && payoutScope === 'chain');
                    const displayOrders = useChain ? chainOrders : merchantOrders;
                    const displayPayouts = useChain ? chainPayouts : payouts;

                    let scopeGross = 0;
                    let scopeComm = 0;
                    const outletMap = new Map<string, Merchant>();
                    currentChainOutlets.forEach((o) => outletMap.set(o.id, o));

                    const breakdownMap: Record<string, { outlet: Merchant; ordersCount: number; deliveredCount: number; gross: number; comm: number; net: number; paidOut: number; pendingOut: number }> = {};
                    if (useChain) {
                      currentChainOutlets.forEach((o) => {
                        breakdownMap[o.id] = { outlet: o, ordersCount: 0, deliveredCount: 0, gross: 0, comm: 0, net: 0, paidOut: 0, pendingOut: 0 };
                      });
                    }

                    displayOrders.forEach((o) => {
                      const outletObj = (o.merchantId && outletMap.get(o.merchantId)) || selectedMerchant;
                      const rate = outletObj.commissionRate ?? defaultMerchantCommission;
                      const sub = Number(o.fees?.subtotal || 0);
                      const isDelivered = o.status === 'Delivered';

                      if (useChain && o.merchantId && breakdownMap[o.merchantId]) {
                        breakdownMap[o.merchantId].ordersCount += 1;
                      }

                      if (isDelivered) {
                        const c = (sub * rate) / 100;
                        scopeGross += sub;
                        scopeComm += c;
                        if (useChain && o.merchantId && breakdownMap[o.merchantId]) {
                          breakdownMap[o.merchantId].deliveredCount += 1;
                          breakdownMap[o.merchantId].gross += sub;
                          breakdownMap[o.merchantId].comm += c;
                          breakdownMap[o.merchantId].net += (sub - c);
                        }
                      }
                    });

                    if (useChain) {
                      displayPayouts.forEach((p) => {
                        if (p.merchantId && breakdownMap[p.merchantId]) {
                          if (p.status === 'Paid') breakdownMap[p.merchantId].paidOut += Number(p.amount || 0);
                          else breakdownMap[p.merchantId].pendingOut += Number(p.amount || 0);
                        }
                      });
                    }

                    const scopeNet = scopeGross - scopeComm;

                    return (
                      <>
                        {/* Financials Overview Cards */}
                        <div className="grid grid-cols-3 gap-3">
                          <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800">
                            <span className="text-[10px] uppercase font-bold text-gray-400">
                              {useChain ? 'Chain Gross Subtotal' : 'Gross Goods Subtotal'}
                            </span>
                            <div className="text-base font-black text-gray-900 dark:text-white mt-1">
                              ₱{(useChain ? scopeGross : financials.grossSubtotal).toFixed(2)}
                            </div>
                          </div>
                          <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200">
                            <span className="text-[10px] uppercase font-bold text-amber-800 dark:text-amber-300">
                              {useChain
                                ? 'Combined Comm.'
                                : `Platform Comm. (${selectedMerchant.commissionRate ?? defaultMerchantCommission}%${
                                    selectedMerchant.commissionRate == null ? ' default' : ''
                                  })`}
                            </span>
                            <div className="text-base font-black text-amber-600 mt-1">
                              ₱{(useChain ? scopeComm : financials.commission).toFixed(2)}
                            </div>
                          </div>
                          <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200">
                            <span className="text-[10px] uppercase font-bold text-emerald-800 dark:text-emerald-300">
                              {useChain ? 'Chain Net Payout' : 'Net Merchant Payout'}
                            </span>
                            <div className="text-base font-black text-emerald-600 mt-1">
                              ₱{(useChain ? scopeNet : financials.netEarnings).toFixed(2)}
                            </div>
                          </div>
                        </div>

                        {/* Per-Outlet Breakdown Table when Chain Scope selected */}
                        {useChain && (
                          <div className="border border-gray-200 dark:border-zinc-800 rounded-2xl overflow-hidden shadow-xs">
                            <div className="px-4 py-2.5 bg-gray-50 dark:bg-zinc-850/60 border-b border-gray-200 dark:border-zinc-800 font-extrabold text-[11px] uppercase tracking-wider text-gray-700 dark:text-zinc-300">
                              Per-Outlet Financial Breakdown
                            </div>
                            <div className="overflow-x-auto">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-gray-50/70 dark:bg-zinc-900 uppercase font-bold text-[10px] text-gray-500 border-b border-gray-100 dark:border-zinc-800">
                                  <tr>
                                    <th className="px-3.5 py-2.5">Outlet</th>
                                    <th className="px-3.5 py-2.5">Delivered / Total</th>
                                    <th className="px-3.5 py-2.5">Gross</th>
                                    <th className="px-3.5 py-2.5">Comm.</th>
                                    <th className="px-3.5 py-2.5">Net</th>
                                    <th className="px-3.5 py-2.5">Payouts (Paid / Pending)</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-100 dark:divide-zinc-800">
                                  {Object.values(breakdownMap).map((b) => (
                                    <tr key={b.outlet.id} className="hover:bg-gray-50 dark:hover:bg-zinc-800/40">
                                      <td className="px-3.5 py-2.5 font-bold text-gray-900 dark:text-white">
                                        {formatShopDisplayName(b.outlet, true)}
                                      </td>
                                      <td className="px-3.5 py-2.5">
                                        {b.deliveredCount} / {b.ordersCount}
                                      </td>
                                      <td className="px-3.5 py-2.5 font-semibold">₱{b.gross.toFixed(2)}</td>
                                      <td className="px-3.5 py-2.5 text-amber-600 font-semibold">₱{b.comm.toFixed(2)}</td>
                                      <td className="px-3.5 py-2.5 text-emerald-600 font-bold">₱{b.net.toFixed(2)}</td>
                                      <td className="px-3.5 py-2.5 text-[11px]">
                                        <span className="text-emerald-600 font-bold">₱{b.paidOut.toFixed(0)}</span>
                                        {' / '}
                                        <span className="text-amber-600 font-bold">₱{b.pendingOut.toFixed(0)}</span>
                                      </td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        )}

                        {/* Create Payout Generator */}
                        <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 space-y-3">
                          <span className="text-xs font-bold uppercase text-gray-700 dark:text-zinc-300 block">
                            Generate Merchant Remittance Payout ({formatShopDisplayName(selectedMerchant, true)})
                          </span>
                          <div className="flex gap-2">
                            <input
                              type="number"
                              value={payoutAmount}
                              onChange={(e) => setPayoutAmount(Number(e.target.value))}
                              placeholder="Amount in PHP"
                              className="flex-1 px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                            />
                            <button
                              onClick={handleCreatePayout}
                              disabled={creatingPayout || payoutAmount <= 0}
                              className="delivio-btn-yellow px-4 py-2 rounded-xl text-xs font-bold"
                            >
                              Create Payout
                            </button>
                          </div>

                          {/* Payouts list */}
                          <div className="space-y-1.5 pt-2">
                            {displayPayouts.length === 0 ? (
                              <div className="text-center text-xs text-gray-400 py-4">No payouts recorded yet.</div>
                            ) : (
                              displayPayouts.map((p) => (
                                <div
                                  key={p.id}
                                  className="flex items-center justify-between p-2.5 rounded-xl bg-white dark:bg-zinc-850 text-xs border border-gray-100 dark:border-zinc-800"
                                >
                                  <div>
                                    <span className="font-bold text-gray-900 dark:text-white">
                                      ₱{Number(p.amount).toFixed(2)}
                                    </span>
                                    <span className="text-[11px] font-semibold text-gray-600 dark:text-zinc-300 ml-2">
                                      {formatShopDisplayName(
                                        {
                                          name: p.merchantName || selectedMerchant.name,
                                          branchName: p.branchName,
                                          branchCode: p.branchCode
                                        },
                                        true
                                      )}
                                    </span>
                                    <span className="text-gray-400 ml-2">
                                      {formatTimestamp(p.createdAt)}
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                        p.status === 'Paid'
                                          ? 'bg-emerald-100 text-emerald-800'
                                          : 'bg-amber-100 text-amber-800'
                                      }`}
                                    >
                                      {p.status}
                                    </span>
                                    {p.status === 'Pending' && (
                                      <button
                                        onClick={() => handleMarkPayoutPaid(p.id)}
                                        className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold text-[11px]"
                                      >
                                        Mark as paid
                                      </button>
                                    )}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        </div>
                      </>
                    );
                  })()}
                </div>
              )}

              {/* TAB 6: CHANGE REQUESTS */}
              {activeTab === 'changes' && (
                <div className="space-y-3">
                  {changeRequests.length === 0 ? (
                    <div className="p-8 text-center text-xs text-gray-400">
                      No change requests on file for this merchant.
                    </div>
                  ) : (
                    changeRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-4 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-900 text-xs space-y-2"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold uppercase text-amber-600">
                            Requested Change: {req.kind}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              req.status === 'Pending'
                                ? 'bg-amber-100 text-amber-800'
                                : req.status === 'Approved'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-red-100 text-red-800'
                            }`}
                          >
                            {req.status}
                          </span>
                        </div>
                        {req.kind === 'location' ? (
                          <div className="text-gray-700 dark:text-zinc-300 space-y-0.5">
                            <p>
                              <strong>Requested Location:</strong>{' '}
                              {(() => {
                                const val = req.requestedValue || req.newValue;
                                if (typeof val === 'string') return val;
                                if (val && typeof val === 'object') {
                                  return `${val.address || 'Address'} (${val.lat}, ${val.lng})`;
                                }
                                return 'New Pin Location';
                              })()}
                            </p>
                            {req.reason && (
                              <p className="text-[11px] text-gray-500">
                                Merchant note: {req.reason}
                              </p>
                            )}
                          </div>
                        ) : (
                          <p className="text-gray-700 dark:text-zinc-300">
                            Proposed value: <strong>{String(req.newValue)}</strong> (Old:{' '}
                            <span className="line-through">{String(req.oldValue)}</span>)
                          </p>
                        )}
                        {req.rejectReason && (
                          <p className="text-xs text-red-600 dark:text-red-400 mt-1 font-semibold">
                            Rejection Reason: {req.rejectReason}
                          </p>
                        )}
                        {req.status === 'Pending' && (
                          <div className="flex justify-end gap-2 pt-2">
                            <button
                              onClick={() => {
                                setTargetChangeRequest(req);
                                setRejectChangeModalOpen(true);
                              }}
                              className="px-3 py-1.5 rounded-xl border border-red-300 text-red-600 text-xs font-bold"
                            >
                              Reject
                            </button>
                            <button
                              onClick={() => handleApproveChange(req)}
                              className="px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                            >
                              Approve & Apply
                            </button>
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB 7: EDIT HISTORY */}
              {activeTab === 'history' && (
                <div className="space-y-2">
                  {editHistory.length === 0 ? (
                    <div className="p-8 text-center text-xs text-gray-400">
                      No profile modification logs.
                    </div>
                  ) : (
                    editHistory.map((entry, i) => (
                      <div
                        key={i}
                        className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-900 border border-gray-100 dark:border-zinc-800 text-xs"
                      >
                        <div className="flex justify-between items-center mb-1">
                          <span className="font-bold uppercase text-amber-600 text-[10px]">
                            {entry.field}
                          </span>
                          <span className="text-gray-400 text-[10px]">
                            {formatTimestamp(entry.at)}
                          </span>
                        </div>
                        <div className="text-gray-700 dark:text-zinc-300">
                          Changed from "{String(entry.oldValue || '—')}" to "
                          {String(entry.newValue)}"
                        </div>
                        <div className="text-[10px] text-gray-400 mt-1">
                          By: {entry.editedByName}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* TAB: REVIEWS (Customer and Driver Reviews) */}
              {activeTab === 'reviews' && (
                <div className="space-y-5">
                  {/* Sub-tab Selector */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-2 p-1 bg-gray-100 dark:bg-zinc-800 rounded-xl w-fit">
                      <button
                        type="button"
                        onClick={() => setReviewsTab('customers')}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          reviewsTab === 'customers'
                            ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                            : 'text-gray-500 hover:text-gray-700 dark:text-zinc-400'
                        }`}
                      >
                        From Customers ({merchantReviews.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setReviewsTab('drivers')}
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                          reviewsTab === 'drivers'
                            ? 'bg-white dark:bg-zinc-900 text-gray-900 dark:text-white shadow-xs'
                            : 'text-gray-500 hover:text-gray-700 dark:text-zinc-400'
                        }`}
                      >
                        From Drivers ({driverRiderReviews.length})
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => fetchMerchantReviews(selectedMerchant.id)}
                      className="text-xs text-amber-600 hover:text-amber-700 font-bold flex items-center gap-1 self-start sm:self-auto"
                    >
                      <RotateCw className="w-3.5 h-3.5" /> Refresh Reviews
                    </button>
                  </div>

                  {/* Rating Header Overview */}
                  <div className="bg-gray-50 dark:bg-zinc-850/60 rounded-2xl p-5 border border-gray-200 dark:border-zinc-800">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                      <div className="flex items-center gap-4">
                        <div className="w-20 h-20 rounded-2xl bg-amber-400 flex flex-col items-center justify-center text-black shrink-0 shadow-md shadow-amber-400/20">
                          <span className="text-3xl font-black leading-none">{reviewStats.avg}</span>
                          <div className="flex items-center gap-0.5 mt-1">
                            {[1, 2, 3, 4, 5].map((s) => (
                              <Star
                                key={s}
                                className={`w-3 h-3 ${
                                  s <= Math.round(Number(reviewStats.avg))
                                    ? 'fill-black text-black'
                                    : 'text-black/30'
                                }`}
                              />
                            ))}
                          </div>
                        </div>
                        <div>
                          <h4 className="font-extrabold text-base text-gray-900 dark:text-white">
                            {reviewsTab === 'customers' ? 'Customer Rating' : 'Driver Partner Rating'}
                          </h4>
                          <p className="text-xs text-gray-500 dark:text-zinc-400 mt-0.5">
                            Based on {reviewStats.count} verified {reviewsTab === 'customers' ? 'customer' : 'driver'} review{reviewStats.count !== 1 ? 's' : ''}
                          </p>
                          <div className="mt-1 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                            <Store className="w-3 h-3" />
                            <span>{selectedMerchant.name}</span>
                          </div>
                        </div>
                      </div>

                      {/* Star Distribution Breakdown */}
                      <div className="flex-1 max-w-xs space-y-1.5 text-xs">
                        {[5, 4, 3, 2, 1].map((stars) => {
                          const count = reviewStats.dist[stars] || 0;
                          const pct = reviewStats.totalRated > 0 ? (count / reviewStats.totalRated) * 100 : 0;
                          return (
                            <div key={stars} className="flex items-center gap-2">
                              <span className="w-12 text-[11px] font-bold text-gray-600 dark:text-zinc-400 flex items-center gap-1">
                                <span>{stars}</span>
                                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                              </span>
                              <div className="flex-1 h-2 rounded-full bg-gray-200 dark:bg-zinc-700 overflow-hidden">
                                <div
                                  className="h-full bg-amber-400 rounded-full transition-all duration-300"
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                              <span className="w-8 text-[11px] text-right text-gray-400 font-mono">
                                {count}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Reviews List */}
                  {reviewsTab === 'customers' ? (
                    <div className="space-y-3">
                      <h4 className="font-extrabold text-xs uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                        Customer Reviews ({merchantReviews.length})
                      </h4>

                      {loadingMerchantReviews ? (
                        <div className="py-12 flex flex-col items-center justify-center gap-2 text-gray-400 text-xs">
                          <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
                          <span>Loading customer reviews...</span>
                        </div>
                      ) : merchantReviews.length === 0 ? (
                        <div className="py-12 text-center bg-gray-50 dark:bg-zinc-850/40 rounded-2xl border border-dashed border-gray-200 dark:border-zinc-800 p-6 space-y-2">
                          <Star className="w-8 h-8 text-gray-300 dark:text-zinc-700 mx-auto" />
                          <p className="text-xs font-bold text-gray-600 dark:text-zinc-400">
                            No customer reviews recorded yet
                          </p>
                          <p className="text-[11px] text-gray-400 max-w-sm mx-auto">
                            Customer ratings and comments submitted on completed orders will appear here.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {merchantReviews.map((rev) => {
                            const mRating = Number(rev.ratingMerchant ?? rev.rating) || 5;
                            const revDate = parseDate(rev.createdAt);
                            const dateStr = revDate ? formatRelativeTime(revDate) : 'Recently';
                            const cached = rev.customerId ? userDirectoryCache[rev.customerId] : null;
                            const custName = cached?.name || rev.customerName || 'Delivio Customer';
                            const custEmail = cached?.email || rev.customerEmail;
                            const custPhone = cached?.phone || rev.customerPhone;
                            const custPhoto = cached?.photoUrl || rev.customerPhotoUrl;

                            return (
                              <div
                                key={rev.id}
                                className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-2xs space-y-2.5 text-xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-9 h-9 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 font-bold flex items-center justify-center shrink-0 overflow-hidden text-xs">
                                      {custPhoto ? (
                                        <img
                                          src={custPhoto}
                                          alt={custName}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <span>{custName.charAt(0).toUpperCase()}</span>
                                      )}
                                    </div>
                                    <div>
                                      <div className="font-extrabold text-gray-900 dark:text-white flex items-center gap-1.5 flex-wrap">
                                        <span>{custName}</span>
                                        {rev.customerId && (
                                          <span className="font-mono text-[10px] text-gray-400 font-normal">
                                            ({rev.customerId.substring(0, 8)}...)
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2 text-[10px] text-gray-400">
                                        <span>{dateStr}</span>
                                        {custEmail && <span>• {custEmail}</span>}
                                        {custPhone && <span>• {custPhone}</span>}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 px-2 py-0.5 rounded-lg shrink-0">
                                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                    <span className="font-black text-amber-900 dark:text-amber-300 text-xs">
                                      {mRating.toFixed(1)}
                                    </span>
                                  </div>
                                </div>

                                <p className="text-gray-700 dark:text-zinc-300 leading-relaxed text-xs">
                                  {rev.commentMerchant || rev.comment || (
                                    <span className="italic text-gray-400">No written comment provided</span>
                                  )}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-gray-100 dark:border-zinc-800 text-[10px] text-gray-400">
                                  {(rev.orderNumber || rev.orderId) && (
                                    <span className="font-mono font-bold bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-zinc-200 px-2 py-0.5 rounded">
                                      Order {formatOrderNumber({ orderNumber: rev.orderNumber, id: rev.orderId })}
                                    </span>
                                  )}
                                  {rev.tags && rev.tags.length > 0 && rev.tags.map((tag, tIdx) => (
                                    <span key={tIdx} className="bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded font-medium">
                                      #{tag}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <h4 className="font-extrabold text-xs uppercase tracking-wider text-gray-500 dark:text-zinc-400">
                        Driver Partner Reviews ({driverRiderReviews.length})
                      </h4>

                      {loadingDriverReviews ? (
                        <div className="py-12 flex flex-col items-center justify-center gap-2 text-gray-400 text-xs">
                          <Loader2 className="w-6 h-6 animate-spin text-amber-500" />
                          <span>Loading driver partner reviews...</span>
                        </div>
                      ) : driverRiderReviews.length === 0 ? (
                        <div className="py-12 text-center bg-gray-50 dark:bg-zinc-850/40 rounded-2xl border border-dashed border-gray-200 dark:border-zinc-800 p-6 space-y-2">
                          <Star className="w-8 h-8 text-gray-300 dark:text-zinc-700 mx-auto" />
                          <p className="text-xs font-bold text-gray-600 dark:text-zinc-400">
                            No driver partner reviews recorded yet
                          </p>
                          <p className="text-[11px] text-gray-400 max-w-sm mx-auto">
                            Reviews and feedback submitted by delivery drivers regarding kitchen wait times and pickup experience will appear here.
                          </p>
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {driverRiderReviews.map((rev) => {
                            const dRating = Number(rev.ratingMerchant ?? rev.rating) || 5;
                            const revDate = parseDate(rev.createdAt);
                            const dateStr = revDate ? formatRelativeTime(revDate) : 'Recently';
                            const cached = rev.riderId ? userDirectoryCache[rev.riderId] : null;
                            const driverName = cached?.name || rev.riderName || 'Delivio Driver';
                            const driverCode = cached?.riderCode || rev.riderCode;
                            const driverPhone = cached?.phone;
                            const driverVehicle = cached?.vehicleModel
                              ? `${cached.vehicleModel}${cached.plate ? ` (${cached.plate})` : ''}`
                              : null;
                            const driverPhoto = cached?.photoUrl;

                            return (
                              <div
                                key={rev.id}
                                className="p-4 rounded-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 shadow-2xs space-y-2.5 text-xs"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2.5">
                                    <div className="w-9 h-9 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-400 font-bold flex items-center justify-center shrink-0 overflow-hidden text-xs">
                                      {driverPhoto ? (
                                        <img
                                          src={driverPhoto}
                                          alt={driverName}
                                          className="w-full h-full object-cover"
                                        />
                                      ) : (
                                        <span>{driverName.charAt(0).toUpperCase()}</span>
                                      )}
                                    </div>
                                    <div>
                                      <div className="font-extrabold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
                                        <span>{driverName}</span>
                                        {driverCode && (
                                          <span className="font-mono text-[10px] font-bold px-1.5 py-0.2 bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300 rounded">
                                            {driverCode}
                                          </span>
                                        )}
                                      </div>
                                      <div className="flex items-center gap-2 text-[10px] text-gray-400">
                                        <span>{dateStr}</span>
                                        {driverPhone && <span>• {driverPhone}</span>}
                                        {driverVehicle && <span>• {driverVehicle}</span>}
                                      </div>
                                    </div>
                                  </div>

                                  <div className="flex items-center gap-1 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900/60 px-2 py-0.5 rounded-lg shrink-0">
                                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                    <span className="font-black text-emerald-900 dark:text-emerald-300 text-xs">
                                      {dRating.toFixed(1)}
                                    </span>
                                  </div>
                                </div>

                                <p className="text-gray-700 dark:text-zinc-300 leading-relaxed text-xs">
                                  {rev.comment || rev.commentMerchant || (
                                    <span className="italic text-gray-400">No written feedback provided</span>
                                  )}
                                </p>

                                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-gray-100 dark:border-zinc-800 text-[10px] text-gray-400">
                                  {(rev.orderNumber || rev.orderId) && (
                                    <span className="font-mono font-bold bg-gray-100 dark:bg-zinc-800 text-gray-800 dark:text-zinc-200 px-2 py-0.5 rounded">
                                      Trip / Order {formatOrderNumber({ orderNumber: rev.orderNumber, id: rev.orderId })}
                                    </span>
                                  )}
                                  {rev.waitDurationMinutes !== undefined && (
                                    <span className="bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 px-1.5 py-0.5 rounded font-medium">
                                      Wait: {rev.waitDurationMinutes} mins
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* TAB: POS (READ-ONLY) */}
              {activeTab === 'pos' && selectedMerchant && (
                <MerchantPosTab
                  merchant={selectedMerchant}
                  platformTimezone={platformTimezone}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Menu Item Modal */}
      {itemModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-gray-900 dark:text-white">
                  {editingItem ? 'Edit Menu Item' : 'Add New Item'}
                </h3>
                <p className="text-xs text-gray-500">
                  Configure item pricing, description, category, and customization sets.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setItemModalOpen(false)}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveItem} className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Item Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={itemName}
                  onChange={(e) => setItemName(e.target.value)}
                  required
                  placeholder="e.g. Delivio Special Burger"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400">
                      {editingItem?.variationsEnabled ? 'Derived Price (PHP)' : 'Base Price (PHP)'}{' '}
                      {!editingItem?.variationsEnabled && <span className="text-red-500">*</span>}
                    </label>
                    {editingItem?.variationsEnabled && (
                      <span className="text-[10px] font-bold text-sky-700 dark:text-sky-400">
                        Auto-derived
                      </span>
                    )}
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={itemPrice}
                    disabled={Boolean(editingItem?.variationsEnabled)}
                    readOnly={Boolean(editingItem?.variationsEnabled)}
                    onChange={(e) => setItemPrice(Number(e.target.value))}
                    required={!editingItem?.variationsEnabled}
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-bold disabled:bg-gray-100 dark:disabled:bg-zinc-900 disabled:text-gray-500 disabled:cursor-not-allowed tabular-nums"
                  />
                  {editingItem?.variationsEnabled && (() => {
                    const vs = getVariationSummary(editingItem);
                    return (
                      <p className="text-[11px] text-gray-500 dark:text-zinc-400 mt-1 tabular-nums">
                        Lowest variant price ({vs.priceMax > vs.priceMin ? `₱${vs.priceMin.toFixed(2)}–₱${vs.priceMax.toFixed(2)}` : `₱${vs.priceMin.toFixed(2)}`}). Managed via variations.
                      </p>
                    );
                  })()}
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                    Category ({selectedMerchant.type === 'food' ? 'Food & Restaurant' : 'Convenience'}) <span className="text-red-500">*</span>
                  </label>
                  {(() => {
                    const modalActiveCategories = getActiveMainCategoriesForType(
                      mainCategories,
                      selectedMerchant.type
                    );
                    const editingCatResolution = editingItem
                      ? resolveItemMainCategory(editingItem, modalActiveCategories)
                      : null;
                    return (
                      <>
                        <select
                          value={itemCategory}
                          onChange={(e) => setItemCategory(e.target.value)}
                          required
                          className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-medium"
                        >
                          <option value="">-- Select Category --</option>
                          {modalActiveCategories.map((cat) => (
                            <option key={cat.id} value={cat.id}>
                              {cat.name}
                            </option>
                          ))}
                        </select>
                        {editingCatResolution && !editingCatResolution.matched && (
                          <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 mt-1">
                            Unmatched category &ldquo;{editingCatResolution.rawOldValue || 'None'}&rdquo; is shown as Others. Pick a category above or save as Others.
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>

              {/* Item Size (Optional) for Convenience Shops */}
              {selectedMerchant.type === 'convenience' && (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400">
                      Item size (optional)
                    </label>
                    <span className="text-[10px] text-gray-400">{itemSize.length}/20</span>
                  </div>
                  <input
                    type="text"
                    maxLength={20}
                    value={itemSize}
                    onChange={(e) => setItemSize(e.target.value.slice(0, 20))}
                    placeholder="e.g. 500ml, 1L, Large, 250g, 1 pack"
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-medium"
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Optional package, bottle, or container size (max 20 characters).
                  </p>
                </div>
              )}

              {/* Category Class (Subcategory) */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400">
                    Category Class
                  </label>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setQuickAddSubOpen(!quickAddSubOpen)}
                      className="text-[11px] font-bold text-amber-600 hover:text-amber-700 dark:text-amber-400 flex items-center gap-0.5"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                    <span className="text-gray-300 dark:text-zinc-700">|</span>
                    <button
                      type="button"
                      onClick={() => setManageSubcategoriesOpen(true)}
                      className="text-[11px] font-bold text-gray-500 hover:text-gray-700 dark:text-zinc-400 dark:hover:text-zinc-200"
                    >
                      Manage
                    </button>
                  </div>
                </div>

                <select
                  value={itemSubcategoryId}
                  onChange={(e) => setItemSubcategoryId(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-medium"
                >
                  <option value="">None / Other</option>
                  {subcategories.map((sub) => (
                    <option key={sub.id} value={sub.id}>
                      {sub.name}
                    </option>
                  ))}
                </select>

                {quickAddSubOpen && (
                  <div className="mt-2 p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center gap-2">
                    <input
                      type="text"
                      value={newSubcategoryName}
                      onChange={(e) => setNewSubcategoryName(e.target.value)}
                      placeholder="New Category Class name..."
                      className="flex-1 px-2.5 py-1 text-xs rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-850 text-gray-900 dark:text-white"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleQuickAddSubcategory();
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleQuickAddSubcategory}
                      disabled={addingSubcategory || !newSubcategoryName.trim()}
                      className="px-3 py-1 bg-amber-400 hover:bg-amber-500 text-black text-xs font-bold rounded-lg disabled:opacity-50"
                    >
                      {addingSubcategory ? 'Saving...' : 'Save'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setQuickAddSubOpen(false);
                        setNewSubcategoryName('');
                      }}
                      className="p-1 text-gray-400 hover:text-gray-600 rounded"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Description
                </label>
                <textarea
                  rows={2}
                  value={itemDesc}
                  onChange={(e) => setItemDesc(e.target.value)}
                  placeholder="Short description of ingredients, flavor, or serving size..."
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Image URL
                </label>
                <input
                  type="url"
                  value={itemImageUrl}
                  onChange={(e) => setItemImageUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                />
              </div>

              {/* Menus Multi-Select and Availability Editor side by side */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start">
                {/* Menus Multi-Select (menuIds) */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 space-y-2 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="block text-xs font-semibold uppercase text-gray-700 dark:text-zinc-300">
                        Menus ({itemMenuIds.length} selected)
                      </label>
                      {menus.length > 0 && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setItemMenuIds(menus.map((m) => m.id))}
                            className="text-[10px] font-bold text-amber-600 hover:text-amber-700 dark:text-amber-400"
                          >
                            Select All
                          </button>
                          <span className="text-gray-300 dark:text-zinc-700">|</span>
                          <button
                            type="button"
                            onClick={() => setItemMenuIds([])}
                            className="text-[10px] font-bold text-gray-500 hover:text-gray-700 dark:text-zinc-400"
                          >
                            Clear
                          </button>
                        </div>
                      )}
                    </div>

                    {menus.length === 0 ? (
                      <div className="text-[11px] text-gray-400">
                        No custom menus created yet. This item will be available all day during normal shop opening hours.
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                        {menus.map((menu) => {
                          const isChecked = itemMenuIds.includes(menu.id);
                          const timeStr =
                            menu.schedule?.start && menu.schedule?.end
                              ? `${menu.schedule.start} - ${menu.schedule.end}`
                              : 'All day';

                          return (
                            <label
                              key={menu.id}
                              className={`flex items-center justify-between p-2 rounded-lg border text-xs cursor-pointer transition-colors ${
                                isChecked
                                  ? 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                                  : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 hover:bg-gray-50'
                              }`}
                            >
                              <div className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setItemMenuIds([...itemMenuIds, menu.id]);
                                    } else {
                                      setItemMenuIds(itemMenuIds.filter((id) => id !== menu.id));
                                    }
                                  }}
                                  className="w-4 h-4 rounded-sm text-amber-500 focus:ring-amber-400"
                                />
                                <div>
                                  <span className="font-bold text-gray-900 dark:text-white block">
                                    {menu.name}
                                  </span>
                                  <span className="text-[10px] text-gray-400">
                                    {timeStr} {!menu.active && '(Paused)'}
                                  </span>
                                </div>
                              </div>
                              <span
                                className={`text-[10px] font-bold px-1.5 py-0.5 rounded-sm ${
                                  menu.active
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                                    : 'bg-gray-100 text-gray-600 dark:bg-zinc-800 dark:text-zinc-400'
                                }`}
                              >
                                {menu.active ? 'Active' : 'Inactive'}
                              </span>
                            </label>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <p className="text-[11px] text-gray-400 pt-1">
                    Select which menu schedule(s) this item belongs to. If no menus are selected, the item is part of the general all-day catalog.
                  </p>
                </div>

                {/* Availability Editor (item.availability: days, start, end, dateFrom, dateTo) */}
                <div className="p-3.5 rounded-xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div>
                      <label className="block text-xs font-semibold uppercase text-gray-700 dark:text-zinc-300">
                        Availability Schedule
                      </label>
                      <span className="text-[10px] text-gray-400">
                        Specific days, hours & date range
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setItemHasAvailability(!itemHasAvailability)}
                      className={`px-2.5 py-1 rounded-full text-xs font-bold transition-colors ${
                        itemHasAvailability
                          ? 'bg-amber-400 text-black shadow-2xs font-extrabold'
                          : 'bg-gray-200 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300 hover:bg-gray-300'
                      }`}
                    >
                      {itemHasAvailability ? 'Custom Schedule' : 'Always Available'}
                    </button>
                  </div>

                  {/* Summary Line */}
                  <div className="p-2.5 rounded-lg bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/40 text-[11px] flex items-start gap-2">
                    <Clock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-0.5 min-w-0">
                      <span className="text-[10px] uppercase font-extrabold tracking-wider text-amber-900 dark:text-amber-300 block">
                        Availability Summary
                      </span>
                      <p className="font-bold text-gray-800 dark:text-zinc-200 leading-tight">
                        {formatItemAvailabilitySummary(
                          itemHasAvailability
                            ? {
                                days: itemAvailabilityDays,
                                start: itemAvailabilityStart,
                                end: itemAvailabilityEnd,
                                dateFrom: itemAvailabilityDateFrom || null,
                                dateTo: itemAvailabilityDateTo || null
                              }
                            : null
                        )}
                      </p>
                    </div>
                  </div>

                  {itemHasAvailability ? (
                    <div className="space-y-2.5 pt-1">
                      {/* Days of Week */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[10px] font-bold uppercase text-gray-600 dark:text-zinc-400">
                            Active Days
                          </span>
                          <div className="flex items-center gap-1.5 text-[10px]">
                            <button
                              type="button"
                              onClick={() => setItemAvailabilityDays([0, 1, 2, 3, 4, 5, 6])}
                              className="font-bold text-amber-600 hover:underline"
                            >
                              All
                            </button>
                            <span className="text-gray-300">|</span>
                            <button
                              type="button"
                              onClick={() => setItemAvailabilityDays([1, 2, 3, 4, 5])}
                              className="font-bold text-amber-600 hover:underline"
                            >
                              Weekdays
                            </button>
                            <span className="text-gray-300">|</span>
                            <button
                              type="button"
                              onClick={() => setItemAvailabilityDays([6, 0])}
                              className="font-bold text-amber-600 hover:underline"
                            >
                              Weekends
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1.5 w-full">
                          {DAYS_OF_WEEK.map((day) => {
                            const isSelected = itemAvailabilityDays.some(
                              (d) => d === day.id || d === day.key || String(d).toLowerCase() === day.key
                            );
                            return (
                              <button
                                type="button"
                                key={day.id}
                                onClick={() => {
                                  if (isSelected) {
                                    if (itemAvailabilityDays.length > 1) {
                                      setItemAvailabilityDays(
                                        itemAvailabilityDays.filter(
                                          (d) => d !== day.id && d !== day.key && String(d).toLowerCase() !== day.key
                                        )
                                      );
                                    } else {
                                      showError('Item must be available on at least one day.');
                                    }
                                  } else {
                                    setItemAvailabilityDays([...itemAvailabilityDays, day.id]);
                                  }
                                }}
                                className={`flex-1 min-w-[40px] py-1.5 px-1.5 text-center text-xs font-bold rounded-lg transition-all border whitespace-nowrap flex items-center justify-center leading-none select-none cursor-pointer ${
                                  isSelected
                                    ? 'bg-amber-400 text-black border-amber-500 shadow-2xs font-black ring-1 ring-amber-400'
                                    : 'bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 border-gray-200 dark:border-zinc-700 hover:bg-gray-50'
                                }`}
                                title={`${day.full} (${isSelected ? 'Active' : 'Inactive'})`}
                              >
                                <span>{day.short}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      {/* Daily Hours */}
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-gray-600 dark:text-zinc-400 mb-0.5">
                            Start Time (24h)
                          </label>
                          <input
                            type="time"
                            value={itemAvailabilityStart}
                            onChange={(e) => setItemAvailabilityStart(e.target.value)}
                            required={itemHasAvailability}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-mono text-xs font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-bold uppercase text-gray-600 dark:text-zinc-400 mb-0.5">
                            End Time (24h)
                          </label>
                          <input
                            type="time"
                            value={itemAvailabilityEnd}
                            onChange={(e) => setItemAvailabilityEnd(e.target.value)}
                            required={itemHasAvailability}
                            className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-mono text-xs font-bold"
                          />
                        </div>
                      </div>

                      {/* Optional Date Range (dateFrom, dateTo) */}
                      <div>
                        <div className="flex items-center justify-between mb-0.5">
                          <label className="block text-[10px] font-bold uppercase text-gray-600 dark:text-zinc-400">
                            Date Window (Optional)
                          </label>
                          {(itemAvailabilityDateFrom || itemAvailabilityDateTo) && (
                            <button
                              type="button"
                              onClick={() => {
                                setItemAvailabilityDateFrom('');
                                setItemAvailabilityDateTo('');
                              }}
                              className="text-[10px] font-bold text-red-500 hover:underline"
                            >
                              Clear Dates
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <input
                              type="date"
                              value={itemAvailabilityDateFrom}
                              onChange={(e) => setItemAvailabilityDateFrom(e.target.value)}
                              placeholder="From YYYY-MM-DD"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white text-xs font-medium"
                            />
                          </div>
                          <div>
                            <input
                              type="date"
                              value={itemAvailabilityDateTo}
                              onChange={(e) => setItemAvailabilityDateTo(e.target.value)}
                              placeholder="To YYYY-MM-DD"
                              className="w-full px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white text-xs font-medium"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-gray-400 italic">
                      Item is available whenever the shop is open, or during its assigned menu schedule hours.
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <input
                  type="checkbox"
                  id="availCheck"
                  checked={itemAvailable}
                  onChange={(e) => setItemAvailable(e.target.checked)}
                  className="w-4 h-4 rounded-sm text-amber-500"
                />
                <label htmlFor="availCheck" className="font-semibold text-gray-700 dark:text-zinc-300">
                  Item is available for ordering (In Stock)
                </label>
              </div>

              {/* Read-only Variations & Combinations Table (Convenience items with variationsEnabled) */}
              {editingItem?.variationsEnabled && (() => {
                const vs = getVariationSummary(editingItem);
                const itemDropActive = Boolean(getActivePriceDrop(editingItem));

                return (
                  <div className="pt-3 border-t border-gray-200 dark:border-zinc-800 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <label className="block text-xs font-bold uppercase tracking-wider text-gray-900 dark:text-white">
                          Variations &amp; Combinations (Read-Only)
                        </label>
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-md bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border border-sky-200 dark:border-sky-800 tabular-nums">
                          <Layers className="w-3 h-3" />
                          <span>
                            {vs.variationsCount} {vs.variationsCount === 1 ? 'variation' : 'variations'}
                          </span>
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] font-semibold text-gray-500 dark:text-zinc-400 tabular-nums">
                        <span>{vs.variants.length} combinations</span>
                        <span>·</span>
                        <span className={vs.inStock ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-red-600 dark:text-red-400 font-bold'}>
                          {vs.stockCount} total stock
                        </span>
                      </div>
                    </div>

                    {vs.variations.length > 0 && (
                      <div className="flex flex-wrap gap-2 text-[11px] text-gray-600 dark:text-zinc-300">
                        {vs.variations.map((vGroup) => (
                          <div
                            key={vGroup.id}
                            className="px-2.5 py-1.5 rounded-lg bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800"
                          >
                            <span className="font-bold text-gray-900 dark:text-white">{vGroup.name}:</span>{' '}
                            <span>{(vGroup.options || []).map((o) => o.name).join(', ')}</span>
                          </div>
                        ))}
                      </div>
                    )}

                    {vs.variants.length === 0 ? (
                      <div className="p-3 text-center text-[11px] text-gray-400 bg-gray-50 dark:bg-zinc-800/40 rounded-xl border border-dashed border-gray-200 dark:border-zinc-700">
                        Variations are enabled, but no variant combinations have been defined yet.
                      </div>
                    ) : (
                      <div className="border border-gray-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                        <div className="max-h-64 overflow-y-auto">
                          <table className="w-full text-left text-xs">
                            <thead className="bg-gray-50 dark:bg-zinc-850 border-b border-gray-200 dark:border-zinc-800 text-[10px] font-bold uppercase text-gray-500 dark:text-zinc-400 sticky top-0">
                              <tr>
                                <th className="px-3.5 py-2">Combination</th>
                                <th className="px-3.5 py-2 text-right">Price</th>
                                <th className="px-3.5 py-2 text-right">Stock</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-100 dark:divide-zinc-800 tabular-nums">
                              {vs.variants.map((variant) => {
                                const firstOptId = Array.isArray(variant.optionIds) ? variant.optionIds[0] : undefined;
                                const optImg = firstOptId ? vs.optionImageMap.get(firstOptId) : undefined;
                                const vPrice = Number(variant.price) || 0;
                                const vSale = typeof variant.salePrice === 'number' ? variant.salePrice : null;
                                const vSaleActive = itemDropActive && vSale !== null && vSale > 0 && vSale < vPrice;
                                const vStock = Math.max(0, Number(variant.stock) || 0);

                                return (
                                  <tr key={variant.key} className="bg-white dark:bg-zinc-900">
                                    <td className="px-3.5 py-2">
                                      <div className="flex items-center gap-2">
                                        {optImg && (
                                          <img
                                            src={optImg}
                                            alt={variant.label}
                                            referrerPolicy="no-referrer"
                                            className="w-6 h-6 rounded object-cover border border-gray-200 dark:border-zinc-700 shrink-0"
                                          />
                                        )}
                                        <span className="font-semibold text-gray-900 dark:text-white">
                                          {variant.label}
                                        </span>
                                      </div>
                                    </td>
                                    <td className="px-3.5 py-2 text-right whitespace-nowrap font-bold">
                                      {vSaleActive ? (
                                        <span>
                                          <span className="text-rose-600 dark:text-rose-400">₱{vSale!.toFixed(2)}</span>
                                          <span className="text-[10px] text-gray-400 line-through ml-1.5">₱{vPrice.toFixed(2)}</span>
                                        </span>
                                      ) : (
                                        <span className="text-gray-900 dark:text-white">₱{vPrice.toFixed(2)}</span>
                                      )}
                                    </td>
                                    <td className="px-3.5 py-2 text-right whitespace-nowrap">
                                      <span
                                        className={`font-bold ${
                                          vStock > 0
                                            ? 'text-emerald-700 dark:text-emerald-400'
                                            : 'text-red-600 dark:text-red-400'
                                        }`}
                                      >
                                        {vStock > 0 ? vStock : '0 (Out)'}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Customization & Option Sets Editor */}
              {(selectedMerchant.type !== 'convenience' || itemSets.length > 0) && (
              <div className="pt-3 border-t border-gray-200 dark:border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="block text-xs font-bold uppercase tracking-wider text-gray-900 dark:text-white">
                      {selectedMerchant.type === 'convenience'
                        ? `Legacy Option Sets (${itemSets.length})`
                        : `Customization & Option Sets (${itemSets.length})`}
                    </label>
                    <p className="text-[11px] text-gray-400">
                      {selectedMerchant.type === 'convenience'
                        ? 'Existing option sets remain preserved. New sets cannot be added to convenience products.'
                        : 'Configure choices (e.g. Drink, Side, Flavor). Bulk price adjustments apply to base price only.'}
                    </p>
                  </div>
                  {selectedMerchant.type !== 'convenience' && (
                    <button
                      type="button"
                      onClick={() => {
                        const newSet: MenuSet = {
                          id: `set_${Date.now().toString(36)}`,
                          name: '',
                          customName: '',
                          subcategoryId: null,
                          subcategoryName: null,
                          required: false,
                          minSelect: 0,
                          maxSelect: 1,
                          sortOrder: itemSets.length,
                          choices: [
                            { id: `c_${Date.now().toString(36)}_1`, name: '', price: 0, available: true }
                          ]
                        };
                        setItemSets((prev) => [...prev, newSet]);
                      }}
                      className="px-2.5 py-1 rounded-xl text-xs font-bold bg-amber-400 hover:bg-amber-500 text-black flex items-center gap-1 shadow-2xs transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Set</span>
                    </button>
                  )}
                </div>

                {itemSets.length === 0 ? (
                  <div className="p-3 text-center text-[11px] text-gray-400 bg-gray-50 dark:bg-zinc-800/40 rounded-xl border border-dashed border-gray-200 dark:border-zinc-700">
                    No sets added. This item has no selectable options (customer orders base item).
                  </div>
                ) : (
                  <div className="space-y-3">
                    {itemSets.map((s, sIdx) => (
                      <div
                        key={s.id || sIdx}
                        className="p-3.5 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-gray-50/80 dark:bg-zinc-850/60 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex-1 space-y-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded bg-gray-200 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300">
                                Set #{sIdx + 1}
                              </span>
                              <input
                                type="text"
                                value={s.name || (typeof s.customName === 'string' ? s.customName : '') || s.subcategoryName || ''}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setItemSets((prev) =>
                                    prev.map((item, idx) =>
                                      idx === sIdx
                                        ? {
                                            ...item,
                                            name: val,
                                            customName: val,
                                            subcategoryId: null,
                                            subcategoryName: null
                                          }
                                        : item
                                    )
                                  );
                                }}
                                placeholder="Set name (e.g. Size, Flavor, Add-ons)..."
                                className="flex-1 px-2.5 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-gray-900 dark:text-white placeholder:text-gray-400 dark:placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                                required
                              />
                            </div>

                            <div className="flex flex-wrap items-center gap-4 text-[11px] text-gray-600 dark:text-zinc-400">
                              <label className="flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(s.required)}
                                  onChange={(e) => {
                                    const val = e.target.checked;
                                    setItemSets((prev) =>
                                      prev.map((item, idx) =>
                                        idx === sIdx
                                          ? {
                                              ...item,
                                              required: val,
                                              minSelect: val ? Math.max(1, item.minSelect || 1) : (item.minSelect ?? 0)
                                            }
                                          : item
                                      )
                                    );
                                  }}
                                  className="w-3.5 h-3.5 rounded text-amber-500"
                                />
                                <span>Required</span>
                              </label>

                              <div className="flex items-center gap-1.5">
                                <span>Minimum:</span>
                                <input
                                  type="number"
                                  min="0"
                                  value={s.minSelect ?? (s.required ? 1 : 0)}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value) || 0);
                                    setItemSets((prev) =>
                                      prev.map((item, idx) =>
                                        idx === sIdx ? { ...item, minSelect: val } : item
                                      )
                                    );
                                  }}
                                  className="w-14 px-2 py-0.5 rounded border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-center"
                                />
                              </div>

                              <div className="flex items-center gap-1.5">
                                <span>Maximum:</span>
                                <input
                                  type="number"
                                  min="1"
                                  value={s.maxSelect || 1}
                                  onChange={(e) => {
                                    const val = Math.max(1, Number(e.target.value) || 1);
                                    setItemSets((prev) =>
                                      prev.map((item, idx) =>
                                        idx === sIdx ? { ...item, maxSelect: val } : item
                                      )
                                    );
                                  }}
                                  className="w-14 px-2 py-0.5 rounded border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-bold text-center"
                                />
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              setItemSets((prev) => prev.filter((_, idx) => idx !== sIdx));
                            }}
                            className="p-1 text-gray-400 hover:text-red-500 rounded-md"
                            title="Delete Set"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Choices list for this set */}
                        <div className="space-y-1.5 pt-2 border-t border-gray-200/60 dark:border-zinc-800">
                          <div className="text-[10px] font-bold uppercase text-gray-400">
                            Choices / Options ({s.choices.length})
                          </div>
                          {s.choices.map((c, cIdx) => (
                            <div
                              key={c.id || cIdx}
                              className="flex items-center gap-2 p-1.5 rounded-lg bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-750"
                            >
                              <input
                                type="text"
                                value={c.name}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setItemSets((prev) =>
                                    prev.map((item, idx) => {
                                      if (idx !== sIdx) return item;
                                      const newChoices = [...item.choices];
                                      newChoices[cIdx] = { ...newChoices[cIdx], name: val };
                                      return { ...item, choices: newChoices };
                                    })
                                  );
                                }}
                                placeholder="Choice name (e.g. Regular, Spicy)"
                                className="flex-1 px-2 py-1 rounded border border-gray-200 dark:border-zinc-700 bg-transparent text-xs text-gray-900 dark:text-white"
                                required
                              />

                              <div className="flex items-center gap-1">
                                <span className="text-[11px] text-gray-400">₱</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.5"
                                  value={c.price}
                                  onChange={(e) => {
                                    const val = Math.max(0, Number(e.target.value) || 0);
                                    setItemSets((prev) =>
                                      prev.map((item, idx) => {
                                        if (idx !== sIdx) return item;
                                        const newChoices = [...item.choices];
                                        newChoices[cIdx] = { ...newChoices[cIdx], price: val };
                                        return { ...item, choices: newChoices };
                                      })
                                    );
                                  }}
                                  placeholder="0"
                                  className="w-16 px-2 py-1 rounded border border-gray-200 dark:border-zinc-700 bg-transparent text-xs font-bold text-gray-900 dark:text-white"
                                />
                                {Number(c.price) === 0 ? (
                                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                                    Free
                                  </span>
                                ) : null}
                              </div>

                              <label
                                className="flex items-center gap-1 text-[11px] text-gray-500 cursor-pointer ml-1"
                                title="Available in stock"
                              >
                                <input
                                  type="checkbox"
                                  checked={c.available !== false}
                                  onChange={(e) => {
                                    const val = e.target.checked;
                                    setItemSets((prev) =>
                                      prev.map((item, idx) => {
                                        if (idx !== sIdx) return item;
                                        const newChoices = [...item.choices];
                                        newChoices[cIdx] = { ...newChoices[cIdx], available: val };
                                        return { ...item, choices: newChoices };
                                      })
                                    );
                                  }}
                                  className="w-3.5 h-3.5 rounded text-amber-500"
                                />
                                <span className="hidden sm:inline">In stock</span>
                              </label>

                              <button
                                type="button"
                                disabled={s.choices.length <= 1}
                                onClick={() => {
                                  setItemSets((prev) =>
                                    prev.map((item, idx) => {
                                      if (idx !== sIdx) return item;
                                      return {
                                        ...item,
                                        choices: item.choices.filter((_, ci) => ci !== cIdx)
                                      };
                                    })
                                  );
                                }}
                                className="p-1 text-gray-400 hover:text-red-500 disabled:opacity-30"
                                title="Remove Choice"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}

                          <button
                            type="button"
                            onClick={() => {
                              setItemSets((prev) =>
                                prev.map((item, idx) => {
                                  if (idx !== sIdx) return item;
                                  return {
                                    ...item,
                                    choices: [
                                      ...item.choices,
                                      {
                                        id: `c_${idx}_${item.choices.length + 1}_${Date.now().toString(36)}`,
                                        name: '',
                                        price: 0,
                                        available: true
                                      }
                                    ]
                                  };
                                })
                              );
                            }}
                            className="text-[11px] font-bold text-amber-600 hover:text-amber-700 dark:text-amber-400 flex items-center gap-1 pt-1"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Choice to Set</span>
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setItemModalOpen(false)}
                  className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingItem}
                  className="delivio-btn-yellow px-5 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
                >
                  {savingItem && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Menu Item
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Category Classes Modal */}
      {manageSubcategoriesOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-amber-100 dark:bg-amber-950/60 flex items-center justify-center text-amber-600">
                  <FolderTree className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-gray-900 dark:text-white">
                    Manage Category Classes
                  </h3>
                  <p className="text-[11px] text-gray-500">
                    {selectedMerchant.name} subcategories & option set classes
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setManageSubcategoriesOpen(false);
                  setEditingSubcategoryId(null);
                  setEditingSubcategoryName('');
                  setNewSubcategoryName('');
                }}
                className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Add New Category Class */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400">
                Add Category Class
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newSubcategoryName}
                  onChange={(e) => setNewSubcategoryName(e.target.value)}
                  placeholder="e.g. Sides, Flavors, Beverages, Add-ons..."
                  className="flex-1 px-3 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSubcategoryFromManage();
                    }
                  }}
                />
                <button
                  type="button"
                  onClick={handleAddSubcategoryFromManage}
                  disabled={addingSubcategory || !newSubcategoryName.trim()}
                  className="delivio-btn-yellow px-4 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5 disabled:opacity-50"
                >
                  {addingSubcategory ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>Add Class</span>
                </button>
              </div>
            </div>

            {/* List of Subcategories */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs font-bold text-gray-700 dark:text-zinc-300">
                <span>Existing Category Classes ({subcategories.length})</span>
                <span className="text-[11px] font-normal text-gray-400">Delete moves products to "Other"</span>
              </div>

              <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                {subcategories.length === 0 ? (
                  <div className="p-4 text-center text-xs text-gray-400 border border-dashed border-gray-200 dark:border-zinc-800 rounded-2xl">
                    No Category Classes yet. Add one above to organize items.
                  </div>
                ) : (
                  subcategories.map((sub, sIdx) => {
                    const count = menuItems.filter(
                      (i) => i.subcategoryId === sub.id || (i.subcategoryName && i.subcategoryName.toLowerCase() === sub.name.toLowerCase())
                    ).length;
                    const isEditing = editingSubcategoryId === sub.id;

                    return (
                      <div
                        key={sub.id}
                        className="p-3 rounded-2xl border border-gray-200 dark:border-zinc-800 bg-gray-50/70 dark:bg-zinc-850/60 flex items-center justify-between gap-3"
                      >
                        {isEditing ? (
                          <div className="flex-1 flex items-center gap-2">
                            <input
                              type="text"
                              value={editingSubcategoryName}
                              onChange={(e) => setEditingSubcategoryName(e.target.value)}
                              className="flex-1 px-2.5 py-1 text-xs rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleRenameSubcategory(sub.id);
                                }
                              }}
                              autoFocus
                            />
                            <button
                              type="button"
                              onClick={() => handleRenameSubcategory(sub.id)}
                              disabled={savingSubcategoryEdit || !editingSubcategoryName.trim()}
                              className="px-2.5 py-1 bg-amber-400 hover:bg-amber-500 text-black text-xs font-bold rounded-lg disabled:opacity-50"
                            >
                              {savingSubcategoryEdit ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSubcategoryId(null);
                                setEditingSubcategoryName('');
                              }}
                              className="px-2 py-1 text-xs text-gray-500 hover:text-gray-700 rounded-lg"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className="w-6 h-6 rounded-lg bg-gray-200 dark:bg-zinc-700 text-[11px] font-bold text-gray-700 dark:text-zinc-300 flex items-center justify-center shrink-0">
                                {sIdx + 1}
                              </span>
                              <div className="min-w-0">
                                <div className="font-bold text-xs text-gray-900 dark:text-white truncate">
                                  {sub.name}
                                </div>
                                <div className="text-[11px] text-gray-400">
                                  {count} product{count === 1 ? '' : 's'} assigned
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingSubcategoryId(sub.id);
                                  setEditingSubcategoryName(sub.name);
                                }}
                                className="px-2 py-1 text-xs font-semibold text-gray-600 hover:text-gray-900 dark:text-zinc-400 dark:hover:text-white rounded-lg hover:bg-gray-100 dark:hover:bg-zinc-800"
                              >
                                Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteSubcategory(sub)}
                                disabled={deletingSubcategoryId === sub.id}
                                className="p-1.5 text-gray-400 hover:text-red-500 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/40 disabled:opacity-40"
                                title={`Delete Class (moves ${count} items to "Other")`}
                              >
                                {deletingSubcategoryId === sub.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="pt-3 border-t border-gray-100 dark:border-zinc-800 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setManageSubcategoriesOpen(false);
                  setEditingSubcategoryId(null);
                  setEditingSubcategoryName('');
                  setNewSubcategoryName('');
                }}
                className="px-4 py-2 text-xs font-bold text-gray-700 dark:text-zinc-300 hover:bg-gray-100 dark:hover:bg-zinc-800 rounded-xl"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Business Type Change Warning Modal */}
      {typeWarningModalOpen && pendingNewType && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-amber-300 dark:border-amber-800 rounded-2xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-600" />
              </div>
              <div>
                <h3 className="font-bold text-base text-gray-900 dark:text-white">
                  Change Merchant Business Type?
                </h3>
                <p className="text-xs text-gray-500">
                  Switching from {selectedMerchant.type.toUpperCase()} to {pendingNewType.toUpperCase()}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200 leading-relaxed border border-amber-200 dark:border-amber-900">
              Changing the business type will shift this merchant to the{' '}
              <strong>{pendingNewType === 'food' ? 'Food Categories' : 'Convenience Categories'}</strong>{' '}
              catalog. Any existing menu items outside this list will need to be reassigned in the next step to appear properly in mobile customer apps.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setTypeWarningModalOpen(false);
                  setPendingNewType(null);
                }}
                className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmChangeBusinessType}
                className="delivio-btn-yellow px-5 py-2 text-xs font-bold rounded-xl"
              >
                Proceed & Review Categories
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review Categories Modal */}
      {reviewCategoriesModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-xl max-h-[90vh] flex flex-col bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden">
            <div className="p-5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-base text-gray-900 dark:text-white">
                  Review Menu Categories
                </h3>
                <p className="text-xs text-gray-500">
                  Reassign items to fit the {selectedMerchant.type === 'food' ? 'Food & Restaurant' : 'Convenience Store'} category list.
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                {itemsToReview.length} item{itemsToReview.length > 1 ? 's' : ''} to reassign
              </span>
            </div>

            {/* Bulk tool bar */}
            {(() => {
              const reviewActiveCategories = getActiveMainCategoriesForType(
                mainCategories,
                selectedMerchant.type
              );
              return (
                <>
                  <div className="p-4 bg-gray-50 dark:bg-zinc-850 border-b border-gray-100 dark:border-zinc-800 flex items-center gap-2 text-xs">
                    <span className="font-bold text-gray-600 dark:text-zinc-400">Bulk Assign All:</span>
                    <select
                      value={reviewBulkCategory}
                      onChange={(e) => setReviewBulkCategory(e.target.value)}
                      className="px-3 py-1.5 rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                    >
                      {reviewActiveCategories.map((c) => (
                        <option key={c.id} value={c.id}>{c.name}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        if (!reviewBulkCategory) return;
                        const updated: Record<string, string> = {};
                        itemsToReview.forEach((it) => {
                          updated[it.id] = reviewBulkCategory;
                        });
                        setReviewAssignments(updated);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-gray-200 dark:bg-zinc-700 font-bold hover:bg-gray-300 text-gray-800 dark:text-zinc-200"
                    >
                      Apply to All Items
                    </button>
                  </div>

                  {/* Item list */}
                  <div className="flex-1 overflow-y-auto p-5 space-y-3">
                    {itemsToReview.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 rounded-xl border border-gray-200 dark:border-zinc-800 bg-gray-50/50 dark:bg-zinc-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-bold text-gray-900 dark:text-white">{item.name}</div>
                          <div className="text-[11px] text-gray-400">
                            Current / Previous: <span className="text-red-500 font-medium">{item.category || item.categoryId || 'None'}</span>
                          </div>
                        </div>

                        <div className="w-full sm:w-64">
                          <label className="block text-[10px] uppercase font-bold text-gray-400 mb-0.5">
                            New Category
                          </label>
                          <select
                            value={reviewAssignments[item.id] || ''}
                            onChange={(e) =>
                              setReviewAssignments((prev) => ({ ...prev, [item.id]: e.target.value }))
                            }
                            className="w-full px-3 py-1.5 text-xs rounded-lg border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                          >
                            {reviewActiveCategories.map((c) => (
                              <option key={c.id} value={c.id}>{c.name}</option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}

            {/* Footer */}
            <div className="p-4 border-t border-gray-100 dark:border-zinc-800 flex justify-end gap-2 bg-gray-50 dark:bg-zinc-850">
              <button
                type="button"
                onClick={() => setReviewCategoriesModalOpen(false)}
                className="px-4 py-2 text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveCategoryReview}
                disabled={savingCategoryReview}
                className="delivio-btn-yellow px-5 py-2 text-xs font-bold rounded-xl flex items-center gap-1.5"
              >
                {savingCategoryReview && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save & Update Categories
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Price Change Modal */}
      {bulkPriceModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-sm bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl p-6 shadow-2xl">
            <h3 className="font-bold text-base text-gray-900 dark:text-white mb-3">
              Bulk Adjust Menu Prices
            </h3>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold uppercase text-gray-500 mb-1">
                  Adjustment Type
                </label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setBulkMode('percent')}
                    className={`flex-1 py-2 rounded-xl font-bold border ${
                      bulkMode === 'percent'
                        ? 'delivio-btn-yellow border-amber-500'
                        : 'bg-gray-50 dark:bg-zinc-800'
                    }`}
                  >
                    Percentage (%)
                  </button>
                  <button
                    onClick={() => setBulkMode('fixed')}
                    className={`flex-1 py-2 rounded-xl font-bold border ${
                      bulkMode === 'fixed'
                        ? 'delivio-btn-yellow border-amber-500'
                        : 'bg-gray-50 dark:bg-zinc-800'
                    }`}
                  >
                    Fixed Amount (₱)
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-semibold uppercase text-gray-500 mb-1">
                  Direction
                </label>
                <div className="flex gap-2">
                  <button
                    onClick={() => setBulkDirection('increase')}
                    className={`flex-1 py-2 rounded-xl font-bold border ${
                      bulkDirection === 'increase'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-gray-50 dark:bg-zinc-800'
                    }`}
                  >
                    Increase (+)
                  </button>
                  <button
                    onClick={() => setBulkDirection('decrease')}
                    className={`flex-1 py-2 rounded-xl font-bold border ${
                      bulkDirection === 'decrease'
                        ? 'bg-red-600 text-white'
                        : 'bg-gray-50 dark:bg-zinc-800'
                    }`}
                  >
                    Decrease (-)
                  </button>
                </div>
              </div>

              <div>
                <label className="block font-semibold uppercase text-gray-500 mb-1">
                  Amount / Value
                </label>
                <input
                  type="number"
                  min="1"
                  value={bulkValue}
                  onChange={(e) => setBulkValue(Number(e.target.value))}
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 font-bold"
                />
              </div>

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setBulkPriceModalOpen(false)}
                  className="px-4 py-2 font-bold text-gray-600 hover:bg-gray-100 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleApplyBulkPrice}
                  disabled={applyingBulk}
                  className="delivio-btn-yellow px-5 py-2 font-bold rounded-xl flex items-center gap-1.5"
                >
                  {applyingBulk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Apply to All
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Reject Change Request Modal */}
      {rejectChangeModalOpen && targetChangeRequest && (
        <ConfirmationModal
          isOpen={rejectChangeModalOpen}
          onClose={() => setRejectChangeModalOpen(false)}
          onConfirm={handleRejectChange}
          title="Reject Merchant Change Request"
          message={`Are you sure you want to reject the request to change ${targetChangeRequest.kind}?`}
          confirmLabel="Reject Request"
          reasonRequired={true}
          reasonPlaceholder="Specify reason for rejection..."
          isDestructive={true}
        />
      )}

      {/* Add Cash to Wallet Modal */}
      {cashInModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-400 text-black">
                  <Plus className="w-4 h-4" />
                </div>
                <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                  Add Cash to Wallet
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCashInModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddCash} className="space-y-4 pt-4">
              <p className="text-xs text-gray-500">
                Top-up merchant wallet for <strong>{selectedMerchant.name}</strong>
                {selectedMerchant.linkedCustomerUid && (
                  <span className="text-emerald-600 font-semibold block mt-0.5">
                    (Crediting shared customer account: {selectedMerchant.linkedCustomerEmail})
                  </span>
                )}.
              </p>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Cash Amount (₱)
                </label>
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  required
                  value={cashInAmount || ''}
                  onChange={(e) => setCashInAmount(Number(e.target.value))}
                  placeholder="e.g. 500"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-bold text-gray-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Internal Note / Reference
                </label>
                <input
                  type="text"
                  value={cashInNote}
                  onChange={(e) => setCashInNote(e.target.value)}
                  placeholder="e.g. Over-the-counter deposit / promo credit"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-gray-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCashInModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={addingCash || cashInAmount <= 0}
                  className="delivio-btn-yellow px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
                >
                  {addingCash && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Confirm Add Cash</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Adjust / Deduct Wallet Modal */}
      {adjustModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-400 text-black">
                  <Edit className="w-4 h-4" />
                </div>
                <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                  Adjust Wallet Balance
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setAdjustModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAdjustBalance} className="space-y-4 pt-4">
              <div className="flex rounded-xl border border-gray-200 dark:border-zinc-700 p-1 bg-gray-50 dark:bg-zinc-800">
                <button
                  type="button"
                  onClick={() => setAdjustType('deduct')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    adjustType === 'deduct'
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'text-gray-600 dark:text-zinc-400'
                  }`}
                >
                  Deduct / Debit (-)
                </button>
                <button
                  type="button"
                  onClick={() => setAdjustType('add')}
                  className={`flex-1 py-1.5 rounded-lg text-xs font-bold transition-all ${
                    adjustType === 'add'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-gray-600 dark:text-zinc-400'
                  }`}
                >
                  Add / Credit (+)
                </button>
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Adjustment Amount (₱)
                </label>
                <input
                  type="number"
                  min="1"
                  step="0.5"
                  required
                  value={adjustAmount || ''}
                  onChange={(e) => setAdjustAmount(Number(e.target.value))}
                  placeholder="e.g. 100"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-sm font-bold text-gray-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                  Adjustment Reason <span className="text-red-500">*</span>
                </label>
                <textarea
                  rows={2}
                  required
                  value={adjustReason}
                  onChange={(e) => setAdjustReason(e.target.value)}
                  placeholder="Reason for manual balance adjustment..."
                  className="w-full px-3.5 py-2 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjustModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingAdjust || adjustAmount <= 0 || !adjustReason.trim()}
                  className="delivio-btn-yellow px-5 py-2.5 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
                >
                  {submittingAdjust && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Execute Adjustment</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Link to Registered Customer Modal */}
      {linkModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-400 text-black">
                  <LinkIcon className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                    Link Merchant to Customer Account
                  </h3>
                  <p className="text-xs text-gray-500">
                    Search registered customer by email or name to unify wallet balances.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Type-ahead search input */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-3 text-gray-400" />
              <input
                type="text"
                value={customerSearchQuery}
                onChange={(e) => setCustomerSearchQuery(e.target.value)}
                placeholder="Type customer registered email or name..."
                className="w-full pl-9 pr-4 py-2.5 text-xs rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
              />
            </div>

            {/* Candidates List */}
            <div className="border border-gray-200 dark:border-zinc-800 rounded-2xl max-h-60 overflow-y-auto divide-y divide-gray-100 dark:divide-zinc-800 text-xs">
              {loadingCustomers ? (
                <div className="p-8 text-center text-gray-400">
                  <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-amber-500" />
                  Loading customers...
                </div>
              ) : (() => {
                const q = customerSearchQuery.trim().toLowerCase();
                const filtered = allCustomers.filter(
                  (c) =>
                    !q ||
                    (c.email || '').toLowerCase().includes(q) ||
                    (c.name || '').toLowerCase().includes(q)
                );

                if (filtered.length === 0) {
                  return (
                    <div className="p-6 text-center text-gray-400">
                      No matching registered customer account found.
                    </div>
                  );
                }

                return filtered.slice(0, 10).map((cust) => (
                  <div
                    key={cust.uid}
                    onClick={() => {
                      setSelectedCandidateCustomer(cust);
                      setConfirmLinkModalOpen(true);
                    }}
                    className="p-3 hover:bg-amber-50/70 dark:hover:bg-zinc-800/60 cursor-pointer flex items-center justify-between transition-colors"
                  >
                    <div>
                      <div className="font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                        <span>{cust.name}</span>
                        <span className="text-[10px] text-gray-400">({cust.email})</span>
                      </div>
                      <div className="text-[11px] text-gray-500">
                        UID: <span className="font-mono">{cust.uid.substring(0, 10)}...</span>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="font-bold text-emerald-600 block">
                        ₱{(cust.walletBalance || 0).toFixed(2)}
                      </span>
                      <span className="text-[10px] text-gray-400">Wallet balance</span>
                    </div>
                  </div>
                ));
              })()}
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => setLinkModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal to Execute Link & Merge */}
      {confirmLinkModalOpen && selectedCandidateCustomer && selectedMerchant && (
        <ConfirmationModal
          isOpen={confirmLinkModalOpen}
          onClose={() => setConfirmLinkModalOpen(false)}
          onConfirm={handleConfirmLink}
          title="Confirm Linking & Wallet Balance Merge"
          message={`Link merchant "${selectedMerchant.name}" to customer account "${selectedCandidateCustomer.email}"? In one atomic transaction, the merchant wallet balance (₱${(selectedMerchant.walletBalance || 0).toFixed(2)}) will be merged into the customer wallet (current balance: ₱${(selectedCandidateCustomer.walletBalance || 0).toFixed(2)}), resetting merchant wallet to ₱0.00. Both will share this wallet.`}
          confirmLabel={linking ? 'Linking...' : 'Confirm & Merge Wallet'}
          reasonRequired={false}
          isDestructive={false}
        />
      )}

      {/* Confirmation Modal to Unlink Customer (Requires Reason) */}
      {unlinkModalOpen && selectedMerchant && (
        <ConfirmationModal
          isOpen={unlinkModalOpen}
          onClose={() => setUnlinkModalOpen(false)}
          onConfirm={(reason) => {
            setUnlinkReason(reason || '');
            handleUnlinkCustomer();
          }}
          title="Unlink Customer Shared Wallet?"
          message={`Are you sure you want to unlink customer account "${selectedMerchant.linkedCustomerEmail}" from this merchant? Future wallet top-ups will no longer be shared with this customer. The customer will keep their existing wallet balance.`}
          confirmLabel={unlinking ? 'Unlinking...' : 'Unlink Shared Wallet'}
          reasonRequired={true}
          reasonPlaceholder="Provide the administrative reason for unlinking..."
          isDestructive={true}
        />
      )}

      {/* Menu Create / Edit Modal (merchants/{id}/menus) */}
      {menuModalOpen && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-lg bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="p-5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-400 text-black">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                    {editingMenu ? `Edit Menu: ${editingMenu.name}` : 'Create New Menu'}
                  </h3>
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                    Targeted schedule in <code className="font-mono text-amber-600">merchants/{selectedMerchant.id}/menus</code>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMenuModalOpen(false)}
                className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMenu} className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
              {/* Menu Name */}
              <div>
                <label className="block text-xs font-semibold uppercase text-gray-700 dark:text-zinc-300 mb-1">
                  Menu Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={menuFormName}
                  onChange={(e) => setMenuFormName(e.target.value)}
                  placeholder="e.g. Breakfast Specials, Lunch Menu, Late Night"
                  className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-medium focus:ring-2 focus:ring-amber-400"
                />
              </div>

              {/* Status & Sort Order */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 flex items-center justify-between">
                  <div>
                    <span className="font-bold text-gray-900 dark:text-white block">Menu Status</span>
                    <span className="text-[10px] text-gray-400">Toggle active menu</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMenuFormActive(!menuFormActive)}
                    className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                      menuFormActive
                        ? 'bg-emerald-600 text-white'
                        : 'bg-gray-300 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300'
                    }`}
                  >
                    {menuFormActive ? 'Active' : 'Inactive'}
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-semibold uppercase text-gray-700 dark:text-zinc-300 mb-1">
                    Display Sort Order
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={menuFormSortOrder}
                    onChange={(e) => setMenuFormSortOrder(Number(e.target.value))}
                    className="w-full px-3.5 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-bold"
                  />
                </div>
              </div>

              {/* Schedule Configuration */}
              <div className="p-4 rounded-2xl bg-gray-50 dark:bg-zinc-850 border border-gray-200 dark:border-zinc-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <label className="font-bold text-gray-900 dark:text-white block">
                      Operating Schedule
                    </label>
                    <span className="text-[10px] text-gray-400">
                      Restrict to specific days & time windows
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMenuFormHasSchedule(!menuFormHasSchedule)}
                    className={`px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                      menuFormHasSchedule
                        ? 'bg-amber-400 text-black'
                        : 'bg-gray-300 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300'
                    }`}
                  >
                    {menuFormHasSchedule ? 'Scheduled Hours' : 'All-Day Menu'}
                  </button>
                </div>

                {menuFormHasSchedule ? (
                  <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-zinc-800">
                    {/* Days Picker */}
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[11px] font-bold uppercase text-gray-600 dark:text-zinc-400">
                          Active Days
                        </span>
                        <div className="flex items-center gap-1.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => setMenuFormDays([0, 1, 2, 3, 4, 5, 6])}
                            className="font-bold text-amber-600 hover:underline"
                          >
                            All
                          </button>
                          <span className="text-gray-300">|</span>
                          <button
                            type="button"
                            onClick={() => setMenuFormDays([1, 2, 3, 4, 5])}
                            className="font-bold text-amber-600 hover:underline"
                          >
                            Weekdays
                          </button>
                          <span className="text-gray-300">|</span>
                          <button
                            type="button"
                            onClick={() => setMenuFormDays([6, 0])}
                            className="font-bold text-amber-600 hover:underline"
                          >
                            Weekends
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-1.5 w-full">
                        {DAYS_OF_WEEK.map((day) => {
                          const isSelected = menuFormDays.some(
                            (d) => d === day.id || d === day.key || String(d).toLowerCase() === day.key
                          );
                          return (
                            <button
                              type="button"
                              key={day.id}
                              onClick={() => {
                                if (isSelected) {
                                  if (menuFormDays.length > 1) {
                                    setMenuFormDays(
                                      menuFormDays.filter(
                                        (d) => d !== day.id && d !== day.key && String(d).toLowerCase() !== day.key
                                      )
                                    );
                                  } else {
                                    showError('Menu must be active for at least one day.');
                                  }
                                } else {
                                  setMenuFormDays([...menuFormDays, day.id]);
                                }
                              }}
                              className={`flex-1 min-w-[44px] py-2 px-2 text-center text-xs font-bold rounded-xl transition-all border whitespace-nowrap flex items-center justify-center leading-none select-none cursor-pointer ${
                                isSelected
                                  ? 'bg-amber-400 text-black border-amber-500 shadow-2xs font-black ring-1 ring-amber-400'
                                  : 'bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 border-gray-200 dark:border-zinc-700 hover:bg-gray-50'
                              }`}
                              title={`${day.full} (${isSelected ? 'Active' : 'Inactive'})`}
                            >
                              <span>{day.short}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Time Window */}
                    <div className="grid grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                          Start Time (24h)
                        </label>
                        <input
                          type="time"
                          required
                          value={menuFormStart}
                          onChange={(e) => setMenuFormStart(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-mono font-bold"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold uppercase text-gray-600 dark:text-zinc-400 mb-1">
                          End Time (24h)
                        </label>
                        <input
                          type="time"
                          required
                          value={menuFormEnd}
                          onChange={(e) => setMenuFormEnd(e.target.value)}
                          className="w-full px-3 py-2 rounded-xl border border-gray-300 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white font-mono font-bold"
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <p className="text-[11px] text-gray-400 italic pt-1 border-t border-gray-100 dark:border-zinc-800">
                    This menu has no time limit and runs all day whenever the merchant store is open.
                  </p>
                )}
              </div>

              {/* Overlap Note inside Modal */}
              <div className="p-3 rounded-xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-900/40 text-[11px] text-blue-900 dark:text-blue-300 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <strong>Overlap note:</strong> When schedules overlap or multiple menus are active at the same time, customers see all items from any currently scheduled active menu. If an item belongs to no specific menu or an all-day menu, it is available during regular shop hours.
                </div>
              </div>

              <div className="flex justify-end gap-2.5 pt-3 border-t border-gray-100 dark:border-zinc-800">
                <button
                  type="button"
                  onClick={() => setMenuModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingMenu}
                  className="delivio-btn-yellow px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
                >
                  {savingMenu && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{editingMenu ? 'Save Menu Changes' : 'Create Menu'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Products in Menu Picker Modal */}
      {productsMenuPickerOpen && targetMenuForPicker && selectedMerchant && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-2xl bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            {/* Header */}
            <div className="p-5 border-b border-gray-100 dark:border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-amber-400 text-black">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-base text-gray-900 dark:text-white">
                    Assign Products to "{targetMenuForPicker.name}"
                  </h3>
                  <p className="text-[11px] text-gray-500 dark:text-zinc-400">
                    Select products that belong to this scheduled menu ({pickerSelectedProductIds.length} of {menuItems.length} selected).
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setProductsMenuPickerOpen(false);
                  setTargetMenuForPicker(null);
                }}
                className="p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-zinc-200 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Filter & Search Bar */}
            <div className="p-4 bg-gray-50 dark:bg-zinc-850/60 border-b border-gray-100 dark:border-zinc-800 space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={pickerSearchQuery}
                    onChange={(e) => setPickerSearchQuery(e.target.value)}
                    placeholder="Search products by name..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl border border-gray-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-gray-900 dark:text-white"
                  />
                </div>
                {(() => {
                  const pickerActiveCats = getActiveMainCategoriesForType(
                    mainCategories,
                    selectedMerchant.type
                  );
                  const matchItemPickerCat = (item: MenuItem) =>
                    pickerCategoryFilter === 'all' ||
                    resolveItemMainCategory(item, pickerActiveCats).category.id === pickerCategoryFilter;
                  return (
                    <>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            const filtered = menuItems
                              .filter((i) => {
                                const matchCat = matchItemPickerCat(i);
                                const matchQ =
                                  !pickerSearchQuery.trim() ||
                                  i.name.toLowerCase().includes(pickerSearchQuery.toLowerCase());
                                return matchCat && matchQ;
                              })
                              .map((i) => i.id);
                            setPickerSelectedProductIds(Array.from(new Set([...pickerSelectedProductIds, ...filtered])));
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 rounded-xl hover:bg-amber-200"
                        >
                          Select Filtered
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const filteredIds = new Set(
                              menuItems
                                .filter((i) => {
                                  const matchCat = matchItemPickerCat(i);
                                  const matchQ =
                                    !pickerSearchQuery.trim() ||
                                    i.name.toLowerCase().includes(pickerSearchQuery.toLowerCase());
                                  return matchCat && matchQ;
                                })
                                .map((i) => i.id)
                            );
                            setPickerSelectedProductIds(pickerSelectedProductIds.filter((id) => !filteredIds.has(id)));
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-bold bg-gray-200 dark:bg-zinc-700 text-gray-700 dark:text-zinc-300 rounded-xl hover:bg-gray-300"
                        >
                          Deselect Filtered
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Category Filter Chips */}
              {(() => {
                const pickerActiveCats = getActiveMainCategoriesForType(
                  mainCategories,
                  selectedMerchant.type
                );
                return (
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setPickerCategoryFilter('all')}
                      className={`px-2.5 py-0.5 rounded-lg font-bold text-[11px] transition-colors ${
                        pickerCategoryFilter === 'all'
                          ? 'bg-amber-400 text-black'
                          : 'bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900'
                      }`}
                    >
                      All ({menuItems.length})
                    </button>
                    {pickerActiveCats.map((cat) => {
                      const count = menuItems.filter(
                        (i) => resolveItemMainCategory(i, pickerActiveCats).category.id === cat.id
                      ).length;
                      return (
                        <button
                          type="button"
                          key={cat.id}
                          onClick={() => setPickerCategoryFilter(cat.id)}
                          className={`px-2 py-0.5 rounded-lg font-bold text-[11px] transition-colors whitespace-nowrap ${
                            pickerCategoryFilter === cat.id
                              ? 'bg-amber-400 text-black'
                              : 'bg-white dark:bg-zinc-800 text-gray-600 dark:text-zinc-400 hover:text-gray-900'
                          }`}
                        >
                          {cat.name} ({count})
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Items List */}
            <div className="p-4 space-y-2 overflow-y-auto flex-1 max-h-[50vh]">
              {(() => {
                const pickerActiveCats = getActiveMainCategoriesForType(
                  mainCategories,
                  selectedMerchant.type
                );
                const filtered = menuItems.filter((i) => {
                  const matchCat =
                    pickerCategoryFilter === 'all' ||
                    resolveItemMainCategory(i, pickerActiveCats).category.id === pickerCategoryFilter;
                  const matchQ =
                    !pickerSearchQuery.trim() ||
                    i.name.toLowerCase().includes(pickerSearchQuery.toLowerCase());
                  return matchCat && matchQ;
                });

                if (filtered.length === 0) {
                  return (
                    <div className="p-8 text-center text-xs text-gray-400">
                      No matching products found.
                    </div>
                  );
                }

                return filtered.map((item) => {
                  const isChecked = pickerSelectedProductIds.includes(item.id);
                  const otherMenuCount = (item.menuIds || []).filter((id) => id !== targetMenuForPicker.id).length;
                  const pickerCatRes = resolveItemMainCategory(item, pickerActiveCats);

                  return (
                    <label
                      key={item.id}
                      className={`flex items-center justify-between p-3 rounded-2xl border text-xs cursor-pointer transition-colors ${
                        isChecked
                          ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800'
                          : 'bg-white dark:bg-zinc-900 border-gray-200 dark:border-zinc-800 hover:bg-gray-50'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setPickerSelectedProductIds([...pickerSelectedProductIds, item.id]);
                            } else {
                              setPickerSelectedProductIds(pickerSelectedProductIds.filter((id) => id !== item.id));
                            }
                          }}
                          className="w-4 h-4 rounded text-amber-500 focus:ring-amber-400"
                        />
                        <div>
                          <div className="font-bold text-gray-900 dark:text-white flex items-center gap-2">
                            <span>{item.name}</span>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                                pickerCatRes.matched
                                  ? 'bg-gray-100 dark:bg-zinc-800 text-gray-600 dark:text-zinc-400'
                                  : 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {pickerCatRes.matched
                                ? pickerCatRes.category.name
                                : `Others (was: ${pickerCatRes.rawOldValue || 'None'})`}
                            </span>
                          </div>
                          <div className="text-[11px] text-gray-400 flex items-center gap-1.5 mt-0.5">
                            <span>₱{Number(item.price).toFixed(2)}</span>
                            {otherMenuCount > 0 && (
                              <span>• Also in {otherMenuCount} other menu(s)</span>
                            )}
                          </div>
                        </div>
                      </div>

                      <span
                        className={`text-[10px] font-extrabold px-2 py-0.5 rounded-full ${
                          isChecked
                            ? 'bg-amber-400 text-black'
                            : 'bg-gray-100 text-gray-400 dark:bg-zinc-800 dark:text-zinc-500'
                        }`}
                      >
                        {isChecked ? 'In Menu' : 'Excluded'}
                      </span>
                    </label>
                  );
                });
              })()}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-gray-100 dark:border-zinc-800 bg-gray-50 dark:bg-zinc-850 flex items-center justify-between">
              <span className="text-xs font-bold text-gray-600 dark:text-zinc-400">
                {pickerSelectedProductIds.length} product(s) assigned
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setProductsMenuPickerOpen(false);
                    setTargetMenuForPicker(null);
                  }}
                  className="px-4 py-2 rounded-xl text-xs font-bold text-gray-600 hover:bg-gray-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveProductsInMenu}
                  disabled={savingMenuProducts}
                  className="delivio-btn-yellow px-5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs"
                >
                  {savingMenuProducts && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>Save Products in Menu</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Modal to Save Special Radius */}
      {confirmSaveSpecialRadiusModalOpen && selectedMerchant && (
        <ConfirmationModal
          isOpen={confirmSaveSpecialRadiusModalOpen}
          onClose={() => setConfirmSaveSpecialRadiusModalOpen(false)}
          onConfirm={(reason) => handleConfirmSaveSpecialRadius(reason)}
          title={`Save Special Radius for "${selectedMerchant.name}"?`}
          message={`Are you sure you want to update special radius settings? Status: ${specialRadiusEnabled ? 'CUSTOM RADIUS ENABLED' : 'DISABLED (Using global ' + globalDispatchRadiusKm + ' km)'}. Radius: ${specialRadiusKm} km, Customer Extra Fee: +₱${specialCustomerExtraFee}, Rider Extra Fee: +₱${specialRiderExtraFee}. This will be logged to auditLogs.`}
          confirmLabel={savingSpecialRadius ? 'Saving...' : 'Save Special Radius'}
          reasonRequired={false}
          reasonPlaceholder="Optional administrative note..."
          isDestructive={false}
        />
      )}

      {/* Confirmation Modal to Save Merchant Radius (All Merchants) */}
      {confirmGlobalRadiusModalOpen && (
        <ConfirmationModal
          isOpen={confirmGlobalRadiusModalOpen}
          onClose={() => setConfirmGlobalRadiusModalOpen(false)}
          onConfirm={handleSaveGlobalMerchantRadius}
          title="Update Merchant Radius (All Merchants)?"
          message={`Are you sure you want to update the default merchant search radius to ${globalSearchRadiusInput} km? All merchants without a Special Radius will look for riders up to ${globalSearchRadiusInput} km. Merchants with a Special Radius use their own value. This change writes settings/dispatch.searchRadiusKm and logs an audit record.`}
          confirmLabel={savingGlobalRadius ? 'Saving...' : 'Confirm & Save Radius'}
          reasonRequired={false}
          isDestructive={false}
        />
      )}

      {/* Export Merchants Date Filter Modal */}
      {exportModalOpen && (
        <ExportDateModal
          isOpen={exportModalOpen}
          onClose={() => setExportModalOpen(false)}
          title="Export Merchant Stores to CSV"
          description="Filter merchants by registration date or export all registered stores."
          totalRecords={filteredMerchants.length}
          onExport={handleExportMerchantsWithDateFilter}
        />
      )}

      {/* Add Outlet Modal */}
      {selectedMerchant && currentMainShop && (
        <AddOutletModal
          isOpen={addOutletModalOpen}
          onClose={() => setAddOutletModalOpen(false)}
          mainShop={currentMainShop}
          chainOutlets={currentChainOutlets}
          cities={cities}
          defaultWeeklyHours={DEFAULT_WEEKLY_HOURS}
          adminProfile={adminProfile}
          onSuccess={(createdOutlet, updatedMain) => {
            setMerchants((prev) => {
              const next = prev.map((m) => (updatedMain && m.id === updatedMain.id ? updatedMain : m));
              next.push(createdOutlet);
              next.sort((a, b) => a.name.localeCompare(b.name));
              return next;
            });
            if (updatedMain && selectedMerchant.id === updatedMain.id) {
              setSelectedMerchant(updatedMain);
            } else {
              fetchOutletsAndOwnerData(selectedMerchant, [
                ...merchants.map((m) => (updatedMain && m.id === updatedMain.id ? updatedMain : m)),
                createdOutlet
              ]);
            }
          }}
        />
      )}

      {/* Edit Outlet Modal */}
      {selectedMerchant && (
        <EditOutletModal
          isOpen={Boolean(editOutletTarget)}
          outlet={editOutletTarget}
          chainId={selectedMerchant.chainId || selectedMerchant.id}
          adminProfile={adminProfile}
          onClose={() => setEditOutletTarget(null)}
          onSuccess={(updatedOutlet) => {
            setMerchants((prev) => prev.map((m) => (m.id === updatedOutlet.id ? updatedOutlet : m)));
            if (selectedMerchant?.id === updatedOutlet.id) {
              setSelectedMerchant(updatedOutlet);
            }
          }}
        />
      )}

      {/* Delete Zero-Order Outlet Confirmation Modal */}
      {outletToDelete && (
        <ConfirmationModal
          isOpen={Boolean(outletToDelete)}
          onClose={() => setOutletToDelete(null)}
          onConfirm={handleDeleteOutlet}
          title={`Delete Outlet "${formatShopDisplayName(outletToDelete, true)}"?`}
          message="This outlet has 0 orders and will be permanently deleted from Firestore. This action cannot be undone."
          confirmLabel={deletingOutlet ? 'Deleting...' : 'Delete Outlet Permanently'}
          reasonRequired={false}
          isDestructive={true}
        />
      )}

      {/* Reset Outlets PIN Confirmation Modal */}
      {confirmResetPinOpen && selectedMerchant && (
        <ConfirmationModal
          isOpen={confirmResetPinOpen}
          onClose={() => setConfirmResetPinOpen(false)}
          onConfirm={handleResetOutletsPin}
          title="Reset Outlets PIN?"
          message={`Are you sure you want to clear the Outlets PIN (outletsPinHash and outletsPinSalt) for owner ${selectedMerchant.ownerName || selectedMerchant.ownerUid || selectedMerchant.id}? This will be logged in auditLogs.`}
          confirmLabel={resettingPin ? 'Resetting...' : 'Reset Outlets PIN'}
          reasonRequired={false}
          isDestructive={true}
        />
      )}
    </div>
  );
};
