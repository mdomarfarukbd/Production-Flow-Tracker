import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { ReceiveGrade, ReceiveRecord } from '../../types';
import { extractLiteralDate, round2 } from '../../services/formatters';
import {
  checkReceiveDuplicate,
  normalizeReceiveCustomer,
  normalizeUpper,
  receiveCreateInputSchema,
  receiveUpdateFieldsSchema,
  sanitizeReceiveRecord,
  validateKnittingPoPrefix,
} from '../../services/receiveValidation';
import {
  AddReceiveResult,
  ImportOpeningStockResult,
  OpeningStockImportRowResult,
  ReceivesRepository,
  UpdateSingleReceiveResult,
} from './types';

interface SqliteReceiveRow {
  id: string;
  sl: number;
  grade: string;
  development: string;
  customerName: string;
  batch: string;
  batchDeliveryDate: string;
  knittingPo: string;
  yarnLot: string;
  rollQty: number;
  kgQty: number;
  receiveDate: string;
  receivedBy: string;
  isOpeningStock: number;
  isPurchasedStock?: number;
  uploadTransactionId: string | null;
  remarks: string | null;
  status: string;
  deliveredAt: string | null;
  isCancelled: number;
  cancelledAt: string | null;
  cancelledBy: string | null;
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string | null;
  version: number;
  sortOrder: number;
}

function rowToRecord(row: SqliteReceiveRow): ReceiveRecord {
  const rec: ReceiveRecord = {
    id: row.id,
    sl: Number(row.sl) || 1,
    grade: (row.grade as ReceiveGrade) || 'A',
    development: row.development,
    customerName: row.customerName,
    batch: row.batch,
    batchDeliveryDate: row.batchDeliveryDate,
    knittingPo: row.knittingPo,
    yarnLot: row.yarnLot,
    rollQty: Number(row.rollQty) || 0,
    kgQty: round2(Number(row.kgQty) || 0),
    receiveDate: row.receiveDate,
    receivedBy: row.receivedBy,
    isOpeningStock: Boolean(row.isOpeningStock),
    ...(row.isPurchasedStock ? { isPurchasedStock: true } : {}),
    status: row.status === 'Delivered' ? 'Delivered' : 'In Stock',
    isCancelled: Boolean(row.isCancelled),
    createdAt: row.createdAt,
    version: Number(row.version) || 1,
  };
  if (row.uploadTransactionId) rec.uploadTransactionId = row.uploadTransactionId;
  if (row.remarks) rec.remarks = row.remarks;
  if (row.deliveredAt) rec.deliveredAt = row.deliveredAt;
  if (row.cancelledAt) rec.cancelledAt = row.cancelledAt;
  if (row.cancelledBy) rec.cancelledBy = row.cancelledBy;
  if (row.cancelReason) rec.cancelReason = row.cancelReason;
  if (row.updatedAt) rec.updatedAt = row.updatedAt;
  return rec;
}

export class SqliteReceivesRepository implements ReceivesRepository {
  private readonly db: Database.Database;
  public readonly dbPath: string;

  constructor(dataDir: string) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.dbPath = path.join(dataDir, 'tpl_greige.db');
    this.db = new Database(this.dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.initSchema();
    this.migrateFromJsonIfEmpty(path.join(dataDir, 'receives.json'));
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS receives (
        id TEXT PRIMARY KEY,
        sl INTEGER NOT NULL,
        grade TEXT NOT NULL,
        development TEXT NOT NULL,
        customerName TEXT NOT NULL,
        batch TEXT NOT NULL,
        batchDeliveryDate TEXT NOT NULL,
        knittingPo TEXT NOT NULL,
        yarnLot TEXT NOT NULL,
        rollQty INTEGER NOT NULL,
        kgQty REAL NOT NULL,
        receiveDate TEXT NOT NULL,
        receivedBy TEXT NOT NULL,
        isOpeningStock INTEGER NOT NULL DEFAULT 0,
        isPurchasedStock INTEGER NOT NULL DEFAULT 0,
        uploadTransactionId TEXT,
        remarks TEXT,
        status TEXT NOT NULL DEFAULT 'In Stock',
        deliveredAt TEXT,
        isCancelled INTEGER NOT NULL DEFAULT 0,
        cancelledAt TEXT,
        cancelledBy TEXT,
        cancelReason TEXT,
        createdAt TEXT NOT NULL,
        updatedAt TEXT,
        version INTEGER NOT NULL DEFAULT 1,
        sortOrder INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_receives_batch ON receives (batch);
      CREATE INDEX IF NOT EXISTS idx_receives_receiveDate ON receives (receiveDate);
      CREATE INDEX IF NOT EXISTS idx_receives_grade ON receives (grade);
      CREATE INDEX IF NOT EXISTS idx_receives_cancelled ON receives (isCancelled);
    `);

    const cols = this.db.prepare('PRAGMA table_info(receives)').all() as { name: string }[];
    if (!cols.some(c => c.name === 'uploadTransactionId')) {
      this.db.exec('ALTER TABLE receives ADD COLUMN uploadTransactionId TEXT');
    }
    if (!cols.some(c => c.name === 'isPurchasedStock')) {
      this.db.exec('ALTER TABLE receives ADD COLUMN isPurchasedStock INTEGER NOT NULL DEFAULT 0');
    }
  }

  private migrateFromJsonIfEmpty(jsonPath: string): void {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM receives').get() as { cnt: number };
    if (row.cnt > 0 || !fs.existsSync(jsonPath)) return;

    try {
      const raw = fs.readFileSync(jsonPath, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        this.replaceAll(parsed as ReceiveRecord[]);
      }
    } catch (err) {
      console.warn('Skipping receives.json migration into SQLite:', err);
    }
  }

  private upsertStmt() {
    return this.db.prepare(`
      INSERT INTO receives (
        id, sl, grade, development, customerName, batch, batchDeliveryDate,
        knittingPo, yarnLot, rollQty, kgQty, receiveDate, receivedBy,
        isOpeningStock, isPurchasedStock, uploadTransactionId, remarks, status, deliveredAt, isCancelled,
        cancelledAt, cancelledBy, cancelReason, createdAt, updatedAt, version, sortOrder
      ) VALUES (
        @id, @sl, @grade, @development, @customerName, @batch, @batchDeliveryDate,
        @knittingPo, @yarnLot, @rollQty, @kgQty, @receiveDate, @receivedBy,
        @isOpeningStock, @isPurchasedStock, @uploadTransactionId, @remarks, @status, @deliveredAt, @isCancelled,
        @cancelledAt, @cancelledBy, @cancelReason, @createdAt, @updatedAt, @version, @sortOrder
      )
      ON CONFLICT(id) DO UPDATE SET
        sl = excluded.sl,
        grade = excluded.grade,
        development = excluded.development,
        customerName = excluded.customerName,
        batch = excluded.batch,
        batchDeliveryDate = excluded.batchDeliveryDate,
        knittingPo = excluded.knittingPo,
        yarnLot = excluded.yarnLot,
        rollQty = excluded.rollQty,
        kgQty = excluded.kgQty,
        receiveDate = excluded.receiveDate,
        receivedBy = excluded.receivedBy,
        isOpeningStock = excluded.isOpeningStock,
        isPurchasedStock = excluded.isPurchasedStock,
        uploadTransactionId = excluded.uploadTransactionId,
        remarks = excluded.remarks,
        status = excluded.status,
        deliveredAt = excluded.deliveredAt,
        isCancelled = excluded.isCancelled,
        cancelledAt = excluded.cancelledAt,
        cancelledBy = excluded.cancelledBy,
        cancelReason = excluded.cancelReason,
        updatedAt = excluded.updatedAt,
        version = excluded.version,
        sortOrder = excluded.sortOrder
    `);
  }

  private toDbParams(record: ReceiveRecord, sortOrder: number) {
    return {
      id: record.id,
      sl: Number(record.sl) || 1,
      grade: record.grade,
      development: record.development,
      customerName: record.customerName,
      batch: record.batch,
      batchDeliveryDate: record.batchDeliveryDate,
      knittingPo: record.knittingPo,
      yarnLot: record.yarnLot,
      rollQty: Math.round(Number(record.rollQty) || 0),
      kgQty: round2(Number(record.kgQty) || 0),
      receiveDate: record.receiveDate,
      receivedBy: record.receivedBy || 'Admin',
      isOpeningStock: record.isOpeningStock ? 1 : 0,
      isPurchasedStock: record.isPurchasedStock ? 1 : 0,
      uploadTransactionId: record.uploadTransactionId ?? null,
      remarks: record.remarks ?? null,
      status: record.status === 'Delivered' ? 'Delivered' : 'In Stock',
      deliveredAt: record.deliveredAt ?? null,
      isCancelled: record.isCancelled ? 1 : 0,
      cancelledAt: record.cancelledAt ?? null,
      cancelledBy: record.cancelledBy ?? null,
      cancelReason: record.cancelReason ?? null,
      createdAt: record.createdAt || new Date().toISOString(),
      updatedAt: record.updatedAt ?? null,
      version: Number(record.version) || 1,
      sortOrder,
    };
  }

  getAll(): ReceiveRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM receives ORDER BY sortOrder ASC, sl DESC')
      .all() as SqliteReceiveRow[];
    return rows.map(rowToRecord);
  }

  replaceAll(receives: ReceiveRecord[]): ReceiveRecord[] {
    const insert = this.upsertStmt();
    const clear = this.db.prepare('DELETE FROM receives');
    const tx = this.db.transaction((list: ReceiveRecord[]) => {
      clear.run();
      list.forEach((rec, idx) => {
        insert.run(this.toDbParams(rec, idx));
      });
    });
    tx(receives);
    return this.getAll();
  }

  add(input: unknown): AddReceiveResult {
    const parsed = receiveCreateInputSchema.parse(input);
    const current = this.getAll();
    const record = sanitizeReceiveRecord(parsed, current);

    const dupCheck = checkReceiveDuplicate(
      {
        batch: record.batch,
        knittingPo: record.knittingPo,
        yarnLot: record.yarnLot,
        receiveDate: record.receiveDate,
        kgQty: record.kgQty,
      },
      current
    );

    if (dupCheck.isBlocked) {
      const err = new Error(dupCheck.message || 'Duplicate receive record.');
      (err as any).statusCode = 409;
      throw err;
    }

    const minOrderRow = this.db
      .prepare('SELECT COALESCE(MIN(sortOrder), 0) AS minOrder FROM receives')
      .get() as { minOrder: number };
    const nextSortOrder = (minOrderRow?.minOrder ?? 0) - 1;

    this.upsertStmt().run(this.toDbParams(record, nextSortOrder));
    const all = this.getAll();

    return {
      receive: record,
      warning: dupCheck.isWarning ? dupCheck.message : undefined,
      receives: all,
    };
  }

  updateSingle(
    id: string,
    updates: unknown,
    expectedVersion?: number
  ): UpdateSingleReceiveResult {
    const parsedResult = receiveUpdateFieldsSchema.safeParse(updates);
    if (!parsedResult.success) {
      return {
        status: 'validation_error',
        error: parsedResult.error.issues.map(i => `${i.path.join('.') || 'field'}: ${i.message}`).join('; '),
      };
    }

    const existingRow = this.db.prepare('SELECT * FROM receives WHERE id = ?').get(id) as
      | SqliteReceiveRow
      | undefined;

    if (!existingRow) {
      return { status: 'not_found', error: 'Receive record not found.' };
    }

    const existing = rowToRecord(existingRow);
    if (
      typeof expectedVersion === 'number' &&
      typeof existing.version === 'number' &&
      existing.version !== expectedVersion
    ) {
      return {
        status: 'conflict',
        latestRecord: existing,
        error: 'Stale write rejected: record was modified by another session.',
      };
    }

    const u = parsedResult.data;
    const nextGrade = u.grade ?? existing.grade;
    const nextPo = u.knittingPo !== undefined ? normalizeUpper(u.knittingPo) : existing.knittingPo;
    const nextIsPurchased = u.isPurchasedStock !== undefined ? Boolean(u.isPurchasedStock) : Boolean(existing.isPurchasedStock);

    const poCheck = validateKnittingPoPrefix(nextPo, nextGrade, nextIsPurchased);
    if (!poCheck.valid) {
      return {
        status: 'validation_error',
        error: poCheck.error || 'Invalid Knitting PO prefix for selected grade.',
      };
    }

    const nextBatch = u.batch !== undefined ? normalizeUpper(u.batch) : existing.batch;
    const nextYarnLot = u.yarnLot !== undefined ? normalizeUpper(u.yarnLot) : existing.yarnLot;
    const nextReceiveDate = u.receiveDate !== undefined ? extractLiteralDate(u.receiveDate) : existing.receiveDate;
    const nextKgQty = u.kgQty !== undefined ? round2(u.kgQty) : existing.kgQty;

    const current = this.getAll();
    const dupCheck = checkReceiveDuplicate(
      {
        batch: nextBatch,
        knittingPo: nextPo,
        yarnLot: nextYarnLot,
        receiveDate: nextReceiveDate,
        kgQty: nextKgQty,
      },
      current,
      id
    );

    if (dupCheck.isBlocked) {
      return {
        status: 'duplicate',
        error: dupCheck.message || 'Duplicate receive record.',
      };
    }

    const nowIso = new Date().toISOString();
    const updatedRecord: ReceiveRecord = {
      ...existing,
      ...u,
      grade: nextGrade,
      development: u.development !== undefined ? normalizeUpper(u.development) : existing.development,
      customerName:
        u.customerName !== undefined || u.grade !== undefined
          ? normalizeReceiveCustomer(u.customerName ?? existing.customerName, nextGrade)
          : existing.customerName,
      batch: nextBatch,
      batchDeliveryDate:
        u.batchDeliveryDate !== undefined
          ? extractLiteralDate(u.batchDeliveryDate)
          : existing.batchDeliveryDate,
      knittingPo: nextPo,
      yarnLot: nextIsPurchased ? '' : nextYarnLot,
      isPurchasedStock: nextIsPurchased ? true : undefined,
      rollQty: u.rollQty !== undefined ? Math.round(u.rollQty) : existing.rollQty,
      kgQty: nextKgQty,
      receiveDate: nextReceiveDate,
      updatedAt: nowIso,
      version: (existing.version || 1) + 1,
    };

    this.upsertStmt().run(this.toDbParams(updatedRecord, existingRow.sortOrder));

    return {
      status: 'ok',
      receive: updatedRecord,
    };
  }

  bulkDelete(ids: string[]): { deletedCount: number; receives: ReceiveRecord[] } {
    if (ids.length === 0) {
      return { deletedCount: 0, receives: this.getAll() };
    }
    const delStmt = this.db.prepare('DELETE FROM receives WHERE id = ?');
    let deletedCount = 0;
    const tx = this.db.transaction((targetIds: string[]) => {
      for (const id of targetIds) {
        const info = delStmt.run(id);
        deletedCount += info.changes;
      }
    });
    tx(ids);
    return { deletedCount, receives: this.getAll() };
  }

  bulkUpdate(
    ids: string[],
    updates: unknown
  ): { updatedCount: number; receives: ReceiveRecord[] } {
    const parsed = receiveUpdateFieldsSchema.parse(updates);
    const idSet = new Set(ids);
    const rows = this.db
      .prepare('SELECT * FROM receives ORDER BY sortOrder ASC, sl DESC')
      .all() as SqliteReceiveRow[];

    const nowIso = new Date().toISOString();
    const toUpdate: { rec: ReceiveRecord; sortOrder: number }[] = [];

    for (const row of rows) {
      if (!idSet.has(row.id)) continue;
      const r = rowToRecord(row);
      const nextGrade = parsed.grade ?? r.grade;
      const nextPo = parsed.knittingPo !== undefined ? normalizeUpper(parsed.knittingPo) : r.knittingPo;
      const nextIsPurchased = parsed.isPurchasedStock !== undefined ? Boolean(parsed.isPurchasedStock) : Boolean(r.isPurchasedStock);
      const poCheck = validateKnittingPoPrefix(nextPo, nextGrade, nextIsPurchased);
      if (!poCheck.valid) {
        const err = new Error(`Batch ${r.batch}: ${poCheck.error}`);
        (err as any).statusCode = 400;
        throw err;
      }

      toUpdate.push({
        sortOrder: row.sortOrder,
        rec: {
          ...r,
          ...parsed,
          grade: nextGrade,
          development: parsed.development !== undefined ? normalizeUpper(parsed.development) : r.development,
          customerName:
            parsed.customerName !== undefined || parsed.grade !== undefined
              ? normalizeReceiveCustomer(parsed.customerName ?? r.customerName, nextGrade)
              : r.customerName,
          batch: parsed.batch !== undefined ? normalizeUpper(parsed.batch) : r.batch,
          batchDeliveryDate:
            parsed.batchDeliveryDate !== undefined
              ? extractLiteralDate(parsed.batchDeliveryDate)
              : r.batchDeliveryDate,
          knittingPo: nextPo,
          yarnLot: nextIsPurchased ? '' : parsed.yarnLot !== undefined ? normalizeUpper(parsed.yarnLot) : r.yarnLot,
          isPurchasedStock: nextIsPurchased ? true : undefined,
          kgQty: parsed.kgQty !== undefined ? round2(parsed.kgQty) : r.kgQty,
          receiveDate:
            parsed.receiveDate !== undefined ? extractLiteralDate(parsed.receiveDate) : r.receiveDate,
          updatedAt: nowIso,
          version: (r.version || 1) + 1,
        },
      });
    }

    const upsert = this.upsertStmt();
    const tx = this.db.transaction((items: { rec: ReceiveRecord; sortOrder: number }[]) => {
      for (const item of items) {
        upsert.run(this.toDbParams(item.rec, item.sortOrder));
      }
    });
    tx(toUpdate);

    return { updatedCount: toUpdate.length, receives: this.getAll() };
  }

  importOpeningStock(
    rows: unknown[],
    options: { forceOpeningStock?: boolean; uploadTransactionId?: string } = {}
  ): ImportOpeningStockResult {
    const forceOpeningStock = options.forceOpeningStock !== false;
    const txId = options.uploadTransactionId?.trim() || undefined;
    const current = [...this.getAll()];
    let addedCount = 0;
    let mergedCount = 0;
    const rejected: OpeningStockImportRowResult[] = [];
    const affectedReceives: ReceiveRecord[] = [];

    rows.forEach((rawRow, index) => {
      const candidateBatch =
        rawRow && typeof rawRow === 'object' && 'batch' in rawRow
          ? String((rawRow as any).batch || '').trim().toUpperCase()
          : '';

      const rowObj =
        rawRow && typeof rawRow === 'object'
          ? {
              ...(rawRow as Record<string, unknown>),
              ...(forceOpeningStock ? { isOpeningStock: true } : {}),
              ...(txId ? { uploadTransactionId: txId } : {}),
            }
          : rawRow;

      const parsed = receiveCreateInputSchema.safeParse(rowObj);
      if (!parsed.success) {
        rejected.push({
          rowIndex: index + 1,
          batch: candidateBatch || `Row #${index + 1}`,
          reason: parsed.error.issues.map(i => `${i.path.join('.') || 'field'}: ${i.message}`).join('; '),
        });
        return;
      }

      const clean = sanitizeReceiveRecord(parsed.data, current);
      if (forceOpeningStock) {
        clean.isOpeningStock = true;
      }
      if (txId) {
        clean.uploadTransactionId = txId;
      }

      const matchIdx = current.findIndex(
        r =>
          normalizeUpper(r.batch) === clean.batch &&
          normalizeUpper(r.knittingPo) === clean.knittingPo &&
          normalizeUpper(r.yarnLot) === clean.yarnLot &&
          extractLiteralDate(r.receiveDate) === clean.receiveDate &&
          round2(r.kgQty) === clean.kgQty &&
          (clean.batch !== '' ||
            (r.grade === clean.grade && normalizeUpper(r.development) === clean.development))
      );

      if (matchIdx !== -1) {
        const existing = current[matchIdx];
        if ((existing.isOpeningStock && clean.isOpeningStock) || (existing.isPurchasedStock && clean.isPurchasedStock)) {
          const mergedRec: ReceiveRecord = {
            ...existing,
            grade: clean.grade,
            development: clean.development,
            customerName: clean.customerName,
            batchDeliveryDate: clean.batchDeliveryDate || existing.batchDeliveryDate,
            rollQty: clean.rollQty,
            isPurchasedStock: Boolean(clean.isPurchasedStock || existing.isPurchasedStock) || undefined,
            yarnLot: clean.isPurchasedStock ? '' : existing.yarnLot,
            uploadTransactionId: txId || existing.uploadTransactionId,
            remarks: clean.remarks || existing.remarks,
            updatedAt: new Date().toISOString(),
            version: (existing.version || 1) + 1,
          };
          current[matchIdx] = mergedRec;
          affectedReceives.push(mergedRec);
          mergedCount++;
        } else {
          rejected.push({
            rowIndex: index + 1,
            batch: clean.batch || 'In Stock (No Batch)',
            reason: existing.isOpeningStock
              ? 'Matches an existing opening stock record with identical batch, PO, yarn lot, date, and KG.'
              : 'Matches an existing non-opening receive record with identical batch, PO, yarn lot, date, and KG.',
          });
        }
        return;
      }

      current.unshift(clean);
      affectedReceives.push(clean);
      addedCount++;
    });

    const persisted = this.replaceAll(current);
    return {
      addedCount,
      mergedCount,
      rejected,
      receives: persisted,
      affectedReceives,
    };
  }

  reset(): ReceiveRecord[] {
    this.db.prepare('DELETE FROM receives').run();
    return [];
  }

  close(): void {
    this.db.close();
  }
}
