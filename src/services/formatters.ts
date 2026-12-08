/**
 * Shared pure formatting and wall-clock date helpers (zero DOM/UI dependency).
 * No timezone conversion is ever applied to YYYY-MM-DD calendar strings.
 */

export function formatWeightDisplay(kg: number, withUnit: boolean = true): string {
  if (!kg || kg <= 0) return withUnit ? '0 KG' : '0';
  if (kg >= 10000) {
    const tons = (kg / 1000).toFixed(1);
    return `${tons} Ton`;
  }
  const formatted = Math.round(kg).toLocaleString('en-US');
  return withUnit ? `${formatted} KG` : formatted;
}

export function formatSharePct(part: number, total: number): number {
  if (total <= 0 || part <= 0) return 0;
  const raw = (part / total) * 100;
  if (raw >= 1) return Math.round(raw);
  return Math.max(0.1, Number(raw.toFixed(1)));
}

export function round2(val: number): number {
  return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

const SHORT_MONTHS: Record<string, string> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

/**
 * Extracts literal YYYY-MM-DD date string without timezone shifts.
 * Accepts YYYY-MM-DD, YYYY-MM-DD HH:mm:ss, DD/MM/YYYY, YYYY/MM/DD, DD-MM-YYYY, and DD-MMM-YYYY (e.g. 26-Feb-2026).
 */
export function extractLiteralDate(raw?: string | null): string {
  if (!raw) return '';
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.startsWith('0000') || trimmed.toLowerCase() === 'null') return '';

  const isoPrefix = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoPrefix) {
    return `${isoPrefix[1]}-${isoPrefix[2].padStart(2, '0')}-${isoPrefix[3].padStart(2, '0')}`;
  }

  // Handle DD-MMM-YYYY, D-MMM-YYYY, DD MMM YYYY, DD/MMM/YYYY (or 2-digit year DD-MMM-YY)
  const dMonY = trimmed.match(/^(\d{1,2})[\s\-\/]([a-zA-Z]{3,9})[\s\-\/,]+(\d{2,4})(?:\b|$)/);
  if (dMonY) {
    const day = dMonY[1].padStart(2, '0');
    const month = SHORT_MONTHS[dMonY[2].toLowerCase()];
    const rawYear = dMonY[3];
    const year = rawYear.length === 2 ? `20${rawYear}` : rawYear;
    if (month && year.length === 4) {
      return `${year}-${month}-${day}`;
    }
  }

  // Handle DD-MM-YYYY or D-M-YYYY
  const dmyDash = trimmed.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\b|$)/);
  if (dmyDash) {
    return `${dmyDash[3]}-${dmyDash[2].padStart(2, '0')}-${dmyDash[1].padStart(2, '0')}`;
  }

  const slashPrefix = trimmed.split(' ')[0].split('T')[0];
  if (slashPrefix.includes('/')) {
    const parts = slashPrefix.split('/');
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
      }
      if (parts[2].length === 4) {
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
      }
    }
  }

  return '';
}

export function isValidYYYYMMDD(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const utc = new Date(Date.UTC(y, m - 1, d));
  return (
    utc.getUTCFullYear() === y &&
    utc.getUTCMonth() === m - 1 &&
    utc.getUTCDate() === d
  );
}

/**
 * Converts a YYYY-MM-DD literal date into an integer UTC day serial (days since epoch).
 * Safe against DST and local timezone offsets.
 */
export function toCalendarDaySerial(dateStr: string): number | null {
  const clean = extractLiteralDate(dateStr);
  if (!isValidYYYYMMDD(clean)) return null;
  const [y, m, d] = clean.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86400000);
}

/**
 * Literal calendar day difference: (dateA - dateB) in whole days.
 */
export function calendarDayDiff(dateA: string, dateB: string): number | null {
  const serialA = toCalendarDaySerial(dateA);
  const serialB = toCalendarDaySerial(dateB);
  if (serialA === null || serialB === null) return null;
  return serialA - serialB;
}

/**
 * Enumerates all YYYY-MM-DD strings from startDate to endDate inclusive using UTC calendar arithmetic.
 */
export function enumerateCalendarDays(startDate: string, endDate: string): string[] {
  const sA = toCalendarDaySerial(startDate);
  const sB = toCalendarDaySerial(endDate);
  if (sA === null || sB === null || sA > sB) return [];
  const days: string[] = [];
  for (let serial = sA; serial <= sB; serial++) {
    const dt = new Date(serial * 86400000);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(dt.getUTCDate()).padStart(2, '0');
    days.push(`${y}-${m}-${d}`);
  }
  return days;
}

/**
 * Adds deltaDays calendar days to a YYYY-MM-DD string using UTC serial arithmetic (no timezone drift).
 */
export function addCalendarDays(dateStr: string, deltaDays: number): string {
  const serial = toCalendarDaySerial(dateStr);
  if (serial === null) return '';
  const dt = new Date((serial + deltaDays) * 86400000);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Enumerates all YYYY-MM strings from startDate to endDate inclusive.
 */
export function enumerateCalendarMonths(startDate: string, endDate: string): string[] {
  const cleanStart = extractLiteralDate(startDate);
  const cleanEnd = extractLiteralDate(endDate);
  if (!isValidYYYYMMDD(cleanStart) || !isValidYYYYMMDD(cleanEnd) || cleanStart > cleanEnd) return [];
  let [y, m] = cleanStart.split('-').map(Number);
  const [endY, endM] = cleanEnd.split('-').map(Number);
  const months: string[] = [];
  while (y < endY || (y === endY && m <= endM)) {
    months.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return months;
}

export function formatMonthShort(yyyyMm: string): string {
  const parts = yyyyMm.split('-');
  if (parts.length !== 2) return yyyyMm;
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!names[month - 1]) return yyyyMm;
  return `${names[month - 1]} '${String(year).slice(-2)}`;
}
