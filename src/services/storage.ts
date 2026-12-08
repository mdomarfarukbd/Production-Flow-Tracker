import {
  DeliveryRecord,
  AppSettings,
  UserAccount,
  DeliverySummaryStats,
  ManpowerActivity,
  ReceiveRecord,
  UserRole,
  UploadTransaction,
  UploadTransactionType,
} from '../types';
import { parseSqlDump, normalizeBatchKey } from './sqlParser';
import { DEMO_RECORDS } from '../constants/demoRecords';
import { apiFetch, clearAuthToken, persistAuthToken } from './apiClient';
import { isSampleDelivery } from './receiveValidation';

const STORAGE_KEY_RECORDS = 'tpl_greige_delivery_records_v4';
const STORAGE_KEY_RECEIVES = 'tpl_greige_receive_records_v1';
const STORAGE_KEY_UPLOAD_TX = 'tpl_greige_upload_transactions_v1';
const STORAGE_KEY_SETTINGS = 'tpl_greige_app_settings_v3';
const STORAGE_KEY_USERS = 'tpl_greige_users_v3';
const STORAGE_KEY_MANPOWER = 'tpl_greige_manpower_activities_v1';

export interface AuthSessionUser {
  id: string;
  username: string;
  role: UserRole;
  fullName: string;
  mustChangePassword?: boolean;
}

export async function loginOnServer(
  username: string,
  password: string
): Promise<{ success: boolean; user?: AuthSessionUser; error?: string }> {
  try {
    const res = await apiFetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && data.user) {
      if (data.token) persistAuthToken(data.token);
      return { success: true, user: data.user };
    }
    return { success: false, error: data.error || 'Invalid username or password.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Unable to reach authentication server.' };
  }
}

export async function fetchCurrentUserFromServer(): Promise<AuthSessionUser | null> {
  try {
    const res = await apiFetch('/api/me');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.authenticated && data.user) {
      return data.user;
    }
    return null;
  } catch {
    return null;
  }
}

export async function logoutOnServer(): Promise<void> {
  try {
    await apiFetch('/api/logout', { method: 'POST' });
  } catch {}
  clearAuthToken();
}

export async function changePasswordOnServer(
  currentPassword: string,
  newPassword: string
): Promise<{ success: boolean; user?: AuthSessionUser; error?: string }> {
  try {
    const res = await apiFetch('/api/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && data.user) {
      if (data.token) persistAuthToken(data.token);
      return { success: true, user: data.user };
    }
    return { success: false, error: data.error || 'Failed to update password.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error updating password.' };
  }
}

// Helper to format Date to YYYY-MM-DD in local timezone
export function formatDateToYYYYMMDD(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

// Helper to format Date to YYYY-MM-DDTHH:mm for datetime-local input
export function formatDateToLocalISO(date: Date): string {
  const yyyyMmDd = formatDateToYYYYMMDD(date);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${yyyyMmDd}T${hours}:${minutes}`;
}

// Helper to format Date to YYYY-MM-DD HH:mm:ss without timezone shifts
export function formatCurrentDateTime(date = new Date()): string {
  const yyyyMmDd = formatDateToYYYYMMDD(date);
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `${yyyyMmDd} ${hours}:${minutes}:${seconds}`;
}

// Compute default 7-day range including today (today - 6 days through today)
export function getDefault7DayRange(): { startDate: string; endDate: string } {
  const today = new Date();
  const sevenDaysAgo = new Date(today);
  sevenDaysAgo.setDate(today.getDate() - 6);

  return {
    startDate: formatDateToYYYYMMDD(sevenDaysAgo),
    endDate: formatDateToYYYYMMDD(today),
  };
}

export function formatDisplayDateTime(isoOrStr: string): string {
  if (!isoOrStr) return '-';
  if (isoOrStr.includes(' ') && !isoOrStr.includes('T')) return isoOrStr;
  const d = new Date(isoOrStr);
  if (isNaN(d.getTime())) return isoOrStr;
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function formatDisplayDateOnly(dateStr: string): string {
  if (!dateStr) return '-';
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * Robust date extractor: Normalizes timestamps (ISO, space-separated, slashes) to YYYY-MM-DD
 */
export function extractRecordDate(dateStr?: string | null): string {
  if (!dateStr) return '';
  const trimmed = dateStr.trim();
  if (!trimmed) return '';

  // Match YYYY-MM-DD at the start
  if (trimmed.includes('-')) {
    const candidate = trimmed.split(' ')[0].split('T')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
      return candidate;
    }
  }

  // Handle DD/MM/YYYY or YYYY/MM/DD
  if (trimmed.includes('/')) {
    const parts = trimmed.split(' ')[0].split('/');
    if (parts.length === 3) {
      if (parts[0].length === 4) {
        return `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
      } else {
        return `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
      }
    }
  }

  const parsed = new Date(trimmed);
  if (!isNaN(parsed.getTime())) {
    return formatDateToYYYYMMDD(parsed);
  }

  return '';
}

// Seed authentic business records matching user's Image 1 & Image 2 across 7 days
function generateInitialRecords(): DeliveryRecord[] {
  return DEMO_RECORDS;
}

const DEFAULT_USERS: UserAccount[] = [
  { id: 'u1', username: 'admin', role: 'admin', fullName: 'System Admin', lastActive: 'Just now' },
  { id: 'u2', username: 'kiron', role: 'editor', fullName: 'Kiron (Delivery Desk)', lastActive: 'Today' },
  { id: 'u3', username: 'monjil', role: 'editor', fullName: 'Monjil (Floor Supervisor)', lastActive: 'Today' },
  { id: 'u4', username: 'editor', role: 'editor', fullName: 'General Editor', lastActive: 'Yesterday' },
];

export function getStoredRecords(): DeliveryRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECORDS);
    if (raw === null || raw === undefined) {
      // First-ever initialization: seed demo records
      const initial = generateInitialRecords();
      try {
        localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(initial));
      } catch (_) {}
      return initial;
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      // Return parsed array even if empty ([])! Never resurrect deleted ghost records!
      return parsed;
    }
    return [];
  } catch (e) {
    console.error('Error loading records:', e);
    return [];
  }
}

export interface DevReportSummaryItem {
  development: string;
  deliveredBatches: number;
  deliveredKg: number;
  pendingBatches: number;
  pendingKg: number;
  totalBatches: number;
  totalKg: number;
}

/**
 * Computes Development-grouped delivery and pending summary for Daily Report
 */
export function computeDevelopmentReportSummary(
  records: DeliveryRecord[],
  reportDate?: string
): {
  items: DevReportSummaryItem[];
  totals: {
    deliveredBatches: number;
    deliveredKg: number;
    pendingBatches: number;
    pendingKg: number;
    totalBatches: number;
    totalKg: number;
  };
} {
  const map: Record<string, DevReportSummaryItem> = {};

  records.forEach(r => {
    // Cancelled batches do not count in pending or delivered on daily report
    if (r.isCancelled) return;

    // If data added as sample grade/type then in report all sample merges in 1 line as "Sample"
    const dev = isSampleDelivery(r) ? 'Sample' : (r.development || 'UNSPECIFIED').toUpperCase().trim();
    const recDate = extractRecordDate(r.receivedAt || r.createdAt);
    const delDate = extractRecordDate(r.deliveredAt || '');

    if (!map[dev]) {
      map[dev] = {
        development: dev,
        deliveredBatches: 0,
        deliveredKg: 0,
        pendingBatches: 0,
        pendingKg: 0,
        totalBatches: 0,
        totalKg: 0,
      };
    }

    // Historical status evaluation as of reportDate
    if (!reportDate) {
      if (r.status === 'Delivered') {
        map[dev].deliveredBatches += 1;
        map[dev].deliveredKg += r.kgQty || 0;
      } else {
        map[dev].pendingBatches += 1;
        map[dev].pendingKg += r.kgQty || 0;
      }
      return;
    }

    // 1. If batch was received after reportDate, it was not received yet on that date -> neither delivered nor pending
    if (recDate > reportDate) {
      return;
    }

    // 2. Was it delivered on this exact report date?
    if (r.status === 'Delivered' && delDate === reportDate) {
      map[dev].deliveredBatches += 1;
      map[dev].deliveredKg += r.kgQty || 0;
    }
    // 3. Was it pending on this report date?
    // A batch received on or before reportDate was pending on reportDate if:
    // - it is currently pending (has not been delivered yet), OR
    // - it was delivered later in the future (after reportDate)
    else if (r.status === 'Pending' || (r.status === 'Delivered' && delDate && delDate > reportDate)) {
      map[dev].pendingBatches += 1;
      map[dev].pendingKg += r.kgQty || 0;
    }
  });

  // Calculate totals for each development
  Object.values(map).forEach(item => {
    item.totalBatches = item.deliveredBatches + item.pendingBatches;
    item.totalKg = item.deliveredKg + item.pendingKg;
  });

  // Keep developments that have any delivery or pending activity
  const items = Object.values(map)
    .filter(item => item.totalBatches > 0)
    .sort((a, b) => b.totalKg - a.totalKg);

  const totals = items.reduce(
    (acc, item) => ({
      deliveredBatches: acc.deliveredBatches + item.deliveredBatches,
      deliveredKg: acc.deliveredKg + item.deliveredKg,
      pendingBatches: acc.pendingBatches + item.pendingBatches,
      pendingKg: acc.pendingKg + item.pendingKg,
      totalBatches: acc.totalBatches + item.totalBatches,
      totalKg: acc.totalKg + item.totalKg,
    }),
    {
      deliveredBatches: 0,
      deliveredKg: 0,
      pendingBatches: 0,
      pendingKg: 0,
      totalBatches: 0,
      totalKg: 0,
    }
  );

  return { items, totals };
}

/**
 * Fetch latest authoritative records from server database
 */
export async function fetchDatabaseRecordsFromServer(): Promise<DeliveryRecord[] | null> {
  try {
    const res = await apiFetch('/api/records');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.records)) {
      try {
        localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(data.records));
      } catch (_) {}
      return data.records;
    }
    return null;
  } catch (err) {
    return null;
  }
}

/**
 * Load pristine demo dataset (deliveries + receives) from server
 */
export async function loadDemoDatasetFromServer(): Promise<{
  records: DeliveryRecord[];
  receives?: ReceiveRecord[];
} | null> {
  try {
    const res = await apiFetch('/api/records/load-demo', { method: 'POST' });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.records)) {
      try {
        localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(data.records));
        if (Array.isArray(data.receives)) {
          localStorage.setItem(STORAGE_KEY_RECEIVES, JSON.stringify(data.receives));
        }
      } catch (_) {}
      return {
        records: data.records,
        receives: Array.isArray(data.receives) ? data.receives : undefined,
      };
    }
    return null;
  } catch (err) {
    console.error('Failed to load demo dataset from server:', err);
    return null;
  }
}

export async function loadDemoRecordsFromServer(): Promise<DeliveryRecord[] | null> {
  const dataset = await loadDemoDatasetFromServer();
  return dataset ? dataset.records : null;
}

/**
 * Fetch latest settings from server database
 */
export async function fetchDatabaseSettingsFromServer(): Promise<AppSettings | null> {
  try {
    const res = await apiFetch('/api/settings');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && data.settings) {
      const serverSettings: AppSettings = data.settings;

      // Check permanent local backups for logos if server is missing them
      const backupLogo1 = localStorage.getItem('tpl_permanent_logo1') || undefined;
      const backupLogo2 = localStorage.getItem('tpl_permanent_logo2') || undefined;

      const mergedSettings: AppSettings = {
        ...serverSettings,
        customLogo1: serverSettings.customLogo1 || backupLogo1,
        customLogo2: serverSettings.customLogo2 || backupLogo2,
        showStockOnPublic: Boolean(serverSettings.showStockOnPublic),
      };

      if (mergedSettings.customLogo1) {
        try { localStorage.setItem('tpl_permanent_logo1', mergedSettings.customLogo1); } catch (_) {}
      }
      if (mergedSettings.customLogo2) {
        try { localStorage.setItem('tpl_permanent_logo2', mergedSettings.customLogo2); } catch (_) {}
      }

      try {
        localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(mergedSettings));
      } catch (_) {}
      return mergedSettings;
    }
    return null;
  } catch (err) {
    return null;
  }
}

/**
 * Fetch latest users from server database
 */
export async function fetchDatabaseUsersFromServer(): Promise<UserAccount[] | null> {
  try {
    const res = await apiFetch('/api/users');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.users) && data.users.length > 0) {
      try {
        localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(data.users));
      } catch (_) {}
      return data.users;
    }
    return null;
  } catch (err) {
    return null;
  }
}

export function saveStoredRecordsLocalOnly(records: DeliveryRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(records));
  } catch (e) {
    console.warn('localStorage quota reached, saving compact records locally:', e);
    try {
      const compactRecords = records.map(r => {
        if (r.requisitionImage && r.requisitionImage.length > 50000) {
          const { requisitionImage, ...rest } = r;
          return rest as DeliveryRecord;
        }
        return r;
      });
      localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(compactRecords));
    } catch (e2) {
      console.error('Error saving compact records to localStorage:', e2);
    }
  }
}

export function saveStoredRecords(records: DeliveryRecord[]): void {
  saveStoredRecordsLocalOnly(records);

  // Authoritative sync with server database
  try {
    apiFetch('/api/records', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    }).catch(err => {
      console.warn('Could not sync records to server:', err);
    });
  } catch (_) {}
}

export async function addDeliveryRecordOnServer(
  record: DeliveryRecord
): Promise<{ success: boolean; record?: DeliveryRecord; status?: number; error?: string }> {
  try {
    const res = await apiFetch('/api/records/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ record }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data.success),
      record: data.record,
      status: res.status,
      error: data.error,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error saving record' };
  }
}

/**
 * Atomic bulk deletion on server database
 */
export async function bulkDeleteRecordsOnServer(ids: string[]): Promise<DeliveryRecord[] | null> {
  try {
    const res = await apiFetch('/api/records/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.records)) {
      saveStoredRecordsLocalOnly(data.records);
      return data.records;
    }
    return null;
  } catch (err) {
    console.error('Failed to execute bulk delete on server:', err);
    return null;
  }
}

/**
 * Atomic update of a single record on server database (status toggle, field edits, version conflict check)
 */
export async function updateSingleRecordOnServer(
  id: string,
  updates: Partial<DeliveryRecord>,
  expectedVersion?: number
): Promise<{ success: boolean; record?: DeliveryRecord; latestRecord?: DeliveryRecord; status?: number; error?: string }> {
  try {
    const res = await apiFetch('/api/records/update-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, updates, expectedVersion }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data.success),
      record: data.record,
      latestRecord: data.latestRecord,
      status: res.status,
      error: data.error,
    };
  } catch (err: any) {
    console.error('Failed to update single record on server:', err);
    return { success: false, error: err?.message || 'Network error updating record' };
  }
}

export async function bulkDeliverRecordsOnServer(
  ids: string[]
): Promise<{ success: boolean; records?: DeliveryRecord[]; skippedCancelledCount?: number; error?: string }> {
  try {
    const res = await apiFetch('/api/records/bulk-deliver', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.records)) {
      saveStoredRecordsLocalOnly(data.records);
      return data;
    }
    return { success: false, error: data.error || 'Failed to bulk deliver records' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error bulk delivering' };
  }
}

export async function bulkUpdateRecordsOnServer(
  items: { id: string; updates: Partial<DeliveryRecord> }[]
): Promise<{ success: boolean; records?: DeliveryRecord[]; error?: string }> {
  try {
    const res = await apiFetch('/api/records/bulk-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.records)) {
      saveStoredRecordsLocalOnly(data.records);
      return data;
    }
    return { success: false, error: data.error || 'Failed to bulk update records' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error bulk updating' };
  }
}

/**
 * Atomic reset of database on server
 */
export async function resetRecordsOnServer(): Promise<boolean> {
  try {
    const res = await apiFetch('/api/records/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (data && data.success) {
      try {
        localStorage.setItem(STORAGE_KEY_RECORDS, '[]');
      } catch (_) {}
      return true;
    }
    return false;
  } catch (err) {
    console.error('Failed to reset database on server:', err);
    return false;
  }
}

export function getStoredSettings(): AppSettings {
  const backupLogo1 = (() => {
    try { return localStorage.getItem('tpl_permanent_logo1') || undefined; } catch (_) { return undefined; }
  })();
  const backupLogo2 = (() => {
    try { return localStorage.getItem('tpl_permanent_logo2') || undefined; } catch (_) { return undefined; }
  })();

  try {
    const raw = localStorage.getItem(STORAGE_KEY_SETTINGS);
    if (!raw) {
      const defaultSettings: AppSettings = {
        companyName: 'TPL',
        headerTheme: 'noras-green',
        logoPlacement: 'left',
        customLogo1: backupLogo1,
        customLogo2: backupLogo2,
        publicLogoChoice: backupLogo1 ? 'logo1' : 'default',
        loginLogoChoice: backupLogo1 ? 'logo1' : 'default',
        reportLogoChoice: backupLogo1 ? 'logo1' : 'default',
        holidays: {},
        showStockOnPublic: false,
      };
      // Only cache to local storage; NEVER broadcast blank settings to server!
      try { localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(defaultSettings)); } catch (_) {}
      return defaultSettings;
    }
    const parsed = JSON.parse(raw);
    const resolvedLogo1 = parsed.customLogo1 || backupLogo1;
    const resolvedLogo2 = parsed.customLogo2 || backupLogo2;

    return {
      companyName: parsed.companyName || 'TPL',
      headerTheme: parsed.headerTheme || 'noras-green',
      logoPlacement: parsed.logoPlacement || 'left',
      customLogo1: resolvedLogo1,
      customLogo2: resolvedLogo2,
      publicLogoChoice: parsed.publicLogoChoice || (resolvedLogo1 ? 'logo1' : 'default'),
      loginLogoChoice: parsed.loginLogoChoice || (resolvedLogo1 ? 'logo1' : 'default'),
      reportLogoChoice: parsed.reportLogoChoice || (resolvedLogo1 ? 'logo1' : 'default'),
      dashboardSectionOrder: parsed.dashboardSectionOrder,
      holidays: parsed.holidays || {},
      showStockOnPublic: Boolean(parsed.showStockOnPublic),
    };
  } catch (e) {
    return {
      companyName: 'TPL',
      headerTheme: 'noras-green',
      logoPlacement: 'left',
      customLogo1: backupLogo1,
      customLogo2: backupLogo2,
      publicLogoChoice: backupLogo1 ? 'logo1' : 'default',
      loginLogoChoice: backupLogo1 ? 'logo1' : 'default',
      reportLogoChoice: backupLogo1 ? 'logo1' : 'default',
      holidays: {},
      showStockOnPublic: false,
    };
  }
}

export function saveStoredSettings(settings: AppSettings): void {
  // Mirror custom logos into isolated permanent localStorage keys
  if (settings.customLogo1) {
    try { localStorage.setItem('tpl_permanent_logo1', settings.customLogo1); } catch (_) {}
  }
  if (settings.customLogo2) {
    try { localStorage.setItem('tpl_permanent_logo2', settings.customLogo2); } catch (_) {}
  }

  try {
    localStorage.setItem(STORAGE_KEY_SETTINGS, JSON.stringify(settings));
  } catch (e) {
    console.error('Error saving settings:', e);
  }
  try {
    apiFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ settings }),
    }).catch(() => {});
  } catch (_) {}
}

export function getStoredUsers(): UserAccount[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_USERS);
    if (!raw) return DEFAULT_USERS;
    return JSON.parse(raw);
  } catch (e) {
    return DEFAULT_USERS;
  }
}

export async function saveStoredUsers(users: UserAccount[]): Promise<{ success: boolean; users?: UserAccount[]; error?: string }> {
  // Never store plaintext passwords in browser storage
  const strippedLocal = users.map(({ password: _pw, ...rest }) => rest);
  try {
    localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(strippedLocal));
  } catch (e) {
    console.error('Error saving users:', e);
  }
  try {
    const res = await apiFetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ users }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.users)) {
      try {
        localStorage.setItem(STORAGE_KEY_USERS, JSON.stringify(data.users));
      } catch {}
      return { success: true, users: data.users };
    }
    return { success: false, error: data.error || 'Failed to save users on server' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error saving users' };
  }
}

/**
 * Generate initial authentic day-wise manpower activities for TPL Greige Operations
 * Follows exact format: Date, Permanent Manpower Qty, Min Required External Qty,
 * Actual External Qty, Work Time (8am-5pm regular, after that to 8pm OT), Custom Uses and Note
 */
export function generateInitialManpowerActivities(): ManpowerActivity[] {
  const activities: ManpowerActivity[] = [];
  const today = new Date();

  // Generate day-wise activities for last 14 days up to today
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const dateStr = formatDateToYYYYMMDD(d);

    const isOtDay = i % 3 === 0;
    const permQty = 4 + (i % 2); // 4 or 5 permanent staff
    const minExternal = 3 + (i % 2); // 3 or 4 required external loaders
    const actualExternal = minExternal + (i % 3 === 0 ? 1 : i % 5 === 0 ? -1 : 0); // e.g. exact match, +1, or -1

    activities.push({
      id: `mp-day-${dateStr}`,
      date: dateStr,
      permanentManpowerQty: permQty,
      minRequiredExternalQty: minExternal,
      actualExternalQty: Math.max(1, actualExternal),
      workTime: isOtDay ? '8am-8pm (Regular + OT to 8pm)' : '8am-5pm (Regular)',
      customUsesAndNote:
        i % 3 === 0
          ? 'Rush bulk batch delivery loading and evening covered van dispatch to buyer factory'
          : i % 2 === 0
          ? 'Regular greige fabric inspection, QC tagging, and delivery vehicle dispatch'
          : 'Container unloading in morning shift, followed by urgent fabric staging in bay 2',
      loggedBy: 'Admin',
      createdAt: `${dateStr}T17:00:00`,
    });
  }

  return activities;
}

/**
 * Fetch latest manpower activity records from server database
 */
export async function fetchDatabaseManpowerFromServer(): Promise<ManpowerActivity[] | null> {
  try {
    const res = await apiFetch('/api/manpower');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.activities) && data.activities.length > 0) {
      try {
        localStorage.setItem(STORAGE_KEY_MANPOWER, JSON.stringify(data.activities));
      } catch (_) {}
      return data.activities;
    }
    return null;
  } catch (err) {
    return null;
  }
}

export function getStoredManpowerActivities(): ManpowerActivity[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MANPOWER);
    if (!raw) {
      return generateInitialManpowerActivities();
    }
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const isDayWise = parsed.some(p => typeof p.permanentManpowerQty === 'number');
      if (isDayWise) return parsed;
    }
    return generateInitialManpowerActivities();
  } catch (e) {
    return generateInitialManpowerActivities();
  }
}

export function saveStoredManpowerActivities(activities: ManpowerActivity[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_MANPOWER, JSON.stringify(activities));
  } catch (e) {
    console.error('Error saving manpower activities locally:', e);
  }

  try {
    apiFetch('/api/manpower', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ activities }),
    }).catch(err => {
      console.warn('Could not sync manpower to server:', err);
    });
  } catch (_) {}
}

export function normalizeBatch(batch: string): string {
  return (batch || '').trim().toUpperCase();
}

export function normalizeDevelopment(dev: string): string {
  return (dev || '').trim().toUpperCase();
}

export function checkDuplicateBatch(batch: string, records: DeliveryRecord[], excludeId?: string): boolean {
  const normalized = normalizeBatch(batch);
  if (!normalized) return false;

  return records.some(r => {
    if (excludeId && r.id === excludeId) return false;
    return normalizeBatch(r.batch) === normalized;
  });
}

export function getDistinctDevelopments(records: DeliveryRecord[]): string[] {
  const set = new Set<string>();
  records.forEach(r => {
    const norm = normalizeDevelopment(r.development);
    if (norm) set.add(norm);
  });
  return Array.from(set).sort();
}

/**
 * Calculates delivery, pending, and received summary for a set of records.
 */
export function computeDeliverySummary(records: DeliveryRecord[]): DeliverySummaryStats {
  const activeRecords = records.filter(r => !r.isCancelled);
  const delivered = activeRecords.filter(r => r.status === 'Delivered');
  const pending = activeRecords.filter(r => r.status === 'Pending');

  const deliveredBatches = delivered.length;
  const deliveredRolls = delivered.reduce((s, r) => s + (r.rollQty || 0), 0);
  const deliveredKg = delivered.reduce((s, r) => s + (r.kgQty || 0), 0);

  const pendingBatches = pending.length;
  const pendingRolls = pending.reduce((s, r) => s + (r.rollQty || 0), 0);
  const pendingKg = pending.reduce((s, r) => s + (r.kgQty || 0), 0);

  const totalBatches = activeRecords.length;
  const totalRolls = deliveredRolls + pendingRolls;
  const totalKg = deliveredKg + pendingKg;

  return {
    deliveredBatches,
    deliveredRolls,
    deliveredKg: Number(deliveredKg.toFixed(2)),
    pendingBatches,
    pendingRolls,
    pendingKg: Number(pendingKg.toFixed(2)),
    receivedBatches: totalBatches,
    receivedRolls: totalRolls,
    receivedKg: Number(totalKg.toFixed(2)),
    totalBatches,
    totalRolls,
    totalKg: Number(totalKg.toFixed(2)),
  };
}

export function computeDailyOperationalMetrics(records: DeliveryRecord[], targetDateStr?: string) {
  const todayStr = targetDateStr || formatDateToYYYYMMDD(new Date());

  const todayRecords = records.filter(r => {
    if (r.isCancelled) return false;
    const recDate = (r.receivedAt || r.createdAt || '').split(' ')[0].split('T')[0];
    return recDate === todayStr;
  });

  const prevRecords = records.filter(r => {
    if (r.isCancelled) return false;
    const recDate = (r.receivedAt || r.createdAt || '').split(' ')[0].split('T')[0];
    return recDate < todayStr;
  });

  const prevPending = prevRecords.filter(r => r.status === 'Pending');
  const previousDayPendingRolls = prevPending.reduce((s, r) => s + (r.rollQty || 0), 0);
  const previousDayPendingKg = Number(prevPending.reduce((s, r) => s + (r.kgQty || 0), 0).toFixed(2));

  const todayDelivered = todayRecords.filter(r => r.status === 'Delivered');
  const todayDeliveredRolls = todayDelivered.reduce((s, r) => s + (r.rollQty || 0), 0);
  const todayDeliveredKg = Number(todayDelivered.reduce((s, r) => s + (r.kgQty || 0), 0).toFixed(2));

  const todayReceivedRolls = todayRecords.reduce((s, r) => s + (r.rollQty || 0), 0);
  const todayReceivedKg = Number(todayRecords.reduce((s, r) => s + (r.kgQty || 0), 0).toFixed(2));

  const currentPending = records.filter(r => r.status === 'Pending');
  const currentPendingRolls = currentPending.reduce((s, r) => s + (r.rollQty || 0), 0);
  const currentPendingKg = Number(currentPending.reduce((s, r) => s + (r.kgQty || 0), 0).toFixed(2));

  return {
    previousDayPendingRolls,
    previousDayPendingKg,
    todayReceivedRolls,
    todayReceivedKg,
    todayDeliveredRolls,
    todayDeliveredKg,
    currentPendingRolls,
    currentPendingKg,
  };
}

/**
 * Authoritative SQL Dump parser and database sync.
 * First attempts to sync directly with the server database via /api/import-sql.
 * If server is unreachable or offline, parses locally and saves to localStorage.
 */
export async function syncSqlDumpToServer(
  sqlText: string,
  currentRecords: DeliveryRecord[]
): Promise<{
  success: boolean;
  records: DeliveryRecord[];
  addedCount: number;
  updatedCount: number;
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/import-sql', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sqlText }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data && data.success && Array.isArray(data.records)) {
        try {
          localStorage.setItem(STORAGE_KEY_RECORDS, JSON.stringify(data.records));
        } catch (_) {}
        return {
          success: true,
          records: data.records,
          addedCount: data.addedCount || 0,
          updatedCount: data.updatedCount || 0,
        };
      }
    } else {
      const errData = await res.json().catch(() => ({}));
      if (errData && errData.error) {
        console.warn('Server reported import error:', errData.error);
      }
    }
  } catch (err) {
    console.warn('Network error syncing SQL to server, running client fallback:', err);
  }

  // Fallback to client-side parsing if network/server is unavailable
  const { mergedRecords, addedCount, updatedCount } = parseSqlDump(sqlText, currentRecords);
  if (mergedRecords.length > 0) {
    saveStoredRecords(mergedRecords);
    return {
      success: true,
      records: mergedRecords,
      addedCount,
      updatedCount,
    };
  }

  return {
    success: false,
    records: currentRecords,
    addedCount: 0,
    updatedCount: 0,
    error: 'No valid batch records found in SQL script.',
  };
}

/**
 * SQL Dump parser: parses INSERT INTO / REPLACE INTO / UPDATE statements from .sql files
 */
export function parseSqlDumpToRecords(sqlText: string, currentRecords: DeliveryRecord[]): DeliveryRecord[] {
  const result = parseSqlDump(sqlText, currentRecords);
  return result.parsedRecords;
}

/**
 * Merges imported records with existing records.
 */
export function mergeOrUpdateRecords(
  incomingRecords: DeliveryRecord[],
  currentRecords: DeliveryRecord[]
): {
  merged: DeliveryRecord[];
  addedCount: number;
  updatedCount: number;
} {
  let addedCount = 0;
  let updatedCount = 0;
  const resultMap = new Map<string, DeliveryRecord>();

  currentRecords.forEach(r => {
    const key = normalizeBatchKey(r.batch);
    if (key) resultMap.set(key, { ...r });
  });

  incomingRecords.forEach(incoming => {
    const key = normalizeBatchKey(incoming.batch);
    if (!key) return;

    if (resultMap.has(key)) {
      const existing = resultMap.get(key)!;
      const isDelivered = incoming.status === 'Delivered' || Boolean(incoming.deliveredAt && !incoming.deliveredAt.startsWith('0000'));
      const finalStatus: 'Delivered' | 'Pending' = isDelivered ? 'Delivered' : incoming.status;

      resultMap.set(key, {
        ...existing,
        ...incoming,
        id: existing.id,
        // Authoritative incoming sl takes precedence over auto-increment fallback
        sl: (incoming.sl && incoming.sl > 0) ? incoming.sl : existing.sl,
        // Preserve incoming batch casing from source database
        batch: incoming.batch || existing.batch,
        status: finalStatus,
        // Preserve authentic createdAt - never reset on edit, sync, or import!
        createdAt: existing.createdAt || incoming.createdAt || incoming.receivedAt,
        // Delivered timestamp: use incoming completed_at/deliveredAt if present, or preserve existing
        deliveredAt: finalStatus === 'Delivered'
          ? (incoming.deliveredAt || existing.deliveredAt || null)
          : null,
        receivedAt: incoming.receivedAt || existing.receivedAt,
        isCancelled: incoming.isCancelled !== undefined ? incoming.isCancelled : (existing.isCancelled || false),
        cancelledAt: incoming.cancelledAt || existing.cancelledAt,
        cancelledBy: incoming.cancelledBy || existing.cancelledBy,
        receivedBy: incoming.receivedBy || existing.receivedBy || 'Admin',
        deliveredBy: finalStatus === 'Delivered'
          ? (incoming.deliveredBy || existing.deliveredBy || incoming.receivedBy || 'Admin')
          : null,
        customerName: incoming.customerName || existing.customerName,
        shortQty: incoming.shortQty || existing.shortQty,
        requisitionImage: incoming.requisitionImage || existing.requisitionImage,
        requisitionImageMimeType: incoming.requisitionImageMimeType || existing.requisitionImageMimeType,
      });
      updatedCount++;
    } else {
      resultMap.set(key, incoming);
      addedCount++;
    }
  });

  const merged = Array.from(resultMap.values());
  return { merged, addedCount, updatedCount };
}

// ============================================================================
// RECEIVING STORAGE & SERVER SYNC HELPERS
// ============================================================================

function persistReceivesToLocalStorage(receives: ReceiveRecord[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_RECEIVES, JSON.stringify(receives));
  } catch (e) {
    console.warn('localStorage quota reached while saving receives, trimming remarks:', e);
    try {
      const compact = receives.map(r => {
        if (r.remarks && r.remarks.length > 200) {
          return { ...r, remarks: r.remarks.slice(0, 200) };
        }
        return r;
      });
      localStorage.setItem(STORAGE_KEY_RECEIVES, JSON.stringify(compact));
    } catch (e2) {
      console.error('Error saving compact receives to localStorage:', e2);
    }
  }
}

export function saveStoredReceivesLocalOnly(receives: ReceiveRecord[]): void {
  persistReceivesToLocalStorage(receives);
}

export function getStoredReceives(): ReceiveRecord[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_RECEIVES);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    console.error('Error loading receives:', e);
    return [];
  }
}

export function saveStoredReceives(receives: ReceiveRecord[]): void {
  persistReceivesToLocalStorage(receives);
  try {
    apiFetch('/api/receives', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receives }),
    }).catch(err => {
      console.warn('Could not sync receives to server:', err);
    });
  } catch (_) {}
}

export async function fetchDatabaseReceivesFromServer(): Promise<ReceiveRecord[] | null> {
  try {
    const res = await apiFetch('/api/receives');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.receives)) {
      persistReceivesToLocalStorage(data.receives);
      return data.receives;
    }
    return null;
  } catch (_) {
    return null;
  }
}

export async function addReceiveOnServer(
  receive: Partial<ReceiveRecord>
): Promise<{ success: boolean; receive?: ReceiveRecord; receives?: ReceiveRecord[]; warning?: string; error?: string }> {
  try {
    const res = await apiFetch('/api/receives/add', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ receive }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      if (Array.isArray(data.receives)) {
        persistReceivesToLocalStorage(data.receives);
      }
      return data;
    }
    return { success: false, error: data.error || 'Failed to add receive record' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error adding receive' };
  }
}

export async function updateSingleReceiveOnServer(
  id: string,
  updates: Partial<ReceiveRecord>,
  expectedVersion?: number
): Promise<{ success: boolean; receive?: ReceiveRecord; latestRecord?: ReceiveRecord; status?: number; error?: string }> {
  try {
    const res = await apiFetch('/api/receives/update-single', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, updates, expectedVersion }),
    });
    const data = await res.json().catch(() => ({}));
    return {
      success: Boolean(res.ok && data.success),
      receive: data.receive,
      latestRecord: data.latestRecord,
      status: res.status,
      error: data.error,
    };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error updating receive' };
  }
}

export async function bulkDeleteReceivesOnServer(ids: string[]): Promise<ReceiveRecord[] | null> {
  try {
    const res = await apiFetch('/api/receives/bulk-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.receives)) {
      persistReceivesToLocalStorage(data.receives);
      return data.receives;
    }
    return null;
  } catch (err) {
    console.error('Failed to bulk delete receives on server:', err);
    return null;
  }
}

export async function bulkUpdateReceivesOnServer(
  ids: string[],
  updates: Partial<ReceiveRecord>
): Promise<{ success: boolean; receives?: ReceiveRecord[]; updatedCount?: number; error?: string }> {
  try {
    const res = await apiFetch('/api/receives/bulk-update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids, updates }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.receives)) {
      persistReceivesToLocalStorage(data.receives);
      return data;
    }
    return { success: false, error: data.error || 'Failed to bulk update receives' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error bulk updating receives' };
  }
}

export function getStoredUploadTransactions(): UploadTransaction[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_UPLOAD_TX);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoredUploadTransactionsLocalOnly(transactions: UploadTransaction[]): void {
  try {
    localStorage.setItem(STORAGE_KEY_UPLOAD_TX, JSON.stringify(transactions));
  } catch (e) {
    console.warn('Error saving upload transactions to localStorage:', e);
  }
}

export async function fetchUploadTransactionsFromServer(): Promise<UploadTransaction[] | null> {
  try {
    const res = await apiFetch('/api/receives/upload-transactions');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success && Array.isArray(data.transactions)) {
      saveStoredUploadTransactionsLocalOnly(data.transactions);
      return data.transactions;
    }
    return null;
  } catch {
    return null;
  }
}

export interface BulkUploadStockRequest {
  rows: unknown[];
  deliveryIssues?: unknown[];
  fileName?: string;
  uploadType?: UploadTransactionType;
  sourceRowCount?: number;
  autoLinkMatchedDeliveries?: boolean;
  syncDeliveryDatesFromMatched?: boolean;
  notes?: string;
}

export interface BulkUploadStockResponse {
  success: boolean;
  addedCount?: number;
  mergedCount?: number;
  rejectedCount?: number;
  rejected?: { rowIndex: number; batch: string; reason: string }[];
  autoLinkedCount?: number;
  autoLinkedKg?: number;
  createdDeliveriesCount?: number;
  updatedDeliveriesCount?: number;
  matchedBatches?: string[];
  receives?: ReceiveRecord[];
  records?: DeliveryRecord[];
  transaction?: UploadTransaction;
  transactions?: UploadTransaction[];
  error?: string;
}

export async function bulkUploadStockOnServer(
  payload: BulkUploadStockRequest
): Promise<BulkUploadStockResponse> {
  try {
    const endpoint =
      payload.uploadType === 'opening-stock'
        ? '/api/receives/import-opening-stock'
        : '/api/receives/bulk-upload';
    const res = await apiFetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      if (Array.isArray(data.receives)) {
        persistReceivesToLocalStorage(data.receives);
      }
      if (Array.isArray(data.records)) {
        saveStoredRecordsLocalOnly(data.records);
      }
      if (Array.isArray(data.transactions)) {
        saveStoredUploadTransactionsLocalOnly(data.transactions);
      }
      return data;
    }
    return { success: false, error: data.error || 'Failed to upload stock rows' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error uploading stock rows' };
  }
}

export async function importOpeningStockOnServer(rows: unknown[]): Promise<BulkUploadStockResponse> {
  return bulkUploadStockOnServer({
    rows,
    uploadType: 'opening-stock',
    autoLinkMatchedDeliveries: true,
    syncDeliveryDatesFromMatched: true,
  });
}

export interface PublicStockSummary {
  enabled: boolean;
  asOfDate?: string;
  closingKg?: number;
  rolls?: number;
  batches?: number;
}

export async function fetchPublicStockSummaryFromServer(): Promise<PublicStockSummary | null> {
  try {
    const res = await fetch('/api/stock/public-summary');
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success) {
      return {
        enabled: Boolean(data.enabled),
        asOfDate: data.asOfDate,
        closingKg: typeof data.closingKg === 'number' ? data.closingKg : undefined,
        rolls: typeof data.rolls === 'number' ? data.rolls : undefined,
        batches: typeof data.batches === 'number' ? data.batches : undefined,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function resetReceivesOnServer(): Promise<boolean> {
  try {
    const res = await apiFetch('/api/receives/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (data && data.success) {
      persistReceivesToLocalStorage([]);
      return true;
    }
    return false;
  } catch (err) {
    console.error('Failed to reset receives on server:', err);
    return false;
  }
}

// ============================================================================
// ADMIN AUDIT LOG & BACKUP / RESTORE API HELPERS
// ============================================================================

export interface AuditEventRecord {
  id: string;
  timestamp: string;
  actor: string;
  actorRole: 'admin' | 'editor' | 'public';
  action: string;
  entityType: 'delivery' | 'receive' | 'settings' | 'users' | 'manpower' | 'auth' | 'backup';
  entityId?: string;
  summary: string;
  ip?: string;
}

export interface BackupSnapshotInfo {
  date: string;
  files: string[];
  totalBytes: number;
}

export async function fetchAuditLogFromServer(filters?: {
  entityType?: string;
  actor?: string;
  startDate?: string;
  endDate?: string;
  q?: string;
  limit?: number;
}): Promise<{ success: boolean; events?: AuditEventRecord[]; error?: string }> {
  try {
    const params = new URLSearchParams();
    if (filters?.entityType && filters.entityType !== 'all') params.set('entityType', filters.entityType);
    if (filters?.actor?.trim()) params.set('actor', filters.actor.trim());
    if (filters?.startDate) params.set('startDate', filters.startDate);
    if (filters?.endDate) params.set('endDate', filters.endDate);
    if (filters?.q?.trim()) params.set('q', filters.q.trim());
    if (filters?.limit) params.set('limit', String(filters.limit));

    const qs = params.toString();
    const res = await apiFetch(`/api/audit${qs ? `?${qs}` : ''}`);
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.events)) {
      return { success: true, events: data.events };
    }
    return { success: false, error: data.error || 'Failed to load audit log.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error loading audit log.' };
  }
}

export async function fetchBackupsListFromServer(): Promise<{
  success: boolean;
  backups?: BackupSnapshotInfo[];
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/backups');
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success && Array.isArray(data.backups)) {
      return { success: true, backups: data.backups };
    }
    return { success: false, error: data.error || 'Failed to list server backups.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error loading backups.' };
  }
}

export async function createBackupSnapshotOnServer(): Promise<{
  success: boolean;
  date?: string;
  backups?: BackupSnapshotInfo[];
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/backups/create', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      return {
        success: true,
        date: data.date,
        backups: Array.isArray(data.backups) ? data.backups : undefined,
      };
    }
    return { success: false, error: data.error || 'Failed to create snapshot.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error creating snapshot.' };
  }
}

export async function downloadBackupZipFromServer(): Promise<{ success: boolean; error?: string }> {
  try {
    const res = await apiFetch('/api/backups/download');
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { success: false, error: data.error || 'Failed to download backup ZIP.' };
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tpl-backup-${formatDateToYYYYMMDD(new Date())}.zip`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return { success: true };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error downloading backup ZIP.' };
  }
}

export async function restoreBackupFromDateOnServer(date: string): Promise<{
  success: boolean;
  restoredFiles?: string[];
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      return { success: true, restoredFiles: data.restoredFiles || [] };
    }
    return { success: false, error: data.error || 'Failed to restore snapshot.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error restoring snapshot.' };
  }
}

export async function restoreBackupFromZipBase64OnServer(zipBase64: string): Promise<{
  success: boolean;
  restoredFiles?: string[];
  error?: string;
}> {
  try {
    const res = await apiFetch('/api/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zipBase64 }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      return { success: true, restoredFiles: data.restoredFiles || [] };
    }
    return { success: false, error: data.error || 'Failed to restore from ZIP archive.' };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Network error restoring ZIP backup.' };
  }
}
