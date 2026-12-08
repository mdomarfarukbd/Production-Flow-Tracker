import express from 'express';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

dotenv.config();

import { parseSqlDump } from './src/services/sqlParser';
import { createReceivesRepository } from './src/server/repo';
import { DEMO_RECEIVES } from './src/constants/demoReceives';
import { extractLiteralDate, isValidYYYYMMDD, round2 } from './src/services/formatters';
import { computeOverdueVsPlan, computeReceiveAging, computeStockPosition } from './src/services/stockService';
import {
  AuthenticatedRequest,
  clearSessionCookie,
  createAuthMiddleware,
  hashPassword,
  initAndMigrateUsers,
  loadStoredUsers,
  revokeSessionToken,
  sanitizeUser,
  saveStoredUsersToDisk,
  setSessionCookie,
  signSessionToken,
  verifyPassword,
} from './src/server/auth';
import { AuditLogger } from './src/server/auditLog';
import { BackupService } from './src/server/backupService';
import { UploadTransactionStore } from './src/server/uploadTransactionStore';
import {
  BulkDeliveryIssueInput,
  BulkUploadRowMeta,
  prepareUploadRowsWithDeliveryDates,
  syncBulkUploadWithDeliveries,
} from './src/server/bulkUploadLinker';
import type { UploadTransaction, UploadTransactionType } from './src/types';
import {
  bulkIdsSchema,
  changePasswordSchema,
  deliveryCreateSchema,
  deliveryUpdateFieldsSchema,
  loginSchema,
  scanDocumentSchema,
  userInputSchema,
} from './src/server/validators';
import {
  validateBulkUpdateDatePermission,
  validateCreateDatePermission,
  validateSingleRecordDatePermission,
} from './src/server/deliveryAccessControl';

const app = express();
const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

// Behind Cloud Run / proxy so req.secure and rate-limiter req.ip behave accurately
app.set('trust proxy', 1);

// Security headers (frameguard disabled so AI Studio iframe preview renders cleanly)
app.use(
  helmet({
    frameguard: false,
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
  })
);

// Strict CORS allowlist driven by APP_URL + active host
const configuredOrigins = new Set<string>();
for (const rawUrl of [process.env.APP_URL, process.env.DEV_APP_URL]) {
  if (!rawUrl || rawUrl === 'MY_APP_URL') continue;
  for (const part of rawUrl.split(',')) {
    const clean = part.trim();
    if (!clean) continue;
    try {
      configuredOrigins.add(new URL(clean).origin);
    } catch {}
  }
}

app.use(
  cors((req, callback) => {
    const origin = req.header('Origin');
    if (!origin) {
      return callback(null, { origin: false, credentials: true });
    }
    try {
      const originUrl = new URL(origin);
      const reqHost = (req.header('x-forwarded-host') || req.header('host') || '').split(',')[0].trim();
      const isSameHost = Boolean(reqHost && originUrl.host === reqHost);
      const isLocal = originUrl.hostname === 'localhost' || originUrl.hostname === '127.0.0.1';
      const isAllowedConfigured = configuredOrigins.has(originUrl.origin);
      const isAiStudioPreview = originUrl.hostname.endsWith('.ai.studio') || originUrl.hostname.endsWith('.run.app');

      if (isSameHost || isLocal || isAllowedConfigured || isAiStudioPreview) {
        return callback(null, {
          origin: true,
          credentials: true,
          exposedHeaders: ['X-Session-Token'],
        });
      }
      return callback(new Error('Origin not allowed by CORS policy'), { origin: false });
    } catch {
      return callback(null, { origin: false });
    }
  })
);

// Body parser with 100mb limit for massive SQL dump files, zip backups, and document images
app.use(express.json({ limit: '100mb' }));
app.use(express.urlencoded({ extended: true, limit: '100mb' }));

// Data directory for persistent server database
const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const RECORDS_FILE = path.join(DATA_DIR, 'records.json');
const RECORDS_BAK_FILE = path.join(DATA_DIR, 'records.json.bak');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const LOGO1_FILE = path.join(DATA_DIR, 'custom_logo1.txt');
const LOGO2_FILE = path.join(DATA_DIR, 'custom_logo2.txt');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const MANPOWER_FILE = path.join(DATA_DIR, 'manpower.json');
const RECEIVES_FILE = path.join(DATA_DIR, 'receives.json');
const UPLOAD_TX_FILE = path.join(DATA_DIR, 'upload-transactions.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit.json');
const SQLITE_DB_FILE = path.join(DATA_DIR, 'tpl_greige.db');

// Initialize repositories, auth migration, audit log, upload transactions, and daily backup scheduler
const { repo: receivesRepo, driver: storageDriver } = createReceivesRepository(DATA_DIR);
const uploadTransactionStore = new UploadTransactionStore(DATA_DIR);
const auditLogger = new AuditLogger(DATA_DIR);
const backupService = new BackupService(DATA_DIR);

initAndMigrateUsers(USERS_FILE);
backupService.startScheduler();

const {
  attachSessionUser,
  requireAuth,
  requireEditorOrAdmin,
  requireAdmin,
} = createAuthMiddleware(USERS_FILE);

app.use('/api', attachSessionUser);

// Rate Limiters
const loginRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Too many login attempts. Please wait 15 minutes and try again.' },
});

const scanRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Document scan rate limit reached. Please wait a few minutes.' },
});

// Helper to safely read existing delivery records from database
function loadExistingRecords(): any[] {
  try {
    if (fs.existsSync(RECORDS_FILE)) {
      const content = fs.readFileSync(RECORDS_FILE, 'utf-8');
      const parsed = JSON.parse(content);
      return Array.isArray(parsed) ? parsed : [];
    }
  } catch (e) {
    console.error('Error reading records.json, trying backup:', e);
    if (fs.existsSync(RECORDS_BAK_FILE)) {
      try {
        const bakContent = fs.readFileSync(RECORDS_BAK_FILE, 'utf-8');
        const parsedBak = JSON.parse(bakContent);
        return Array.isArray(parsedBak) ? parsedBak : [];
      } catch (_) {}
    }
  }
  return [];
}

function saveExistingRecordsAtomic(records: any[]): void {
  if (fs.existsSync(RECORDS_FILE)) {
    try {
      fs.copyFileSync(RECORDS_FILE, RECORDS_BAK_FILE);
    } catch (_) {}
  }
  const tempFile = `${RECORDS_FILE}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
  fs.writeFileSync(tempFile, JSON.stringify(records, null, 2), 'utf-8');
  fs.renameSync(tempFile, RECORDS_FILE);
}

function isFileReadable(filePath: string): boolean {
  if (!fs.existsSync(filePath)) return true; // Optional until first write
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    return true;
  } catch {
    return false;
  }
}

// Healthcheck endpoint with storage readability & record counts
app.get('/api/health', (_req, res) => {
  const deliveries = loadExistingRecords();
  const receives = receivesRepo.getAll();
  const users = loadStoredUsers(USERS_FILE);
  const auditEvents = auditLogger.readAll();

  const files: Record<string, boolean> = {
    records: isFileReadable(RECORDS_FILE),
    receives: storageDriver === 'sqlite' ? fs.existsSync(SQLITE_DB_FILE) : isFileReadable(RECEIVES_FILE),
    uploadTransactions: isFileReadable(UPLOAD_TX_FILE),
    users: isFileReadable(USERS_FILE),
    settings: isFileReadable(SETTINGS_FILE),
    manpower: isFileReadable(MANPOWER_FILE),
    audit: isFileReadable(AUDIT_FILE),
  };

  const readable = Object.values(files).every(Boolean);

  res.status(readable ? 200 : 500).json({
    status: readable ? 'ok' : 'degraded',
    time: new Date().toISOString(),
    storageDriver,
    storage: {
      readable,
      driver: storageDriver,
      files,
    },
    counts: {
      deliveries: deliveries.length,
      receives: receives.length,
      uploadTransactions: uploadTransactionStore.getAll().length,
      users: users.length,
      auditEvents: auditEvents.length,
    },
  });
});

// ============================================================================
// AUTHENTICATION ENDPOINTS
// ============================================================================

app.post('/api/login', loginRateLimiter, (req: AuthenticatedRequest, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: parsed.error.issues.map(i => i.message).join('; '),
    });
  }

  const cleanUser = parsed.data.username.trim().toLowerCase();
  const cleanPass = parsed.data.password;
  const users = loadStoredUsers(USERS_FILE);
  const matched = users.find(u => u.username.toLowerCase() === cleanUser);

  if (!matched || !verifyPassword(cleanPass, matched.passwordHash)) {
    auditLogger.log({
      actor: cleanUser || 'unknown',
      actorRole: 'public',
      action: 'login_failed',
      entityType: 'auth',
      summary: `Failed login attempt for username "${cleanUser}"`,
      ip: req.ip,
    });
    return res.status(401).json({
      success: false,
      error: 'Invalid username or password. Please verify your credentials.',
    });
  }

  // Update lastActive cleanly
  const nowStr = new Date().toISOString();
  const updatedUsers = users.map(u =>
    u.id === matched.id ? { ...u, lastActive: nowStr } : u
  );
  saveStoredUsersToDisk(USERS_FILE, updatedUsers);

  const token = signSessionToken(matched);
  setSessionCookie(req, res, token);

  auditLogger.log({
    actor: matched.username,
    actorRole: matched.role,
    action: 'login_success',
    entityType: 'auth',
    entityId: matched.id,
    summary: `User ${matched.username} (${matched.role}) logged in`,
    ip: req.ip,
  });

  return res.json({
    success: true,
    token,
    user: sanitizeUser({ ...matched, lastActive: nowStr }),
  });
});

app.get('/api/me', (req: AuthenticatedRequest, res) => {
  if (!req.authUser) {
    return res.json({ success: true, authenticated: false, user: null });
  }
  return res.json({
    success: true,
    authenticated: true,
    user: {
      id: req.authUser.id,
      username: req.authUser.username,
      role: req.authUser.role,
      fullName: req.authUser.fullName,
      mustChangePassword: req.authUser.mustChangePassword,
      hasPassword: true,
    },
  });
});

app.post('/api/logout', (req: AuthenticatedRequest, res) => {
  if (req.authUser) {
    revokeSessionToken(req.authUser.jti, req.authUser.maxExp);
    auditLogger.log({
      actor: req.authUser.username,
      actorRole: req.authUser.role,
      action: 'logout',
      entityType: 'auth',
      entityId: req.authUser.id,
      summary: `User ${req.authUser.username} logged out`,
      ip: req.ip,
    });
  }
  clearSessionCookie(req, res);
  return res.json({ success: true });
});

app.post('/api/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = changePasswordSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      success: false,
      error: parsed.error.issues.map(i => i.message).join('; '),
    });
  }

  const users = loadStoredUsers(USERS_FILE);
  const idx = users.findIndex(u => u.id === req.authUser!.id);
  if (idx === -1) {
    return res.status(404).json({ success: false, error: 'User account not found.' });
  }

  const target = users[idx];
  if (!verifyPassword(parsed.data.currentPassword, target.passwordHash)) {
    return res.status(401).json({ success: false, error: 'Current password is incorrect.' });
  }

  const updatedUser = {
    ...target,
    passwordHash: hashPassword(parsed.data.newPassword),
    mustChangePassword: false,
  };
  users[idx] = updatedUser;
  saveStoredUsersToDisk(USERS_FILE, users);

  // Issue fresh token after password change
  const token = signSessionToken(updatedUser);
  setSessionCookie(req, res, token);

  auditLogger.log({
    actor: target.username,
    actorRole: target.role,
    action: 'password_changed',
    entityType: 'auth',
    entityId: target.id,
    summary: `User ${target.username} updated password`,
    ip: req.ip,
  });

  return res.json({
    success: true,
    token,
    user: sanitizeUser(updatedUser),
  });
});

// ============================================================================
// DELIVERY DATABASE ENDPOINTS
// ============================================================================

app.get('/api/records', (req: AuthenticatedRequest, res) => {
  try {
    const records = loadExistingRecords();
    const isAdmin = req.authUser?.role === 'admin';
    // Strip slip base64 blobs and admin-only linkedReceives stock details unless caller is an authenticated Admin
    const safeRecords = isAdmin
      ? records
      : records.map(({ requisitionImage, requisitionImageMimeType, linkedReceives, ...rest }) => ({
          ...rest,
          hasRequisitionSlip: Boolean(requisitionImage),
        }));
    return res.json({ success: true, records: safeRecords });
  } catch (err: any) {
    console.error('Error reading records from database:', err);
    return res.status(500).json({ error: 'Failed to read records' });
  }
});

// Load clean Demo Data (Admin only - loads paired Delivery & Receive demo datasets)
app.post('/api/records/load-demo', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const demoFilePath = path.join(DATA_DIR, 'demo_records.json');
    let demoData: any[] = [];
    if (fs.existsSync(demoFilePath)) {
      demoData = JSON.parse(fs.readFileSync(demoFilePath, 'utf-8'));
    }

    saveExistingRecordsAtomic(demoData);
    const demoReceives = receivesRepo.replaceAll(DEMO_RECEIVES);
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_demo_load',
      entityType: 'delivery',
      summary: `Loaded ${demoData.length} demo delivery records & ${demoReceives.length} demo receive lots`,
      ip: req.ip,
    });

    return res.json({
      success: true,
      count: demoData.length,
      records: demoData,
      receives: demoReceives,
    });
  } catch (err: any) {
    console.error('Error loading demo records:', err);
    return res.status(500).json({ success: false, error: 'Failed to load demo records' });
  }
});

// Direct SQL Dump Import & Sync Endpoint (Admin only)
app.post('/api/import-sql', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const bodySchema = z.object({ sqlText: z.string().min(1, 'sqlText must be a non-empty string') });
    const parsedBody = bodySchema.safeParse(req.body);
    if (!parsedBody.success) {
      return res.status(400).json({ success: false, error: parsedBody.error.issues[0]?.message || 'Invalid SQL payload' });
    }

    const currentRecords = loadExistingRecords();
    const { parsedRecords, mergedRecords, addedCount, updatedCount } = parseSqlDump(parsedBody.data.sqlText, currentRecords);

    if (parsedRecords.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'No valid batch records found in SQL script. Please verify your SQL file has INSERT INTO statements with batch numbers.',
      });
    }

    saveExistingRecordsAtomic(mergedRecords);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_sql_import',
      entityType: 'delivery',
      summary: `Imported SQL dump: ${addedCount} added, ${updatedCount} updated (total ${mergedRecords.length})`,
      ip: req.ip,
    });

    return res.json({
      success: true,
      addedCount,
      updatedCount,
      totalCount: mergedRecords.length,
      records: mergedRecords,
    });
  } catch (err: any) {
    console.error('Error importing SQL dump on server:', err);
    return res.status(500).json({
      success: false,
      error: err.message || 'Failed to parse and save SQL dump on server',
    });
  }
});

// Full-array sync endpoint (Admin only — e.g. JSON backup import / bulk add)
app.post('/api/records', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { records } = req.body;
    if (!Array.isArray(records)) {
      return res.status(400).json({ success: false, error: 'Records must be an array' });
    }

    saveExistingRecordsAtomic(records);
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_bulk_replace',
      entityType: 'delivery',
      summary: `Replaced delivery dataset (${records.length} records)`,
      ip: req.ip,
    });
    return res.json({ success: true, count: records.length });
  } catch (err: any) {
    console.error('Error saving records to database:', err);
    return res.status(500).json({ success: false, error: 'Failed to save records' });
  }
});

// Per-record creation endpoint (Primary write path for Editor & Admin)
app.post('/api/records/add', requireEditorOrAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const payload = req.body?.record ?? req.body;
    const parsed = deliveryCreateSchema.safeParse(payload);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues.map(i => `${i.path.join('.') || 'field'}: ${i.message}`).join('; '),
      });
    }

    const currentRecords = loadExistingRecords();
    const input = parsed.data;
    const isAdmin = req.authUser!.role === 'admin';

    if (!isAdmin && input.linkedReceives !== undefined) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only Admin users can link knitted stock lots to delivery batches.',
      });
    }

    const createDateCheck = validateCreateDatePermission({
      role: req.authUser!.role,
      deliveredAt: input.deliveredAt,
      status: input.status,
    });
    if (!createDateCheck.allowed) {
      return res.status(403).json({
        success: false,
        error: createDateCheck.error,
      });
    }

    const batchUpper = input.batch.trim().toUpperCase();

    if (currentRecords.some(r => String(r.batch || '').trim().toUpperCase() === batchUpper)) {
      return res.status(409).json({
        success: false,
        error: `Batch "${batchUpper}" already exists in the delivery ledger.`,
      });
    }

    const resolvedGrade =
      input.grade || (input.orderType === 'Sample' ? 'Sample' : 'A');
    const resolvedOrderType = resolvedGrade === 'Sample' ? 'Sample' : 'Bulk';

    const maxSl = currentRecords.reduce((m, r) => Math.max(m, Number(r.sl) || 0), 1534);
    const nowIso = new Date().toISOString();
    const cleanLinks =
      isAdmin && Array.isArray(input.linkedReceives) && input.linkedReceives.length > 0
        ? input.linkedReceives.map(l => ({
            ...l,
            batch: l.batch.trim().toUpperCase(),
            knittingPo: (l.knittingPo || '').trim().toUpperCase(),
            yarnLot: (l.yarnLot || '').trim().toUpperCase(),
            usedKg: round2(l.usedKg),
            linkedAt: l.linkedAt || input.receivedAt || nowIso,
            linkedBy: l.linkedBy || req.authUser!.username,
          }))
        : undefined;

    const newRecord = {
      ...input,
      grade: resolvedGrade,
      orderType: resolvedOrderType,
      id: input.id || `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      sl: input.sl ?? maxSl + 1,
      batch: batchUpper,
      development: input.development.trim().toUpperCase(),
      kgQty: round2(input.kgQty),
      receivedBy: input.receivedBy || req.authUser!.fullName,
      linkedReceives: cleanLinks,
      createdAt: input.createdAt || nowIso,
      updatedAt: nowIso,
      version: 1,
      isCancelled: false,
    };

    const nextRecords = [newRecord, ...currentRecords];
    saveExistingRecordsAtomic(nextRecords);

    const linkedKgTotal = cleanLinks
      ? round2(cleanLinks.reduce((s, l) => s + (l.usedKg || 0), 0))
      : 0;

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_create',
      entityType: 'delivery',
      entityId: newRecord.id,
      summary: `Created batch ${newRecord.batch} (Grade ${resolvedGrade}, ${newRecord.kgQty} KG${
        cleanLinks ? `, linked ${cleanLinks.length} stock lot(s) / ${linkedKgTotal} KG` : ''
      })`,
      ip: req.ip,
    });

    return res.json({ success: true, record: newRecord });
  } catch (err: any) {
    console.error('Error adding single delivery record:', err);
    return res.status(500).json({ success: false, error: 'Failed to add delivery record' });
  }
});

// Atomic Single Record Update with optimistic concurrency version check (409)
app.post('/api/records/update-single', requireEditorOrAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { id, updates, expectedVersion } = req.body || {};
    if (!id || typeof id !== 'string' || !updates || typeof updates !== 'object') {
      return res.status(400).json({ success: false, error: 'id and updates object are required' });
    }

    const parsedUpdates = deliveryUpdateFieldsSchema.safeParse(updates);
    if (!parsedUpdates.success) {
      return res.status(400).json({
        success: false,
        error: parsedUpdates.error.issues.map(i => `${i.path.join('.') || 'field'}: ${i.message}`).join('; '),
      });
    }

    const isAdmin = req.authUser!.role === 'admin';

    // Editors cannot cancel or activate batches
    if (parsedUpdates.data.isCancelled !== undefined && !isAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only Admin users can cancel or reactivate batches.',
      });
    }

    // Editors cannot link or unlink knitted stock lots
    if (parsedUpdates.data.linkedReceives !== undefined && !isAdmin) {
      return res.status(403).json({
        success: false,
        error: 'Forbidden: Only Admin users can modify knitted stock links.',
      });
    }

    const currentRecords = loadExistingRecords();
    const idx = currentRecords.findIndex((r: any) => r.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: 'Record not found on server' });
    }

    const existing = currentRecords[idx];
    const datePermission = validateSingleRecordDatePermission({
      role: req.authUser!.role,
      existing,
      updates: parsedUpdates.data,
    });
    if (!datePermission.allowed) {
      return res.status(403).json({
        success: false,
        error: datePermission.error,
      });
    }

    if (
      typeof expectedVersion === 'number' &&
      typeof existing.version === 'number' &&
      existing.version !== expectedVersion
    ) {
      return res.status(409).json({
        success: false,
        error: 'Stale write rejected: record was modified by another user. Latest record returned.',
        latestRecord: existing,
      });
    }

    if (
      existing.isCancelled &&
      parsedUpdates.data.status === 'Delivered' &&
      parsedUpdates.data.isCancelled !== false
    ) {
      return res.status(400).json({
        success: false,
        error: `Batch "${existing.batch}" is cancelled and cannot be delivered until reactivated by an Admin.`,
      });
    }

    const nowIso = new Date().toISOString();
    const normalizedPatch: Record<string, any> = { ...parsedUpdates.data };

    // Sync grade <-> orderType cleanly on update
    if (normalizedPatch.grade !== undefined) {
      normalizedPatch.orderType = normalizedPatch.grade === 'Sample' ? 'Sample' : 'Bulk';
    } else if (normalizedPatch.orderType !== undefined) {
      if (normalizedPatch.orderType === 'Sample') {
        normalizedPatch.grade = 'Sample';
      } else if (!existing.grade || existing.grade === 'Sample') {
        normalizedPatch.grade = 'A';
      }
    }

    if (isAdmin && normalizedPatch.linkedReceives !== undefined) {
      normalizedPatch.linkedReceives =
        Array.isArray(normalizedPatch.linkedReceives) && normalizedPatch.linkedReceives.length > 0
          ? normalizedPatch.linkedReceives.map((l: any) => ({
              ...l,
              batch: String(l.batch || '').trim().toUpperCase(),
              knittingPo: String(l.knittingPo || '').trim().toUpperCase(),
              yarnLot: String(l.yarnLot || '').trim().toUpperCase(),
              usedKg: round2(Number(l.usedKg) || 0),
              linkedAt: l.linkedAt || existing.receivedAt || nowIso,
              linkedBy: l.linkedBy || req.authUser!.username,
            }))
          : undefined;
    }

    const updatedRecord = {
      ...existing,
      ...normalizedPatch,
      // Always preserve existing linkedReceives when non-admin updates other fields
      linkedReceives: isAdmin
        ? normalizedPatch.linkedReceives !== undefined
          ? normalizedPatch.linkedReceives
          : existing.linkedReceives
        : existing.linkedReceives,
      updatedAt: nowIso,
      version: (typeof existing.version === 'number' ? existing.version : 1) + 1,
    };

    const updatedRecords = currentRecords.map((r: any, i: number) => (i === idx ? updatedRecord : r));
    saveExistingRecordsAtomic(updatedRecords);

    let action = 'delivery_update';
    if (parsedUpdates.data.isCancelled === true) action = 'delivery_cancel';
    else if (parsedUpdates.data.isCancelled === false) action = 'delivery_activate';
    else if (parsedUpdates.data.status && parsedUpdates.data.status !== existing.status) {
      action = 'delivery_status_toggle';
    }

    const linkedInfoSummary =
      isAdmin && normalizedPatch.linkedReceives !== undefined
        ? `, linkedLots=${normalizedPatch.linkedReceives ? normalizedPatch.linkedReceives.length : 0}`
        : '';

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action,
      entityType: 'delivery',
      entityId: id,
      summary: `Updated batch ${existing.batch}: status=${updatedRecord.status}${
        updatedRecord.isCancelled ? ' [CANCELLED]' : ''
      }${linkedInfoSummary}`,
      ip: req.ip,
    });

    const responseRecord = isAdmin
      ? updatedRecord
      : (() => {
          const { requisitionImage, requisitionImageMimeType, linkedReceives, ...rest } = updatedRecord;
          return { ...rest, hasRequisitionSlip: Boolean(requisitionImage) };
        })();

    return res.json({ success: true, record: responseRecord });
  } catch (err: any) {
    console.error('Error updating single record on server:', err);
    return res.status(500).json({ success: false, error: 'Failed to update record on server' });
  }
});

// Bulk deliver atomic endpoint (Editor & Admin)
app.post('/api/records/bulk-deliver', requireEditorOrAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const parsed = bulkIdsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'ids must be a non-empty array' });
    }

    const toDeliver = new Set(parsed.data.ids);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const nowStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(
      now.getHours()
    )}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const nowIso = now.toISOString();

    const currentRecords = loadExistingRecords();
    let deliveredCount = 0;
    let skippedCancelledCount = 0;

    const updatedRecords = currentRecords.map((r: any) => {
      if (!toDeliver.has(r.id)) return r;
      if (r.isCancelled) {
        skippedCancelledCount++;
        return r;
      }
      deliveredCount++;
      return {
        ...r,
        status: 'Delivered',
        deliveredAt: nowStr,
        deliveredBy: req.authUser!.fullName || req.authUser!.username,
        updatedAt: nowIso,
        version: (typeof r.version === 'number' ? r.version : 1) + 1,
      };
    });

    saveExistingRecordsAtomic(updatedRecords);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_bulk_deliver',
      entityType: 'delivery',
      summary: `Bulk delivered ${deliveredCount} batch(es)${
        skippedCancelledCount > 0 ? ` (${skippedCancelledCount} cancelled skipped)` : ''
      }`,
      ip: req.ip,
    });

    return res.json({
      success: true,
      deliveredCount,
      skippedCancelledCount,
      records: updatedRecords,
    });
  } catch (err: any) {
    console.error('Error bulk delivering records:', err);
    return res.status(500).json({ success: false, error: 'Failed to bulk deliver records' });
  }
});

// Bulk update endpoint for Bulk Modify Wizard (Editor & Admin)
app.post('/api/records/bulk-update', requireEditorOrAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const schema = z.object({
      items: z
        .array(
          z.object({
            id: z.string().min(1),
            updates: deliveryUpdateFieldsSchema,
          })
        )
        .min(1),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }

    const isAdmin = req.authUser!.role === 'admin';
    for (const item of parsed.data.items) {
      if (!isAdmin && item.updates.linkedReceives !== undefined) {
        return res.status(403).json({
          success: false,
          error: 'Forbidden: Only Admin users can modify knitted stock links.',
        });
      }
    }

    const bulkDateCheck = validateBulkUpdateDatePermission({
      role: req.authUser!.role,
      items: parsed.data.items,
    });
    if (!bulkDateCheck.allowed) {
      return res.status(403).json({
        success: false,
        error: bulkDateCheck.error,
      });
    }

    const patchMap = new Map(parsed.data.items.map(i => [i.id, i.updates]));
    const nowIso = new Date().toISOString();
    const currentRecords = loadExistingRecords();
    let updatedCount = 0;

    const updatedRecords = currentRecords.map((r: any) => {
      const patch = patchMap.get(r.id);
      if (!patch) return r;
      if (patch.isCancelled !== undefined && !isAdmin) {
        return r;
      }
      const normalizedPatch: Record<string, any> = { ...patch };
      if (normalizedPatch.grade !== undefined) {
        normalizedPatch.orderType = normalizedPatch.grade === 'Sample' ? 'Sample' : 'Bulk';
      } else if (normalizedPatch.orderType !== undefined) {
        if (normalizedPatch.orderType === 'Sample') {
          normalizedPatch.grade = 'Sample';
        } else if (!r.grade || r.grade === 'Sample') {
          normalizedPatch.grade = 'A';
        }
      }
      updatedCount++;
      return {
        ...r,
        ...normalizedPatch,
        linkedReceives: r.linkedReceives,
        updatedAt: nowIso,
        version: (typeof r.version === 'number' ? r.version : 1) + 1,
      };
    });

    saveExistingRecordsAtomic(updatedRecords);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_bulk_update',
      entityType: 'delivery',
      summary: `Bulk modified ${updatedCount} delivery batch(es)`,
      ip: req.ip,
    });

    return res.json({ success: true, updatedCount, records: updatedRecords });
  } catch (err: any) {
    console.error('Error bulk updating records:', err);
    return res.status(500).json({ success: false, error: 'Failed to bulk update records' });
  }
});

// Atomic Bulk Delete Endpoint (Admin only)
app.post('/api/records/bulk-delete', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const parsed = bulkIdsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'ids must be a non-empty array' });
    }

    const currentRecords = loadExistingRecords();
    const toDeleteSet = new Set(parsed.data.ids);
    const remaining = currentRecords.filter((r: any) => !toDeleteSet.has(r.id));

    saveExistingRecordsAtomic(remaining);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_bulk_delete',
      entityType: 'delivery',
      summary: `Deleted ${parsed.data.ids.length} delivery record(s)`,
      ip: req.ip,
    });

    return res.json({
      success: true,
      deletedCount: parsed.data.ids.length,
      remainingCount: remaining.length,
      records: remaining,
    });
  } catch (err: any) {
    console.error('Error executing atomic bulk delete on server:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete records on server' });
  }
});

// Atomic Database Reset Endpoint (Admin only)
app.post('/api/records/reset', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    saveExistingRecordsAtomic([]);
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'delivery_reset',
      entityType: 'delivery',
      summary: 'Cleared entire delivery database',
      ip: req.ip,
    });
    return res.json({ success: true, records: [] });
  } catch (err: any) {
    console.error('Error resetting database on server:', err);
    return res.status(500).json({ success: false, error: 'Failed to reset database on server' });
  }
});

// ============================================================================
// SETTINGS, USERS & MANPOWER ENDPOINTS
// ============================================================================

app.get('/api/settings', (_req, res) => {
  try {
    let settings: any = null;
    if (fs.existsSync(SETTINGS_FILE)) {
      const content = fs.readFileSync(SETTINGS_FILE, 'utf-8');
      settings = JSON.parse(content);
    }
    if (!settings || typeof settings !== 'object') {
      settings = {
        companyName: 'TPL',
        headerTheme: 'noras-green',
        logoPlacement: 'left',
        publicLogoChoice: 'default',
        loginLogoChoice: 'default',
        reportLogoChoice: 'default',
        showStockOnPublic: false,
      };
    }

    if (!settings.customLogo1 && fs.existsSync(LOGO1_FILE)) {
      try {
        const savedLogo1 = fs.readFileSync(LOGO1_FILE, 'utf-8').trim();
        if (savedLogo1) settings.customLogo1 = savedLogo1;
      } catch (_) {}
    }

    if (!settings.customLogo2 && fs.existsSync(LOGO2_FILE)) {
      try {
        const savedLogo2 = fs.readFileSync(LOGO2_FILE, 'utf-8').trim();
        if (savedLogo2) settings.customLogo2 = savedLogo2;
      } catch (_) {}
    }

    if (settings.customLogo1) {
      if (!settings.publicLogoChoice || settings.publicLogoChoice === 'default') settings.publicLogoChoice = 'logo1';
      if (!settings.loginLogoChoice || settings.loginLogoChoice === 'default') settings.loginLogoChoice = 'logo1';
      if (!settings.reportLogoChoice || settings.reportLogoChoice === 'default') settings.reportLogoChoice = 'logo1';
    }
    settings.showStockOnPublic = Boolean(settings.showStockOnPublic);

    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(500).json({ error: 'Failed to read settings' });
  }
});

app.post('/api/settings', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { settings } = req.body;
    if (!settings || typeof settings !== 'object') {
      return res.status(400).json({ success: false, error: 'Invalid settings object' });
    }

    if (settings.customLogo1 && typeof settings.customLogo1 === 'string' && settings.customLogo1.startsWith('data:')) {
      try {
        fs.writeFileSync(LOGO1_FILE, settings.customLogo1, 'utf-8');
      } catch (e) {
        console.warn('Could not backup logo 1 to disk:', e);
      }
    } else if (!settings.customLogo1 && fs.existsSync(LOGO1_FILE)) {
      try {
        settings.customLogo1 = fs.readFileSync(LOGO1_FILE, 'utf-8').trim();
      } catch (_) {}
    }

    if (settings.customLogo2 && typeof settings.customLogo2 === 'string' && settings.customLogo2.startsWith('data:')) {
      try {
        fs.writeFileSync(LOGO2_FILE, settings.customLogo2, 'utf-8');
      } catch (e) {
        console.warn('Could not backup logo 2 to disk:', e);
      }
    } else if (!settings.customLogo2 && fs.existsSync(LOGO2_FILE)) {
      try {
        settings.customLogo2 = fs.readFileSync(LOGO2_FILE, 'utf-8').trim();
      } catch (_) {}
    }

    settings.showStockOnPublic = Boolean(settings.showStockOnPublic);
    if (typeof settings.plTrackerUrl === 'string') {
      settings.plTrackerUrl = settings.plTrackerUrl.trim();
    }

    const tempFile = `${SETTINGS_FILE}.tmp.${Date.now()}`;
    fs.writeFileSync(tempFile, JSON.stringify(settings, null, 2), 'utf-8');
    fs.renameSync(tempFile, SETTINGS_FILE);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'settings_update',
      entityType: 'settings',
      summary: 'Updated application branding, holidays, or layout settings',
      ip: req.ip,
    });

    return res.json({ success: true, settings });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to save settings' });
  }
});

// Admin-only Users List (returns sanitized records WITHOUT passwordHash)
app.get('/api/users', requireAdmin, (_req, res) => {
  try {
    const users = loadStoredUsers(USERS_FILE).map(sanitizeUser);
    return res.json({ success: true, users });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to read users' });
  }
});

// Admin-only Users Save (hashes any submitted new passwords with bcrypt)
app.post('/api/users', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const bodySchema = z.object({ users: z.array(userInputSchema).min(1) });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }

    const existing = loadStoredUsers(USERS_FILE);
    const existingById = new Map(existing.map(u => [u.id, u]));

    const hasPrimaryAdmin = parsed.data.users.some(
      u => u.username.toLowerCase() === 'admin' && u.role === 'admin'
    );
    if (!hasPrimaryAdmin) {
      return res.status(400).json({
        success: false,
        error: 'Cannot remove or downgrade primary "admin" account.',
      });
    }

    const nextUsers = parsed.data.users.map(u => {
      const prev = existingById.get(u.id);
      let passwordHash = prev?.passwordHash;
      if (u.password && u.password.trim()) {
        passwordHash = hashPassword(u.password.trim());
      } else if (!passwordHash) {
        throw new Error(`Password is required for new user "${u.username}".`);
      }

      return {
        id: u.id,
        username: u.username.trim().toLowerCase(),
        role: u.role,
        fullName: u.fullName.trim(),
        passwordHash,
        mustChangePassword:
          u.mustChangePassword !== undefined
            ? Boolean(u.mustChangePassword)
            : u.password && u.password.trim()
              ? false
              : Boolean(prev?.mustChangePassword),
        lastActive: u.lastActive || prev?.lastActive,
      };
    });

    saveStoredUsersToDisk(USERS_FILE, nextUsers);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'users_update',
      entityType: 'users',
      summary: `Updated user directory (${nextUsers.length} users)`,
      ip: req.ip,
    });

    return res.json({ success: true, users: nextUsers.map(sanitizeUser) });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Failed to save users' });
  }
});

// Admin-only Manpower endpoints
app.get('/api/manpower', requireAdmin, (_req, res) => {
  try {
    if (fs.existsSync(MANPOWER_FILE)) {
      const content = fs.readFileSync(MANPOWER_FILE, 'utf-8');
      const activities = JSON.parse(content);
      return res.json({ success: true, activities: Array.isArray(activities) ? activities : [] });
    }
    return res.json({ success: true, activities: null });
  } catch (err: any) {
    console.error('Error reading manpower from database:', err);
    return res.status(500).json({ success: false, error: 'Failed to read manpower records' });
  }
});

app.post('/api/manpower', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { activities } = req.body;
    if (!Array.isArray(activities)) {
      return res.status(400).json({ success: false, error: 'Activities must be an array' });
    }
    const tmp = `${MANPOWER_FILE}.tmp.${Date.now()}`;
    fs.writeFileSync(tmp, JSON.stringify(activities, null, 2), 'utf-8');
    fs.renameSync(tmp, MANPOWER_FILE);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'manpower_update',
      entityType: 'manpower',
      summary: `Saved manpower logs (${activities.length} entries)`,
      ip: req.ip,
    });

    return res.json({ success: true, count: activities.length });
  } catch (err: any) {
    console.error('Error saving manpower to database:', err);
    return res.status(500).json({ success: false, error: 'Failed to save manpower records' });
  }
});

// ============================================================================
// ADMIN AUDIT LOG & BACKUP / RESTORE ENDPOINTS
// ============================================================================

app.get('/api/audit', requireAdmin, (req, res) => {
  try {
    const events = auditLogger.query({
      action: req.query.action ? String(req.query.action) : undefined,
      actor: req.query.actor ? String(req.query.actor) : undefined,
      entityType: req.query.entityType ? String(req.query.entityType) : undefined,
      startDate: req.query.startDate ? extractLiteralDate(String(req.query.startDate)) : undefined,
      endDate: req.query.endDate ? extractLiteralDate(String(req.query.endDate)) : undefined,
      q: req.query.q ? String(req.query.q) : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 250,
    });
    return res.json({ success: true, events });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to query audit log' });
  }
});

app.get('/api/backups', requireAdmin, (_req, res) => {
  try {
    const backups = backupService.listBackups();
    return res.json({ success: true, backups });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to list backups' });
  }
});

app.post('/api/backups/create', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const snapshot = backupService.runDailyBackup(true);
    const backups = backupService.listBackups();
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'backup_create',
      entityType: 'backup',
      summary: `Created manual backup snapshot for ${snapshot.date} (${snapshot.copiedFiles.length} files)`,
      ip: req.ip,
    });
    return res.json({ success: true, ...snapshot, backups });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Failed to create snapshot' });
  }
});

app.get('/api/backups/download', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const buffer = await backupService.createFullZipBuffer();
    const today = new Date().toISOString().slice(0, 10);
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'backup_download',
      entityType: 'backup',
      summary: `Downloaded full system backup ZIP`,
      ip: req.ip,
    });
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="tpl-backup-${today}.zip"`);
    return res.send(buffer);
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to generate backup archive' });
  }
});

app.post('/api/backups/restore', requireAdmin, async (req: AuthenticatedRequest, res) => {
  try {
    const { date, zipBase64 } = req.body || {};
    let result: { restoredFiles: string[] };

    if (typeof date === 'string' && date.trim()) {
      result = backupService.restoreFromDate(date.trim());
    } else if (typeof zipBase64 === 'string' && zipBase64.trim()) {
      result = await backupService.restoreFromZipBase64(zipBase64);
    } else {
      return res.status(400).json({ success: false, error: 'Provide either a backup date or zipBase64 payload.' });
    }

    if (storageDriver === 'sqlite' && result.restoredFiles.includes('receives.json') && fs.existsSync(RECEIVES_FILE)) {
      try {
        const restoredReceives = JSON.parse(fs.readFileSync(RECEIVES_FILE, 'utf-8'));
        if (Array.isArray(restoredReceives)) {
          receivesRepo.replaceAll(restoredReceives);
        }
      } catch (syncErr) {
        console.warn('Failed syncing restored receives.json into SQLite:', syncErr);
      }
    }

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'backup_restore',
      entityType: 'backup',
      summary: `Restored backup (${result.restoredFiles.join(', ')})`,
      ip: req.ip,
    });

    return res.json({ success: true, restoredFiles: result.restoredFiles });
  } catch (err: any) {
    return res.status(400).json({ success: false, error: err?.message || 'Backup restore failed' });
  }
});

// ============================================================================
// RECEIVING & STOCK API ENDPOINTS (ALL ADMIN-ONLY -> Editors receive 403)
// ============================================================================

app.get('/api/receives', requireAdmin, (_req, res) => {
  try {
    const receives = receivesRepo.getAll();
    return res.json({ success: true, receives });
  } catch (err: any) {
    console.error('Error reading receives from database:', err);
    return res.status(500).json({ success: false, error: 'Failed to read receive records' });
  }
});

app.post('/api/receives', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { receives } = req.body;
    if (!Array.isArray(receives)) {
      return res.status(400).json({ success: false, error: 'receives must be an array' });
    }
    receivesRepo.replaceAll(receives);
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'receive_bulk_replace',
      entityType: 'receive',
      summary: `Replaced receive ledger (${receives.length} records)`,
      ip: req.ip,
    });
    return res.json({ success: true, count: receives.length });
  } catch (err: any) {
    console.error('Error saving receives to database:', err);
    return res.status(500).json({ success: false, error: 'Failed to save receive records' });
  }
});

app.post('/api/receives/add', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const payload = req.body?.receive ?? req.body;
    const result = receivesRepo.add(payload);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'receive_create',
      entityType: 'receive',
      entityId: result.receive.id,
      summary: `Added receive batch ${result.receive.batch} (${result.receive.grade}, ${result.receive.kgQty} KG)`,
      ip: req.ip,
    });

    return res.json({ success: true, ...result });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: err.issues.map(i => `${i.path.join('.') || 'field'}: ${i.message}`).join('; '),
        issues: err.issues,
      });
    }
    const status = err?.statusCode === 409 ? 409 : 400;
    return res.status(status).json({
      success: false,
      error: err?.message || 'Failed to add receive record',
    });
  }
});

app.post('/api/receives/update-single', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const { id, updates, expectedVersion } = req.body || {};
    if (!id || typeof id !== 'string' || !updates || typeof updates !== 'object') {
      return res.status(400).json({ success: false, error: 'id and updates object are required' });
    }

    const result = receivesRepo.updateSingle(id, updates, expectedVersion);
    if (result.status === 'not_found') {
      return res.status(404).json({ success: false, error: result.error });
    }
    if (result.status === 'conflict') {
      return res.status(409).json({
        success: false,
        error: result.error,
        latestRecord: result.latestRecord,
      });
    }
    if (result.status === 'duplicate') {
      return res.status(409).json({ success: false, error: result.error });
    }
    if (result.status === 'validation_error') {
      return res.status(400).json({ success: false, error: result.error });
    }

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'receive_update',
      entityType: 'receive',
      entityId: id,
      summary: `Updated receive record ${result.receive?.batch || id}`,
      ip: req.ip,
    });

    return res.json({ success: true, receive: result.receive });
  } catch (err: any) {
    console.error('Error updating single receive record:', err);
    return res.status(500).json({ success: false, error: 'Failed to update receive record' });
  }
});

app.post('/api/receives/bulk-delete', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const parsed = bulkIdsSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ success: false, error: 'ids must be a non-empty array of strings' });
    }
    const { deletedCount, receives } = receivesRepo.bulkDelete(parsed.data.ids);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'receive_bulk_delete',
      entityType: 'receive',
      summary: `Deleted ${deletedCount} receive record(s)`,
      ip: req.ip,
    });

    return res.json({
      success: true,
      deletedCount,
      remainingCount: receives.length,
      receives,
    });
  } catch (err: any) {
    console.error('Error executing bulk delete on receives:', err);
    return res.status(500).json({ success: false, error: 'Failed to delete receive records' });
  }
});

app.post('/api/receives/bulk-update', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const bodySchema = z.object({
      ids: z.array(z.string().min(1)).min(1),
      updates: z.record(z.string(), z.unknown()),
    });
    const parsed = bodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        success: false,
        error: parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
    const { updatedCount, receives } = receivesRepo.bulkUpdate(parsed.data.ids, parsed.data.updates);

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'receive_bulk_update',
      entityType: 'receive',
      summary: `Bulk updated ${updatedCount} receive record(s)`,
      ip: req.ip,
    });

    return res.json({ success: true, updatedCount, receives });
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      return res.status(400).json({
        success: false,
        error: err.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '),
      });
    }
    const status = err?.statusCode === 400 ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err?.message || 'Failed to bulk update receive records',
    });
  }
});

app.get('/api/receives/upload-transactions', requireAdmin, (_req, res) => {
  try {
    const transactions = uploadTransactionStore.getAll();
    return res.json({ success: true, transactions });
  } catch (err: any) {
    console.error('Error reading upload transactions:', err);
    return res.status(500).json({ success: false, error: 'Failed to read upload transactions' });
  }
});

function handleBulkUploadReceives(
  req: AuthenticatedRequest,
  res: express.Response,
  defaultUploadType: UploadTransactionType
) {
  try {
    const rows = req.body?.rows;
    if (!Array.isArray(rows)) {
      return res.status(400).json({ success: false, error: 'rows must be an array' });
    }

    const uploadType: UploadTransactionType =
      req.body?.uploadType === 'opening-stock' ||
      req.body?.uploadType === 'bulk-stock' ||
      req.body?.uploadType === 'purchased-stock'
        ? req.body.uploadType
        : defaultUploadType;
    const fileName =
      typeof req.body?.fileName === 'string' && req.body.fileName.trim()
        ? req.body.fileName.trim().slice(0, 180)
        : uploadType === 'opening-stock'
          ? 'Opening_Stock_Import.xlsx'
          : uploadType === 'purchased-stock'
            ? 'Purchased_Stock_Merge.xlsx'
            : 'Bulk_Stock_Upload.xlsx';
    const sourceRowCount =
      typeof req.body?.sourceRowCount === 'number' && req.body.sourceRowCount > 0
        ? Math.round(req.body.sourceRowCount)
        : rows.length;
    const autoLinkMatchedDeliveries = req.body?.autoLinkMatchedDeliveries !== false;
    const syncDeliveryDatesFromMatched = req.body?.syncDeliveryDatesFromMatched !== false;
    const deliveryIssues: BulkDeliveryIssueInput[] = Array.isArray(req.body?.deliveryIssues)
      ? req.body.deliveryIssues
      : [];
    const notes =
      typeof req.body?.notes === 'string' && req.body.notes.trim()
        ? req.body.notes.trim().slice(0, 400)
        : undefined;

    const txId = `upl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const currentDeliveries = loadExistingRecords();
    const preparedRows = prepareUploadRowsWithDeliveryDates(
      rows,
      currentDeliveries,
      syncDeliveryDatesFromMatched
    );

    const result = receivesRepo.importOpeningStock(preparedRows, {
      forceOpeningStock: uploadType === 'opening-stock',
      uploadTransactionId: txId,
    });

    let updatedDeliveries = currentDeliveries;
    let linkedLotsCount = 0;
    let linkedKgTotal = 0;
    let matchedBatches: string[] = [];
    let createdDeliveriesCount = 0;
    let updatedDeliveriesCount = 0;

    if (result.affectedReceives.length > 0 || deliveryIssues.length > 0) {
      const linkOutcome = syncBulkUploadWithDeliveries({
        uploadedReceives: result.affectedReceives,
        allReceives: result.receives,
        deliveries: currentDeliveries,
        linkedBy: req.authUser!.username,
        rowMeta: preparedRows as BulkUploadRowMeta[],
        deliveryIssues,
        autoLinkMatchedDeliveries,
      });
      if (linkOutcome.changed) {
        saveExistingRecordsAtomic(linkOutcome.updatedRecords);
        updatedDeliveries = linkOutcome.updatedRecords;
        linkedLotsCount = linkOutcome.linkedLotsCount;
        linkedKgTotal = linkOutcome.linkedKgTotal;
        matchedBatches = linkOutcome.matchedBatches;
        createdDeliveriesCount = linkOutcome.createdDeliveriesCount;
        updatedDeliveriesCount = linkOutcome.updatedDeliveriesCount;
      }
    }

    let createdTx: UploadTransaction | undefined;
    let allTransactions = uploadTransactionStore.getAll();

    if (
      result.addedCount + result.mergedCount > 0 ||
      createdDeliveriesCount > 0 ||
      updatedDeliveriesCount > 0
    ) {
      const now = new Date();
      const uploadDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
        now.getDate()
      ).padStart(2, '0')}`;
      const totalRolls = result.affectedReceives.reduce((s, r) => s + (Number(r.rollQty) || 0), 0);
      const totalKg = round2(result.affectedReceives.reduce((s, r) => s + (Number(r.kgQty) || 0), 0));

      createdTx = {
        id: txId,
        uploadedAt: now.toISOString(),
        uploadDate,
        uploadedBy: req.authUser!.fullName || req.authUser!.username,
        fileName,
        uploadType,
        sourceRowCount,
        expandedLotCount: rows.length + deliveryIssues.length,
        addedCount: result.addedCount,
        mergedCount: result.mergedCount,
        rejectedCount: result.rejected.length,
        autoLinkedCount: linkedLotsCount,
        autoLinkedKg: linkedKgTotal,
        createdDeliveriesCount,
        updatedDeliveriesCount,
        totalRolls,
        totalKg,
        receiveIds: result.affectedReceives.map(r => r.id),
        matchedBatches,
        notes,
      };
      allTransactions = uploadTransactionStore.add(createdTx);
    }

    const modeLabel =
      uploadType === 'opening-stock'
        ? 'Opening stock'
        : uploadType === 'purchased-stock'
          ? 'Purchased stock'
          : 'Bulk stock';

    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: uploadType === 'opening-stock' ? 'receive_opening_import' : 'receive_bulk_upload',
      entityType: 'receive',
      entityId: createdTx?.id,
      summary: `${modeLabel} upload (${fileName}): ${result.addedCount} added, ${result.mergedCount} merged, ${result.rejected.length} rejected, ${createdDeliveriesCount} del created, ${updatedDeliveriesCount} del updated, ${linkedLotsCount} auto-linked (${linkedKgTotal} KG)`,
      ip: req.ip,
    });

    return res.json({
      success: true,
      addedCount: result.addedCount,
      mergedCount: result.mergedCount,
      rejectedCount: result.rejected.length,
      rejected: result.rejected,
      autoLinkedCount: linkedLotsCount,
      autoLinkedKg: linkedKgTotal,
      createdDeliveriesCount,
      updatedDeliveriesCount,
      matchedBatches,
      receives: result.receives,
      records: updatedDeliveries,
      transaction: createdTx,
      transactions: allTransactions,
    });
  } catch (err: any) {
    console.error('Error importing bulk/opening stock:', err);
    return res.status(500).json({ success: false, error: 'Failed to import uploaded stock rows' });
  }
}

app.post('/api/receives/bulk-upload', requireAdmin, (req: AuthenticatedRequest, res) => {
  return handleBulkUploadReceives(req, res, 'bulk-stock');
});

app.post('/api/receives/import-opening-stock', requireAdmin, (req: AuthenticatedRequest, res) => {
  return handleBulkUploadReceives(req, res, 'opening-stock');
});

app.post('/api/receives/reset', requireAdmin, (req: AuthenticatedRequest, res) => {
  try {
    const receives = receivesRepo.reset();
    uploadTransactionStore.clear();
    auditLogger.log({
      actor: req.authUser!.username,
      actorRole: req.authUser!.role,
      action: 'receive_reset',
      entityType: 'receive',
      summary: 'Reset receive ledger to empty',
      ip: req.ip,
    });
    return res.json({ success: true, receives, transactions: [] });
  } catch (err: any) {
    console.error('Error resetting receives database:', err);
    return res.status(500).json({ success: false, error: 'Failed to reset receives database' });
  }
});

app.get('/api/stock/summary', requireAdmin, (req, res) => {
  try {
    const rawAsOf = req.query.asOf ? String(req.query.asOf) : '';
    const today = new Date();
    const defaultAsOf = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
      today.getDate()
    ).padStart(2, '0')}`;
    const asOfDate = rawAsOf ? extractLiteralDate(rawAsOf) : defaultAsOf;

    if (!isValidYYYYMMDD(asOfDate)) {
      return res.status(400).json({ success: false, error: 'Invalid asOf date. Expected YYYY-MM-DD.' });
    }

    const receives = receivesRepo.getAll();
    const deliveries = loadExistingRecords();

    const stockPosition = computeStockPosition(receives, deliveries, asOfDate);
    const aging = computeReceiveAging(receives, deliveries, asOfDate);
    const overdue = computeOverdueVsPlan(receives, asOfDate, deliveries);

    return res.json({
      success: true,
      asOf: asOfDate,
      stockPosition,
      aging,
      overdue,
    });
  } catch (err: any) {
    console.error('Error computing stock summary:', err);
    return res.status(500).json({ success: false, error: 'Failed to compute stock summary' });
  }
});

// Public aggregate-only Stock KPI endpoint (returns enabled: false unless Admin enables showStockOnPublic)
app.get('/api/stock/public-summary', (_req, res) => {
  try {
    let showStockOnPublic = false;
    if (fs.existsSync(SETTINGS_FILE)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'));
        showStockOnPublic = Boolean(parsed?.showStockOnPublic);
      } catch {}
    }

    if (!showStockOnPublic) {
      return res.json({ success: true, enabled: false });
    }

    const today = new Date();
    const asOfDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
      today.getDate()
    ).padStart(2, '0')}`;
    const receives = receivesRepo.getAll();
    const deliveries = loadExistingRecords();
    const pos = computeStockPosition(receives, deliveries, asOfDate);

    return res.json({
      success: true,
      enabled: true,
      asOfDate,
      closingKg: pos.closingKg,
      rolls: pos.rolls,
      batches: pos.batches,
    });
  } catch (err: any) {
    console.error('Error computing public stock summary:', err);
    return res.status(500).json({ success: false, error: 'Failed to compute public stock summary' });
  }
});

// ============================================================================
// AI DOCUMENT OCR & DATA EXTRACTION (Authenticated Editor/Admin + Rate Limited)
// ============================================================================
const MANUAL_GEMINI_API_KEY: string = '';

function getConfiguredGeminiModels(): string[] {
  const raw = process.env.GEMINI_MODELS;
  if (raw && raw.trim()) {
    const parsed = raw
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);
    if (parsed.length > 0) return parsed;
  }
  return ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-4-neon'];
}

app.post(
  '/api/scan-document',
  scanRateLimiter,
  requireEditorOrAdmin,
  async (req: AuthenticatedRequest, res) => {
    try {
      const parsedBody = scanDocumentSchema.safeParse(req.body);
      if (!parsedBody.success) {
        return res.status(400).json({
          success: false,
          error: parsedBody.error.issues.map(i => i.message).join('; '),
        });
      }

      const { imageBase64, mimeType, clientApiKey } = parsedBody.data;
      const systemApiKey = MANUAL_GEMINI_API_KEY.trim() || process.env.GEMINI_API_KEY || process.env.API_KEY || '';
      const requestedClientKey = clientApiKey?.trim() || '';

      const apiKeysToTry: string[] = [];
      if (requestedClientKey) apiKeysToTry.push(requestedClientKey);
      if (systemApiKey && !apiKeysToTry.includes(systemApiKey)) apiKeysToTry.push(systemApiKey);

      if (apiKeysToTry.length === 0) {
        return res.status(500).json({
          success: false,
          needsKey: true,
          error: 'Gemini API Key is not configured. Configure GEMINI_API_KEY in secrets or enter it via API Key Setting.',
        });
      }

      const cleanBase64 = imageBase64.replace(/^data:image\/[a-z0-9-+.]+;base64,/i, '').trim();

      const promptText = `You are a high-precision computer vision and OCR engine specialized in extracting data from textile greige fabric delivery requisition slips, issue slips, store challans, and inspection memos.

GROUNDED DOCUMENT ARCHETYPE (TALISMAN PERFORMANCE / AN FCI COMPANY - Dyeing Production Greige/Finish Fabric Requisition Form):
- "Batch ID" : Has a vertical barcode with the text printed directly under the barcode lines (e.g. "F2604093", "SF2600081", "A2600123").
- "Customer" : The textile receiving garment company or buyer unit.
- "Buyer" : The brand or apparel buyer.
- "Order No" : Sales order / production order number -> MAPS TO salesOrder.
- "Project Code" : Fallback for salesOrder if Order No is empty.
- "Shade" : Color or dye shade -> MAPS TO color.
- "Development No" : Fabric construction/quality code -> MAPS TO development.
- "Lab Shade Ref." : Include in remarks if present.
- "Batch Category" : "Sample" or "Bulk".
- Total weight / rolls: rollQty (int) and kgQty (number).

RULES:
- If Batch ID starts with "SF", orderType = "Sample", default customerName = "R&D Sample" unless explicitly named.
- If Batch ID starts with "F" or "A", orderType = "Bulk".
- Never put the buyer brand in customerName.

Return ONLY valid JSON:
{
  "batch": string or null,
  "salesOrder": string or null,
  "development": string or null,
  "customerName": string or null,
  "buyerName": string or null,
  "color": string or null,
  "orderType": "Bulk" or "Sample",
  "priority": "Regular" or "High" or "Hold",
  "rollQty": number or null,
  "kgQty": number or null,
  "remarks": string or null
}`;

      const candidateModels = getConfiguredGeminiModels();
      let lastError: any = null;
      let rateLimitRetrySeconds = 0;

      for (const key of apiKeysToTry) {
        const ai = new GoogleGenAI({
          apiKey: key,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        for (const modelName of candidateModels) {
          for (let attempt = 1; attempt <= 2; attempt++) {
            try {
              const response = await ai.models.generateContent({
                model: modelName,
                contents: [
                  {
                    role: 'user',
                    parts: [
                      {
                        inlineData: {
                          data: cleanBase64,
                          mimeType,
                        },
                      },
                      { text: promptText },
                    ],
                  },
                ],
                config: {
                  responseMimeType: 'application/json',
                },
              });

              const rawText = response.text || '';
              let cleanJson = rawText.trim();
              if (cleanJson.startsWith('```')) {
                cleanJson = cleanJson.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
              }

              let parsed: any;
              try {
                parsed = JSON.parse(cleanJson);
              } catch {
                const match = cleanJson.match(/\{[\s\S]*\}/);
                if (match) parsed = JSON.parse(match[0]);
                else throw new Error('No JSON object found in AI response');
              }

              return res.json({ success: true, data: parsed, modelUsed: modelName });
            } catch (err: any) {
              lastError = err;
              const errMsg = err?.message || String(err);
              const isAuthError = errMsg.includes('API_KEY_INVALID') || errMsg.includes('403') || errMsg.includes('400');
              const isRateLimit = errMsg.includes('429') || errMsg.includes('RESOURCE_EXHAUSTED') || errMsg.includes('quota') || errMsg.includes('rate-limit');
              const isBusy = errMsg.includes('503') || errMsg.includes('demand') || errMsg.includes('UNAVAILABLE');

              if (isAuthError) {
                console.warn(`API key failed with auth error on model ${modelName}`);
                break;
              }

              if (isRateLimit) {
                const retryMatch = errMsg.match(/retry in\s+([0-9.]+)\s*s/i) || errMsg.match(/retryDelay["']?\s*:\s*["']?([0-9]+)s/i);
                if (retryMatch?.[1]) {
                  const parsedDelay = Math.ceil(parseFloat(retryMatch[1]));
                  if (parsedDelay > 0) rateLimitRetrySeconds = Math.max(rateLimitRetrySeconds, parsedDelay);
                } else if (!rateLimitRetrySeconds) {
                  rateLimitRetrySeconds = 35;
                }
                console.warn(`Rate limit 429 hit on model ${modelName}. Switching model...`);
                break;
              }

              if (isBusy) {
                await new Promise(r => setTimeout(r, attempt * 600));
              } else {
                break;
              }
            }
          }
        }
      }

      const lastErrMsg = lastError?.message || String(lastError || '');
      const isRateLimitFinal = lastErrMsg.includes('429') || lastErrMsg.includes('RESOURCE_EXHAUSTED') || lastErrMsg.includes('quota') || rateLimitRetrySeconds > 0;
      const isTransientDemand = lastErrMsg.includes('503') || lastErrMsg.includes('high demand') || lastErrMsg.includes('UNAVAILABLE');

      if (isRateLimitFinal) {
        const waitTime = rateLimitRetrySeconds || 35;
        return res.status(429).json({
          success: false,
          isRateLimit: true,
          retrySeconds: waitTime,
          error: `Gemini rate limit reached. Please wait ${waitTime}s before scanning again.`,
        });
      }

      if (isTransientDemand) {
        return res.status(503).json({
          success: false,
          isDemandSpike: true,
          error: 'The AI service is experiencing temporary demand. Please try again shortly.',
        });
      }

      return res.status(500).json({
        success: false,
        error: lastError?.message || 'Failed to analyze document with AI.',
      });
    } catch (err: any) {
      console.error('Error during AI document scan handler:', err);
      return res.status(500).json({
        success: false,
        error: err.message || 'Failed to analyze document with AI',
      });
    }
  }
);

// Vite Middleware for development - ignore data directory and JSON databases to prevent browser auto-reloads
const vite = await createViteServer({
  server: {
    middlewareMode: true,
    watch: {
      ignored: [
        '**/data/**',
        '**/data/*',
        '**/data',
        '**/*.json',
        '**/*.bak',
        '**/*.db',
        '**/*.db-wal',
        '**/*.db-shm',
        path.resolve(DATA_DIR, '**'),
        path.resolve(DATA_DIR, '*'),
      ],
    },
  },
  appType: 'spa',
});
app.use(vite.middlewares);

app.listen(port, '0.0.0.0', () => {
  console.log(`TPL Delivery System Server running on http://0.0.0.0:${port}`);
});
