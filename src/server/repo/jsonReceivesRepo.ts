import fs from 'node:fs';
import path from 'node:path';
import { ReceiveRecord } from '../../types';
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

export class JsonReceivesRepository implements ReceivesRepository {
  private readonly filePath: string;
  private readonly bakPath: string;

  constructor(dataDir: string) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    this.filePath = path.join(dataDir, 'receives.json');
    this.bakPath = path.join(dataDir, 'receives.json.bak');
  }

  private readFromDisk(): ReceiveRecord[] {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch (err) {
      console.error('Error reading receives.json, trying backup:', err);
      if (fs.existsSync(this.bakPath)) {
        try {
          const bakRaw = fs.readFileSync(this.bakPath, 'utf-8');
          const parsedBak = JSON.parse(bakRaw);
          return Array.isArray(parsedBak) ? parsedBak : [];
        } catch (_) {}
      }
    }
    return [];
  }

  private writeAtomic(receives: ReceiveRecord[]): void {
    if (fs.existsSync(this.filePath)) {
      try {
        fs.copyFileSync(this.filePath, this.bakPath);
      } catch (_) {}
    }
    const tempFile = `${this.filePath}.tmp.${Date.now()}.${Math.random().toString(36).slice(2, 6)}`;
    fs.writeFileSync(tempFile, JSON.stringify(receives, null, 2), 'utf-8');
    fs.renameSync(tempFile, this.filePath);
  }

  getAll(): ReceiveRecord[] {
    return this.readFromDisk();
  }

  replaceAll(receives: ReceiveRecord[]): ReceiveRecord[] {
    this.writeAtomic(receives);
    return receives;
  }

  add(input: unknown): AddReceiveResult {
    const parsed = receiveCreateInputSchema.parse(input);
    const current = this.readFromDisk();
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

    const next = [record, ...current];
    this.writeAtomic(next);

    return {
      receive: record,
      warning: dupCheck.isWarning ? dupCheck.message : undefined,
      receives: next,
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

    const current = this.readFromDisk();
    const existingIdx = current.findIndex(r => r.id === id);
    if (existingIdx === -1) {
      return { status: 'not_found', error: 'Receive record not found.' };
    }

    const existing = current[existingIdx];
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

    const next = current.map((r, i) => (i === existingIdx ? updatedRecord : r));
    this.writeAtomic(next);

    return {
      status: 'ok',
      receive: updatedRecord,
    };
  }

  bulkDelete(ids: string[]): { deletedCount: number; receives: ReceiveRecord[] } {
    const idSet = new Set(ids);
    const current = this.readFromDisk();
    const remaining = current.filter(r => !idSet.has(r.id));
    const deletedCount = current.length - remaining.length;
    this.writeAtomic(remaining);
    return { deletedCount, receives: remaining };
  }

  bulkUpdate(
    ids: string[],
    updates: unknown
  ): { updatedCount: number; receives: ReceiveRecord[] } {
    const parsed = receiveUpdateFieldsSchema.parse(updates);
    const idSet = new Set(ids);
    const current = this.readFromDisk();
    const nowIso = new Date().toISOString();
    let updatedCount = 0;

    const next = current.map(r => {
      if (!idSet.has(r.id)) return r;
      const nextGrade = parsed.grade ?? r.grade;
      const nextPo = parsed.knittingPo !== undefined ? normalizeUpper(parsed.knittingPo) : r.knittingPo;
      const nextIsPurchased = parsed.isPurchasedStock !== undefined ? Boolean(parsed.isPurchasedStock) : Boolean(r.isPurchasedStock);
      const poCheck = validateKnittingPoPrefix(nextPo, nextGrade, nextIsPurchased);
      if (!poCheck.valid) {
        const err = new Error(`Batch ${r.batch}: ${poCheck.error}`);
        (err as any).statusCode = 400;
        throw err;
      }

      updatedCount++;
      return {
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
      };
    });

    this.writeAtomic(next);
    return { updatedCount, receives: next };
  }

  importOpeningStock(
    rows: unknown[],
    options: { forceOpeningStock?: boolean; uploadTransactionId?: string } = {}
  ): ImportOpeningStockResult {
    const forceOpeningStock = options.forceOpeningStock !== false;
    const txId = options.uploadTransactionId?.trim() || undefined;
    const current = [...this.readFromDisk()];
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

    this.writeAtomic(current);
    return {
      addedCount,
      mergedCount,
      rejected,
      receives: current,
      affectedReceives,
    };
  }

  reset(): ReceiveRecord[] {
    this.writeAtomic([]);
    return [];
  }
}
