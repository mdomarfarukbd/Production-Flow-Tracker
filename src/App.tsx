/**
 * Talisman Performance Limited (TPL) — Greige Fabric Lifecycle & Delivery Management System
 * Corporate Color: #04342c
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { DeliveryRecord, ReceiveRecord, UploadTransaction, UserRole, AppSettings, UserAccount, DateFilter, ManpowerActivity } from './types';
import {
  AuthSessionUser,
  getStoredRecords,
  saveStoredRecords,
  saveStoredRecordsLocalOnly,
  getStoredReceives,
  saveStoredReceivesLocalOnly,
  fetchDatabaseReceivesFromServer,
  addReceiveOnServer,
  updateSingleReceiveOnServer,
  bulkDeleteReceivesOnServer,
  bulkUpdateReceivesOnServer,
  getStoredUploadTransactions,
  saveStoredUploadTransactionsLocalOnly,
  fetchUploadTransactionsFromServer,
  bulkUploadStockOnServer,
  BulkUploadStockRequest,
  BulkUploadStockResponse,
  fetchPublicStockSummaryFromServer,
  PublicStockSummary,
  getStoredSettings,
  saveStoredSettings,
  getStoredUsers,
  saveStoredUsers,
  getStoredManpowerActivities,
  saveStoredManpowerActivities,
  fetchDatabaseRecordsFromServer,
  fetchDatabaseSettingsFromServer,
  fetchDatabaseUsersFromServer,
  fetchDatabaseManpowerFromServer,
  fetchCurrentUserFromServer,
  logoutOnServer,
  addDeliveryRecordOnServer,
  bulkDeleteRecordsOnServer,
  bulkDeliverRecordsOnServer,
  bulkUpdateRecordsOnServer,
  loadDemoDatasetFromServer,
  updateSingleRecordOnServer,
  getDefault7DayRange,
  formatDateToLocalISO,
  formatDateToYYYYMMDD,
  formatCurrentDateTime,
} from './services/storage';
import { setUnauthorizedHandler } from './services/apiClient';
import { Header } from './components/Header';
import { PublicDashboard } from './components/PublicDashboard';
import { AuthenticatedWorkspace } from './components/AuthenticatedWorkspace';
import { NewEntryModal } from './components/NewEntryModal';
import type { ReceiveFormPayload } from './components/ReceiveEntryModal';
import { DailyReportModal } from './components/DailyReportModal';
import { LoginModal } from './components/LoginModal';
import { ForcePasswordChangeModal } from './components/ForcePasswordChangeModal';
import { DeleteConfirmModal } from './components/DeleteConfirmModal';
import { AdminPanelModal, AdminSection } from './components/AdminPanelModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LiveBillboardView } from './components/LiveBillboardView';
import { PlImportModal } from './components/PlImportModal';
import { IncomingPlImportItem, parseIncomingPlParams } from './services/plIntegration';
import { detectLiveRecordChanges, LiveChangeDiff } from './services/liveUpdateTracker';

export default function App() {
  // Authoritative session resolved strictly from server (/api/login & /api/me). Client never trusts stored roles.
  const [sessionUser, setSessionUser] = useState<AuthSessionUser | null>(null);
  const currentRole: UserRole | null = sessionUser ? sessionUser.role : null;
  const currentUser: string = sessionUser ? (sessionUser.fullName || sessionUser.username) : 'Public';

  // App Settings (Header presentation & Logo placement)
  const [settings, setSettings] = useState<AppSettings>(() => {
    return getStoredSettings();
  });

  // Users List (Admin user management - loaded from server for Admins)
  const [users, setUsers] = useState<UserAccount[]>(() => {
    return getStoredUsers();
  });

  // Business records (Deliveries)
  const [records, setRecords] = useState<DeliveryRecord[]>(() => {
    return getStoredRecords();
  });

  // Receive records (Phase 1+ sync-loop integration, Admin-only fetch)
  const [receives, setReceives] = useState<ReceiveRecord[]>(() => {
    return getStoredReceives();
  });
  const [uploadTransactions, setUploadTransactions] = useState<UploadTransaction[]>(() => {
    return getStoredUploadTransactions();
  });
  const [receivesLoading, setReceivesLoading] = useState<boolean>(false);
  const [publicStockSummary, setPublicStockSummary] = useState<PublicStockSummary | null>(null);

  // Manpower Activities (Admin-only)
  const [manpowerActivities, setManpowerActivities] = useState<ManpowerActivity[]>(() => {
    return getStoredManpowerActivities();
  });

  // Admin Panel active section switcher
  const [adminPanelSection, setAdminPanelSection] = useState<AdminSection>('branding');

  // Guard against overwriting local user commands (deliveries, edits, deletes) with stale server polls
  const lastLocalMutationTimeRef = useRef<number>(0);
  const currentRoleRef = useRef<UserRole | null>(currentRole);
  currentRoleRef.current = currentRole;
  const receivesCountRef = useRef<number>(receives.length);
  receivesCountRef.current = receives.length;
  const recordsRef = useRef<DeliveryRecord[]>(records);
  recordsRef.current = records;

  // Live Billboard & Live Sync Tracking State
  const [isBillboardOpen, setIsBillboardOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const sp = new URLSearchParams(window.location.search);
    return sp.get('view') === 'billboard' || window.location.hash.toLowerCase() === '#billboard';
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('');
  const [isSyncingNow, setIsSyncingNow] = useState<boolean>(false);
  const [liveDiff, setLiveDiff] = useState<LiveChangeDiff | null>(null);
  const prevSyncRecordsRef = useRef<DeliveryRecord[] | null>(null);
  const prevSyncStockRef = useRef<PublicStockSummary | null>(null);
  const liveDiffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Incoming PL Tracker handoff draft (auto-grab from URL params or PlImportModal)
  const [pendingPlDraft, setPendingPlDraft] = useState<IncomingPlImportItem | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const fromUrl = parseIncomingPlParams(window.location.search, window.location.hash);
      if (fromUrl) {
        sessionStorage.setItem('tpl_pending_pl_draft', JSON.stringify(fromUrl));
        return fromUrl;
      }
      const saved = sessionStorage.getItem('tpl_pending_pl_draft');
      return saved ? (JSON.parse(saved) as IncomingPlImportItem) : null;
    } catch {
      return null;
    }
  });
  const [activePlDraft, setActivePlDraft] = useState<IncomingPlImportItem | null>(null);

  // Date filter (Default: Last 7 calendar days including today)
  const [dateFilter, setDateFilter] = useState<DateFilter>(() => {
    const range = getDefault7DayRange();
    return {
      startDate: range.startDate,
      endDate: range.endDate,
      isFiltered: true,
    };
  });

  // Logout helper (revokes server token + clears triple-layer token storage)
  const handleLogout = useCallback(async () => {
    await logoutOnServer();
    setSessionUser(null);
    setReceives([]);
    setUploadTransactions([]);
    setEditRecord(null);
    setIsAdminPanelOpen(false);
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    const range = getDefault7DayRange();
    setDateFilter({
      startDate: range.startDate,
      endDate: range.endDate,
      isFiltered: true,
    });
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setSessionUser(null);
      setReceives([]);
      setUploadTransactions([]);
      setIsAdminPanelOpen(false);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Verify session with server on mount (restores mobile camera-reload sessions via token/cookie)
  useEffect(() => {
    let active = true;
    fetchCurrentUserFromServer().then(user => {
      if (!active) return;
      if (user) {
        setSessionUser(user);
      } else {
        setSessionUser(null);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  // Synchronize with server database & listen for storage events across tabs
  const syncWithDatabase = useCallback(async (force = false) => {
    if (!force && Date.now() - lastLocalMutationTimeRef.current < 15000) {
      return;
    }

    setIsSyncingNow(true);
    try {
      const serverRecords = await fetchDatabaseRecordsFromServer();
      let latestRecords: DeliveryRecord[] | null = null;
      if (Array.isArray(serverRecords)) {
        const localMap = new Map<string, DeliveryRecord>(
          recordsRef.current.map(r => [r.id, r])
        );
        const merged = serverRecords.map(sr => {
          const local = localMap.get(sr.id);
          if (local && local.status === 'Delivered' && sr.status === 'Pending') {
            return local;
          }
          return sr;
        });
        latestRecords = merged;
        recordsRef.current = merged;
        setRecords(merged);
      }

      const serverSettings = await fetchDatabaseSettingsFromServer();
      if (serverSettings) {
        setSettings(prev => ({
          ...serverSettings,
          customLogo1: serverSettings.customLogo1 || prev.customLogo1,
          customLogo2: serverSettings.customLogo2 || prev.customLogo2,
          companyName: serverSettings.companyName || prev.companyName || 'TPL',
        }));
      }

      let nextPublicStock: PublicStockSummary = { enabled: false };
      if (serverSettings?.showStockOnPublic) {
        nextPublicStock = (await fetchPublicStockSummaryFromServer()) || { enabled: false };
        setPublicStockSummary(nextPublicStock);
      } else {
        setPublicStockSummary({ enabled: false });
      }

      if (latestRecords) {
        if (prevSyncRecordsRef.current) {
          const diff = detectLiveRecordChanges(
            prevSyncRecordsRef.current,
            latestRecords,
            prevSyncStockRef.current,
            nextPublicStock
          );
          if (diff.hasAnyChange) {
            setLiveDiff(diff);
            if (liveDiffTimerRef.current) clearTimeout(liveDiffTimerRef.current);
            liveDiffTimerRef.current = setTimeout(() => {
              setLiveDiff(null);
            }, 1800);
          }
        }
        prevSyncRecordsRef.current = latestRecords;
        prevSyncStockRef.current = nextPublicStock;
      }

      setLastSyncedAt(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );

      // Only Admins have permission to read Users, Receives, Upload Transactions, and Manpower endpoints
      if (currentRoleRef.current === 'admin') {
        if (receivesCountRef.current === 0) setReceivesLoading(true);
        try {
          const [serverUsers, serverReceives, serverUploadTx, serverManpower] = await Promise.all([
            fetchDatabaseUsersFromServer(),
            fetchDatabaseReceivesFromServer(),
            fetchUploadTransactionsFromServer(),
            fetchDatabaseManpowerFromServer(),
          ]);

          if (serverUsers) setUsers(serverUsers);
          if (Array.isArray(serverReceives)) setReceives(serverReceives);
          if (Array.isArray(serverUploadTx)) setUploadTransactions(serverUploadTx);
          if (serverManpower && serverManpower.length > 0) setManpowerActivities(serverManpower);
        } finally {
          setReceivesLoading(false);
        }
      }
    } catch (e) {
      console.warn('Sync attempt failed:', e);
    } finally {
      setIsSyncingNow(false);
    }
  }, []);

  // Immediately pull admin resources when logging in as Admin
  useEffect(() => {
    if (currentRole === 'admin' && !sessionUser?.mustChangePassword) {
      syncWithDatabase();
    }
  }, [currentRole, sessionUser?.mustChangePassword, syncWithDatabase]);

  useEffect(() => {
    syncWithDatabase();

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'tpl_greige_delivery_records_v4' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setRecords(parsed);
        } catch (_) {}
      }
      if (e.key === 'tpl_greige_app_settings_v3' && e.newValue) {
        try {
          setSettings(JSON.parse(e.newValue));
        } catch (_) {}
      }
      if (e.key === 'tpl_greige_users_v3' && e.newValue) {
        try {
          setUsers(JSON.parse(e.newValue));
        } catch (_) {}
      }
      if (e.key === 'tpl_greige_manpower_activities_v1' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setManpowerActivities(parsed);
        } catch (_) {}
      }
      if (e.key === 'tpl_greige_receive_records_v1' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setReceives(parsed);
        } catch (_) {}
      }
      if (e.key === 'tpl_greige_upload_transactions_v1' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setUploadTransactions(parsed);
        } catch (_) {}
      }
    };

    window.addEventListener('storage', handleStorageChange);

    const handleFocus = () => {
      syncWithDatabase();
    };
    window.addEventListener('focus', handleFocus);

    const intervalMs = isBillboardOpen ? 5000 : 15000;
    const interval = setInterval(() => {
      syncWithDatabase(isBillboardOpen);
    }, intervalMs);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', handleFocus);
      clearInterval(interval);
    };
  }, [syncWithDatabase, isBillboardOpen]);

  // Global Keyboard Shortcut: Ctrl+Alt+M (or Cmd+Option+M) opens hidden Manpower Management (Admin only)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (currentRoleRef.current !== 'admin') return;
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      const isM = e.key === 'm' || e.key === 'M' || e.code === 'KeyM';
      const isCtrlAltM = (e.ctrlKey || e.metaKey) && e.altKey && isM;
      if (isCtrlAltM) {
        e.preventDefault();
        setAdminPanelSection('manpower');
        setIsAdminPanelOpen(true);
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  // Modals state
  const [isLoginOpen, setIsLoginOpen] = useState(false);
  const [isNewEntryOpen, setIsNewEntryOpen] = useState(false);
  const [isPlImportOpen, setIsPlImportOpen] = useState(false);
  const [editRecord, setEditRecord] = useState<DeliveryRecord | null>(null);
  const [isDailyReportOpen, setIsDailyReportOpen] = useState(false);
  const [isAdminPanelOpen, setIsAdminPanelOpen] = useState(false);
  const [recordToDelete, setRecordToDelete] = useState<DeliveryRecord | null>(null);

  // Auto-consume incoming PL Tracker query parameters once user is signed in
  useEffect(() => {
    if (!pendingPlDraft) return;
    if (currentRole && !sessionUser?.mustChangePassword) {
      setEditRecord(null);
      setActivePlDraft(pendingPlDraft);
      setIsNewEntryOpen(true);
      setPendingPlDraft(null);
      try {
        sessionStorage.removeItem('tpl_pending_pl_draft');
      } catch {}
      if (typeof window !== 'undefined' && window.location.search) {
        window.history.replaceState(null, '', window.location.pathname + window.location.hash);
      }
    }
  }, [pendingPlDraft, currentRole, sessionUser?.mustChangePassword]);

  // Settings update handler (Admin only)
  const handleUpdateSettings = (newSettings: AppSettings) => {
    setSettings(newSettings);
    saveStoredSettings(newSettings);
    if (!newSettings.showStockOnPublic) {
      setPublicStockSummary({ enabled: false });
    }
  };

  // Holiday short comment update handler
  const handleUpdateHoliday = (date: string, comment: string | null) => {
    const updatedHolidays = { ...(settings.holidays || {}) };
    if (!comment || !comment.trim()) {
      delete updatedHolidays[date];
    } else {
      updatedHolidays[date] = comment.trim();
    }
    handleUpdateSettings({
      ...settings,
      holidays: updatedHolidays,
    });
  };

  // Users update handler (server hashes any new passwords)
  const handleUpdateUsers = async (newUsers: UserAccount[]) => {
    const res = await saveStoredUsers(newUsers);
    if (res.success && res.users) {
      setUsers(res.users);
    } else if (!res.success) {
      alert(res.error || 'Failed to update users.');
      const fresh = await fetchDatabaseUsersFromServer();
      if (fresh) setUsers(fresh);
    } else {
      setUsers(newUsers);
    }
  };

  // Add / Edit record handler - Uses per-record atomic APIs with version conflict protection
  const handleSaveRecord = async (recordToSave: DeliveryRecord) => {
    const existing = records.find(r => r.id === recordToSave.id);
    lastLocalMutationTimeRef.current = Date.now();

    if (existing) {
      const updates: Partial<DeliveryRecord> = {
        orderType: recordToSave.orderType,
        grade: recordToSave.grade,
        development: recordToSave.development,
        batch: recordToSave.batch,
        customerName: recordToSave.customerName,
        salesOrder: recordToSave.salesOrder,
        rollQty: recordToSave.rollQty,
        kgQty: recordToSave.kgQty,
        priority: recordToSave.priority,
        color: recordToSave.color,
        remarks: recordToSave.remarks,
        receivedAt: recordToSave.receivedAt,
        receivedBy: recordToSave.receivedBy,
        status: recordToSave.status,
        deliveredAt: recordToSave.deliveredAt,
        deliveredBy: recordToSave.deliveredBy,
        shortQty: recordToSave.shortQty,
        requisitionImage: recordToSave.requisitionImage,
        requisitionImageMimeType: recordToSave.requisitionImageMimeType,
        ...(currentRole === 'admin'
          ? { linkedReceives: recordToSave.linkedReceives ?? [] }
          : {}),
      };

      const optimistic: DeliveryRecord = {
        ...existing,
        ...updates,
        createdAt: existing.createdAt,
        isCancelled: existing.isCancelled,
      };

      const nextList = records.map(r => (r.id === recordToSave.id ? optimistic : r));
      setRecords(nextList);
      saveStoredRecordsLocalOnly(nextList);
      setEditRecord(null);

      const res = await updateSingleRecordOnServer(recordToSave.id, updates, existing.version);
      if (res.success && res.record) {
        const reconciled = nextList.map(r => (r.id === res.record!.id ? res.record! : r));
        setRecords(reconciled);
        saveStoredRecordsLocalOnly(reconciled);
      } else if (res.status === 409 && res.latestRecord) {
        const reconciled = records.map(r => (r.id === res.latestRecord!.id ? res.latestRecord! : r));
        setRecords(reconciled);
        saveStoredRecordsLocalOnly(reconciled);
        alert(res.error || 'Conflict detected: another user updated this batch. Loaded the latest server version.');
      } else if (!res.success && res.error) {
        alert(res.error);
      }
    } else {
      const safeRecord: DeliveryRecord = {
        ...recordToSave,
        createdAt: recordToSave.createdAt || formatCurrentDateTime(),
        isCancelled: false,
      };

      const nextList = [safeRecord, ...records];
      setRecords(nextList);
      saveStoredRecordsLocalOnly(nextList);
      setEditRecord(null);

      const res = await addDeliveryRecordOnServer(safeRecord);
      if (res.success && res.record) {
        const reconciled = nextList.map(r => (r.id === safeRecord.id ? res.record! : r));
        setRecords(reconciled);
        saveStoredRecordsLocalOnly(reconciled);
      } else if (!res.success) {
        setRecords(records);
        saveStoredRecordsLocalOnly(records);
        alert(res.error || 'Failed to save new record on server.');
      }
    }
  };

  // 1-Click Status toggle (Delivered <-> Pending) via atomic per-record endpoint
  const handleToggleStatus = async (rec: DeliveryRecord) => {
    if (rec.isCancelled && rec.status !== 'Delivered') {
      alert(`Batch "${rec.batch}" is currently CANCELLED by an Admin. It cannot be delivered until an Admin reactivates it in the Admin Menu.`);
      return;
    }
    const nowTime = formatCurrentDateTime();
    const isNowDelivered = rec.status !== 'Delivered';
    lastLocalMutationTimeRef.current = Date.now();

    const nextStatus = isNowDelivered ? ('Delivered' as const) : ('Pending' as const);
    const nextDeliveredAt = isNowDelivered ? nowTime : null;
    const nextDeliveredBy = isNowDelivered ? currentUser : null;

    const updated = records.map(r =>
      r.id === rec.id
        ? { ...r, status: nextStatus, deliveredAt: nextDeliveredAt, deliveredBy: nextDeliveredBy }
        : r
    );

    setRecords(updated);
    saveStoredRecordsLocalOnly(updated);

    const res = await updateSingleRecordOnServer(
      rec.id,
      {
        status: nextStatus,
        deliveredAt: nextDeliveredAt,
        deliveredBy: nextDeliveredBy,
      },
      rec.version
    );

    if (res.success && res.record) {
      const synced = updated.map(r => (r.id === res.record!.id ? res.record! : r));
      setRecords(synced);
      saveStoredRecordsLocalOnly(synced);
    } else if (res.status === 409 && res.latestRecord) {
      const synced = records.map(r => (r.id === res.latestRecord!.id ? res.latestRecord! : r));
      setRecords(synced);
      saveStoredRecordsLocalOnly(synced);
      alert(res.error || 'Conflict: batch was modified concurrently. Showing latest state.');
    } else if (!res.success && res.error) {
      setRecords(records);
      saveStoredRecordsLocalOnly(records);
      alert(res.error);
    }
  };

  // Admin cancel / reactivate batch handler via per-record atomic update
  const handleToggleCancelBatch = async (recordId: string, cancel: boolean, reason?: string) => {
    if (currentRole !== 'admin') {
      alert('Unauthorized: Only Admin users can cancel or reactivate batches.');
      return;
    }
    const existing = records.find(r => r.id === recordId);
    const nowTime = formatCurrentDateTime();
    lastLocalMutationTimeRef.current = Date.now();
    const updates: Partial<DeliveryRecord> = {
      isCancelled: cancel,
      cancelledAt: cancel ? nowTime : undefined,
      cancelledBy: cancel ? currentUser : undefined,
      cancelReason: cancel ? (reason || 'Cancelled by Admin') : undefined,
    };

    const updated = records.map(r => (r.id === recordId ? { ...r, ...updates } : r));
    setRecords(updated);
    saveStoredRecordsLocalOnly(updated);

    const res = await updateSingleRecordOnServer(recordId, updates, existing?.version);
    if (res.success && res.record) {
      const synced = updated.map(r => (r.id === res.record!.id ? res.record! : r));
      setRecords(synced);
      saveStoredRecordsLocalOnly(synced);
    } else if (!res.success && res.error) {
      alert(res.error);
    }
  };

  // Delete record (Admin only)
  const handleConfirmDelete = async () => {
    if (!recordToDelete || currentRole !== 'admin') return;
    const idToDelete = recordToDelete.id;
    lastLocalMutationTimeRef.current = Date.now();

    const updated = records.filter(r => r.id !== idToDelete);
    setRecords(updated);
    saveStoredRecordsLocalOnly(updated);
    setRecordToDelete(null);

    const serverRemaining = await bulkDeleteRecordsOnServer([idToDelete]);
    if (serverRemaining) setRecords(serverRemaining);
  };

  // Bulk delete records (Admin only)
  const handleBulkDeleteRecords = async (recordIds: string[]) => {
    if (currentRole !== 'admin') return;
    lastLocalMutationTimeRef.current = Date.now();

    const toDelete = new Set(recordIds);
    const updated = records.filter(r => !toDelete.has(r.id));
    setRecords(updated);
    saveStoredRecordsLocalOnly(updated);

    const serverRemaining = await bulkDeleteRecordsOnServer(recordIds);
    if (serverRemaining) setRecords(serverRemaining);
  };

  // Load clean realistic demo records & receives (Admin tool)
  const handleLoadDemoRecords = async () => {
    lastLocalMutationTimeRef.current = Date.now();
    const dataset = await loadDemoDatasetFromServer();
    if (dataset) {
      setRecords(dataset.records);
      if (Array.isArray(dataset.receives)) {
        setReceives(dataset.receives);
      }
    }
  };

  // Bulk deliver records via atomic /api/records/bulk-deliver
  const handleBulkDeliverRecords = async (recordIds: string[]) => {
    lastLocalMutationTimeRef.current = Date.now();
    const res = await bulkDeliverRecordsOnServer(recordIds);
    if (res.success && Array.isArray(res.records)) {
      setRecords(res.records);
      if (res.skippedCancelledCount && res.skippedCancelledCount > 0) {
        alert(
          `${res.skippedCancelledCount} cancelled ${
            res.skippedCancelledCount === 1 ? 'batch was' : 'batches were'
          } skipped because cancelled batches cannot be delivered until reactivated.`
        );
      }
    } else if (!res.success) {
      alert(res.error || 'Failed to bulk deliver batches.');
    }
  };

  // Import full JSON records (Admin SQL / JSON import)
  const handleImportRecords = (newRecords: DeliveryRecord[]) => {
    lastLocalMutationTimeRef.current = Date.now();
    setRecords(newRecords);
    saveStoredRecords(newRecords);
  };

  // Bulk add records (Admin bulk tool)
  const handleBulkAddRecords = async (newRecords: DeliveryRecord[]) => {
    lastLocalMutationTimeRef.current = Date.now();
    const updated = [...newRecords, ...records];
    setRecords(updated);
    saveStoredRecords(updated);
  };

  // Bulk update records via atomic /api/records/bulk-update
  const handleBulkUpdateRecords = async (updatedList: DeliveryRecord[]) => {
    lastLocalMutationTimeRef.current = Date.now();
    const map = new Map(updatedList.map(r => [r.id, r]));
    const updated = records.map(r => (map.has(r.id) ? map.get(r.id)! : r));
    setRecords(updated);
    saveStoredRecordsLocalOnly(updated);

    const items = updatedList.map(r => ({
      id: r.id,
      updates: {
        orderType: r.grade === 'Sample' ? 'Sample' : r.grade ? 'Bulk' : r.orderType,
        grade: r.grade,
        development: r.development,
        customerName: r.customerName,
        salesOrder: r.salesOrder,
        rollQty: r.rollQty,
        kgQty: r.kgQty,
        priority: r.priority,
        color: r.color,
        remarks: r.remarks,
        receivedAt: r.receivedAt,
        status: r.status,
        deliveredAt: r.deliveredAt,
        deliveredBy: r.deliveredBy,
      },
    }));

    const res = await bulkUpdateRecordsOnServer(items);
    if (res.success && Array.isArray(res.records)) {
      setRecords(res.records);
    } else if (!res.success) {
      alert(res.error || 'Failed to persist bulk updates on server.');
    }
  };

  // Admin-only Receiving CRUD Handlers
  const handleAddReceive = async (payload: ReceiveFormPayload) => {
    if (currentRole !== 'admin') {
      return { success: false, error: 'Unauthorized: Admin role required.' };
    }
    lastLocalMutationTimeRef.current = Date.now();
    const res = await addReceiveOnServer(payload);
    if (res.success && Array.isArray(res.receives)) {
      setReceives(res.receives);
      saveStoredReceivesLocalOnly(res.receives);
    }
    return { success: res.success, warning: res.warning, error: res.error };
  };

  const handleUpdateReceive = async (
    id: string,
    updates: Partial<ReceiveRecord>,
    expectedVersion?: number
  ) => {
    if (currentRole !== 'admin') {
      return { success: false, error: 'Unauthorized: Admin role required.' };
    }
    lastLocalMutationTimeRef.current = Date.now();
    const res = await updateSingleReceiveOnServer(id, updates, expectedVersion);
    if (res.success && res.receive) {
      setReceives(prev => {
        const next = prev.map(r => (r.id === res.receive!.id ? res.receive! : r));
        saveStoredReceivesLocalOnly(next);
        return next;
      });
      return { success: true };
    }
    if (res.status === 409 && res.latestRecord) {
      setReceives(prev => {
        const next = prev.map(r => (r.id === res.latestRecord!.id ? res.latestRecord! : r));
        saveStoredReceivesLocalOnly(next);
        return next;
      });
      return {
        success: false,
        error: res.error || 'Conflict detected: another session modified this receive row. Loaded latest version.',
      };
    }
    return { success: false, error: res.error || 'Failed to update receive record.' };
  };

  const handleBulkDeleteReceives = async (ids: string[]) => {
    if (currentRole !== 'admin' || ids.length === 0) return false;
    lastLocalMutationTimeRef.current = Date.now();
    const remaining = await bulkDeleteReceivesOnServer(ids);
    if (Array.isArray(remaining)) {
      setReceives(remaining);
      saveStoredReceivesLocalOnly(remaining);
      return true;
    }
    return false;
  };

  const handleBulkUpdateReceives = async (
    patches: { ids: string[]; updates: Partial<ReceiveRecord> }[]
  ) => {
    if (currentRole !== 'admin' || patches.length === 0) {
      return { success: false, error: 'Unauthorized or empty selection.' };
    }
    lastLocalMutationTimeRef.current = Date.now();
    let totalUpdated = 0;
    let latestList = receives;

    for (const patch of patches) {
      if (patch.ids.length === 0) continue;
      const res = await bulkUpdateReceivesOnServer(patch.ids, patch.updates);
      if (!res.success) {
        return { success: false, error: res.error || 'Failed to bulk update receive rows.' };
      }
      totalUpdated += res.updatedCount ?? patch.ids.length;
      if (Array.isArray(res.receives)) {
        latestList = res.receives;
      }
    }

    setReceives(latestList);
    saveStoredReceivesLocalOnly(latestList);
    return { success: true, updatedCount: totalUpdated };
  };

  const handleBulkUploadStock = async (
    payload: BulkUploadStockRequest
  ): Promise<BulkUploadStockResponse> => {
    if (currentRole !== 'admin') {
      return { success: false, error: 'Unauthorized: Admin role required.' };
    }
    lastLocalMutationTimeRef.current = Date.now();
    const res = await bulkUploadStockOnServer(payload);
    if (res.success) {
      if (Array.isArray(res.receives)) {
        setReceives(res.receives);
        saveStoredReceivesLocalOnly(res.receives);
      }
      if (Array.isArray(res.records)) {
        setRecords(res.records);
        saveStoredRecordsLocalOnly(res.records);
      }
      if (Array.isArray(res.transactions)) {
        setUploadTransactions(res.transactions);
        saveStoredUploadTransactionsLocalOnly(res.transactions);
      } else if (res.transaction) {
        setUploadTransactions(prev => {
          const next = [res.transaction!, ...prev.filter(t => t.id !== res.transaction!.id)];
          saveStoredUploadTransactionsLocalOnly(next);
          return next;
        });
      }
    }
    return res;
  };

  const handleImportOpeningStock = async (rows: unknown[]) => {
    return handleBulkUploadStock({
      rows,
      uploadType: 'opening-stock',
      autoLinkMatchedDeliveries: true,
      syncDeliveryDatesFromMatched: true,
    });
  };

  // Manpower activities update handler
  const handleUpdateManpowerActivities = (newActivities: ManpowerActivity[]) => {
    setManpowerActivities(newActivities);
    saveStoredManpowerActivities(newActivities);
  };

  const handleOpenAdminPanel = (section: AdminSection = 'branding') => {
    setAdminPanelSection(section);
    setIsAdminPanelOpen(true);
  };

  const getLogoForChoice = (choice: 'default' | 'logo1' | 'logo2') => {
    if (choice === 'logo1') return settings.customLogo1;
    if (choice === 'logo2') return settings.customLogo2;
    return undefined;
  };

  return (
    <div className="min-h-screen bg-slate-100 flex flex-col font-sans antialiased text-slate-800">
      <Header
        currentRole={currentRole}
        headerTheme={settings.headerTheme}
        logoPlacement={settings.logoPlacement}
        customLogoSrc={getLogoForChoice(settings.publicLogoChoice)}
        companyName={settings.companyName || 'TPL'}
        onOpenLogin={() => setIsLoginOpen(true)}
        onLogout={handleLogout}
        onOpenAdminPanel={currentRole === 'admin' ? () => handleOpenAdminPanel('branding') : undefined}
      />

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6">
        {currentRole ? (
          <AuthenticatedWorkspace
            currentRole={currentRole}
            currentUser={currentUser}
            companyName={settings.companyName || 'TPL'}
            onOpenAdminBranding={() => handleOpenAdminPanel('branding')}
            onUpdateCompanyName={(newName: string) => {
              const clean = newName.trim();
              handleUpdateSettings({ ...settings, companyName: clean || 'TPL' });
            }}
            records={records}
            receives={currentRole === 'admin' ? receives : []}
            uploadTransactions={currentRole === 'admin' ? uploadTransactions : []}
            receivesLoading={currentRole === 'admin' ? receivesLoading : false}
            dateFilter={dateFilter}
            onFilterChange={setDateFilter}
            onOpenNewEntry={() => {
              setEditRecord(null);
              setActivePlDraft(null);
              setIsNewEntryOpen(true);
            }}
            onOpenPlImport={() => setIsPlImportOpen(true)}
            onEditRecord={rec => {
              setEditRecord(rec);
              setActivePlDraft(null);
              setIsNewEntryOpen(true);
            }}
            onOpenDailyReport={() => setIsDailyReportOpen(true)}
            onRequestDelete={rec => setRecordToDelete(rec)}
            onBulkDeleteRecords={handleBulkDeleteRecords}
            onBulkDeliverRecords={handleBulkDeliverRecords}
            onBulkAddRecords={handleBulkAddRecords}
            onBulkUpdateRecords={handleBulkUpdateRecords}
            onToggleStatus={handleToggleStatus}
            onSaveRecord={handleSaveRecord}
            onToggleCancelBatch={handleToggleCancelBatch}
            onOpenAdminCancelled={() => handleOpenAdminPanel('cancelledBatches')}
            onOpenAdminHolidays={() => handleOpenAdminPanel('holidays')}
            holidaysCount={Object.keys(settings.holidays || {}).length}
            onAddReceive={handleAddReceive}
            onUpdateReceive={handleUpdateReceive}
            onBulkDeleteReceives={handleBulkDeleteReceives}
            onBulkUpdateReceives={handleBulkUpdateReceives}
            onImportOpeningStock={handleImportOpeningStock}
            onBulkUploadStock={handleBulkUploadStock}
          />
        ) : (
          <PublicDashboard
            records={records}
            dateFilter={dateFilter}
            onFilterChange={setDateFilter}
            sectionOrder={settings.dashboardSectionOrder}
            holidays={settings.holidays || {}}
            onUpdateHoliday={handleUpdateHoliday}
            isAdmin={currentRole === 'admin'}
            publicStockSummary={settings.showStockOnPublic ? publicStockSummary : null}
            onOpenBillboard={() => setIsBillboardOpen(true)}
            lastSyncedAt={lastSyncedAt}
            isRefreshing={isSyncingNow}
            onManualRefresh={() => syncWithDatabase(true)}
            externalLiveDiff={liveDiff}
          />
        )}
      </main>

      {isBillboardOpen && !currentRole && (
        <LiveBillboardView
          records={records}
          dateFilter={dateFilter}
          companyName={settings.companyName || 'TPL'}
          customLogoSrc={getLogoForChoice(settings.publicLogoChoice)}
          publicStockSummary={settings.showStockOnPublic ? publicStockSummary : null}
          lastSyncedAt={lastSyncedAt}
          isRefreshing={isSyncingNow}
          liveDiff={liveDiff}
          onManualRefresh={() => syncWithDatabase(true)}
          onExit={() => {
            setIsBillboardOpen(false);
            if (typeof window !== 'undefined' && window.location.hash.toLowerCase() === '#billboard') {
              window.history.replaceState(null, '', window.location.pathname + window.location.search);
            }
          }}
        />
      )}

      {/* Server-Authenticated Login Modal */}
      <LoginModal
        isOpen={isLoginOpen}
        onClose={() => setIsLoginOpen(false)}
        companyName={settings.companyName || 'TPL'}
        onLoginSuccess={(role, name, authUser) => {
          if (authUser) {
            setSessionUser(authUser);
          } else {
            setSessionUser({
              id: 'session',
              username: name || role,
              role,
              fullName: name || role,
            });
          }
          const range = getDefault7DayRange();
          setDateFilter({
            startDate: range.startDate,
            endDate: range.endDate,
            isFiltered: role === 'admin',
          });
        }}
        customLogoSrc={getLogoForChoice(settings.loginLogoChoice)}
      />

      {/* Forced Password Change Modal for Default Seeded Passwords */}
      <ForcePasswordChangeModal
        isOpen={Boolean(sessionUser?.mustChangePassword)}
        user={sessionUser}
        onSuccess={updated => {
          setSessionUser(updated);
          syncWithDatabase();
        }}
        onLogout={handleLogout}
      />

      {/* New / Edit Entry Modal with AI OCR Scanner & PL Integration */}
      <NewEntryModal
        isOpen={isNewEntryOpen}
        onClose={() => {
          setIsNewEntryOpen(false);
          setEditRecord(null);
          setActivePlDraft(null);
        }}
        onSave={handleSaveRecord}
        existingRecords={records}
        receives={currentRole === 'admin' ? receives : []}
        editRecord={editRecord}
        currentUser={currentUser}
        currentRole={currentRole}
        plTrackerUrl={settings.plTrackerUrl || ''}
        onSavePlTrackerUrl={(url: string) =>
          handleUpdateSettings({ ...settings, plTrackerUrl: url })
        }
        plDraft={activePlDraft}
      />

      {/* Import from PL Tracker Modal */}
      {currentRole && (
        <PlImportModal
          isOpen={isPlImportOpen}
          onClose={() => setIsPlImportOpen(false)}
          existingRecords={records}
          currentUser={currentUser}
          currentRole={currentRole}
          onOpenPrefilledEntry={item => {
            setEditRecord(null);
            setActivePlDraft(item);
            setIsNewEntryOpen(true);
          }}
          onImportBatches={async batchList => {
            lastLocalMutationTimeRef.current = Date.now();
            let addedCount = 0;
            let skippedDuplicates = 0;
            const addedRecords: DeliveryRecord[] = [];
            for (const item of batchList) {
              const res = await addDeliveryRecordOnServer(item);
              if (res.success && res.record) {
                addedCount++;
                addedRecords.push(res.record);
              } else {
                skippedDuplicates++;
              }
            }
            if (addedRecords.length > 0) {
              setRecords(prev => {
                const next = [...addedRecords, ...prev];
                saveStoredRecordsLocalOnly(next);
                return next;
              });
            }
            return { addedCount, skippedDuplicates };
          }}
        />
      )}

      {/* Official Daily Report Modal */}
      <DailyReportModal
        isOpen={isDailyReportOpen}
        onClose={() => setIsDailyReportOpen(false)}
        records={records}
        companyName={settings.companyName || 'TPL'}
        customLogoSrc={getLogoForChoice(settings.reportLogoChoice) || settings.customLogo1 || settings.customLogo2}
        initialReportDate={dateFilter.endDate || dateFilter.startDate}
      />

      {/* Admin Deletion Confirmation Modal */}
      <DeleteConfirmModal
        isOpen={!!recordToDelete}
        record={recordToDelete}
        onClose={() => setRecordToDelete(null)}
        onConfirm={handleConfirmDelete}
      />

      {/* Admin Special Access Panel Modal */}
      <ErrorBoundary fallbackTitle="Admin Panel Encountered an Issue" onReset={() => setIsAdminPanelOpen(false)}>
        <AdminPanelModal
          isOpen={isAdminPanelOpen}
          onClose={() => setIsAdminPanelOpen(false)}
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          records={records}
          onImportRecords={handleImportRecords}
          users={users}
          onUpdateUsers={handleUpdateUsers}
          manpowerActivities={manpowerActivities}
          onUpdateManpowerActivities={handleUpdateManpowerActivities}
          currentUser={currentUser}
          initialSection={adminPanelSection}
          onToggleCancelBatch={handleToggleCancelBatch}
          onBulkDeleteRecords={handleBulkDeleteRecords}
          onLoadDemoRecords={handleLoadDemoRecords}
          onDataRestored={() => {
            lastLocalMutationTimeRef.current = 0;
            syncWithDatabase();
          }}
        />
      </ErrorBoundary>
    </div>
  );
}
