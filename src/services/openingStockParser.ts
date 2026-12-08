import * as XLSX from 'xlsx';
import { DeliveryRecord, ReceiveGrade, UploadTransactionType } from '../types';
import { extractLiteralDate, isValidYYYYMMDD, round2 } from './formatters';
import {
  normalizeReceiveCustomer,
  normalizeUpper,
  receiveCreateInputSchema,
} from './receiveValidation';

export interface MatchedDeliverySummary {
  id: string;
  batch: string;
  status: 'Pending' | 'Delivered';
  deliveryDate: string;
  kgQty: number;
  rollQty: number;
  customerName?: string;
}

export interface ParsedDeliveryIssueRow {
  grade: ReceiveGrade;
  development: string;
  customerName: string;
  batch: string;
  deliveryDate: string;
  knittingPo: string; // Supplier Lot -> Knitting PO
  rollQty: number;
  kgQty: number;
  salesOrder?: string;
  color?: string;
  mot?: string;
  isLabDelivery?: boolean;
  remarks?: string;
}

export interface ParsedOpeningStockRow {
  rowIndex: number; // 1-based expanded lot row index
  sourceRowIndex: number; // 1-based Excel/CSV data row index (excluding header)
  subLineIndex: number; // 1-based line inside multi-batch cell
  rowLabel: string; // e.g. "2" or "2.1"
  expandedFromMultiLine: boolean;
  rowKind?: 'receive' | 'delivery-issue';
  raw: Record<string, unknown>;
  normalized?: {
    grade: ReceiveGrade;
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
    isOpeningStock: boolean;
    isPurchasedStock?: boolean;
    remarks?: string;
    salesOrder?: string;
    color?: string;
    hasExplicitDeliveryDate?: boolean;
  };
  deliveryIssue?: ParsedDeliveryIssueRow;
  matchedDelivery?: MatchedDeliverySummary;
  dateTakenFromDelivery?: boolean;
  errors: string[];
  valid: boolean;
}

export interface ParseBulkStockOptions {
  receivedByFallback?: string;
  uploadType?: UploadTransactionType;
  deliveries?: DeliveryRecord[];
  syncDatesFromMatchedDeliveries?: boolean;
}

export interface ParsedUploadSummary {
  sourceRowCount: number;
  expandedLotCount: number;
  validCount: number;
  receiveValidCount: number;
  deliveryIssueCount: number;
  deliveryIssueKg: number;
  invalidCount: number;
  totalRolls: number;
  totalKg: number;
  matchedDeliveredCount: number;
  matchedDeliveredKg: number;
  matchedPendingCount: number;
  multiLineBatchRows: number;
}

function normalizeHeaderKey(key: string): string {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function pickColumnValue(rowMap: Record<string, unknown>, aliases: string[]): unknown {
  for (const alias of aliases) {
    const val = rowMap[alias];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return val;
    }
  }
  return undefined;
}

function splitCellLines(val: unknown): string[] {
  if (val === undefined || val === null) return [];
  if (typeof val === 'number') return Number.isFinite(val) ? [String(val)] : [];
  if (val instanceof Date && !isNaN(val.getTime())) {
    const d = parseSpreadsheetDate(val);
    return d ? [d] : [];
  }
  return String(val)
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
}

/**
 * Parses a combined "Roll KG" cell (e.g. "18 / 420.5", "18, 420.5", "18 | 420.5", "18R 420.5KG", "18 420.5").
 */
export function parseRollKgPair(val: unknown): { rolls: number; kg: number } | null {
  if (val === undefined || val === null) return null;
  const text = String(val).trim();
  if (!text) return null;
  const nums = text.replace(/,/g, ' ').match(/\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) return null;
  const rolls = Math.round(Number(nums[0]));
  const kg = round2(Number(nums[1]));
  if (!Number.isFinite(rolls) || !Number.isFinite(kg)) return null;
  return { rolls, kg };
}

/**
 * Converts Excel serial dates, Date objects, or common date strings
 * (YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD-MMM-YYYY like 26-Feb-2026)
 * into wall-clock YYYY-MM-DD without timezone shifts.
 */
export function parseSpreadsheetDate(val: unknown): string {
  if (val === undefined || val === null || val === '') return '';

  if (typeof val === 'number' && Number.isFinite(val)) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const candidate = `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
      return isValidYYYYMMDD(candidate) ? candidate : '';
    }
    const utcMs = Math.round((val - 25569) * 86400000);
    const dt = new Date(utcMs);
    if (!isNaN(dt.getTime())) {
      const candidate = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      return isValidYYYYMMDD(candidate) ? candidate : '';
    }
    return '';
  }

  if (val instanceof Date && !isNaN(val.getTime())) {
    const candidate = `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
    return isValidYYYYMMDD(candidate) ? candidate : '';
  }

  const str = String(val).trim();
  if (!str) return '';

  // Also handle numeric Excel serial passed as string inside multi-line split
  if (/^\d{5}(\.\d+)?$/.test(str)) {
    const numSerial = Number(str);
    if (numSerial > 20000 && numSerial < 90000) {
      return parseSpreadsheetDate(numSerial);
    }
  }

  const literal = extractLiteralDate(str);
  if (literal && isValidYYYYMMDD(literal)) {
    return literal;
  }

  // Handle DD-MM-YYYY or MM/DD/YYYY edge cases
  const dmyDash = str.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (dmyDash) {
    const d = dmyDash[1].padStart(2, '0');
    const m = dmyDash[2].padStart(2, '0');
    const y = dmyDash[3];
    const candidate = `${y}-${m}-${d}`;
    if (isValidYYYYMMDD(candidate)) return candidate;
  }

  const slashParts = str.split(' ')[0].split('/');
  if (slashParts.length === 3 && slashParts[2].length === 4) {
    const first = Number(slashParts[0]);
    const second = Number(slashParts[1]);
    const y = slashParts[2];
    if (second > 12 && first <= 12) {
      const candidate = `${y}-${String(first).padStart(2, '0')}-${String(second).padStart(2, '0')}`;
      if (isValidYYYYMMDD(candidate)) return candidate;
    } else {
      const candidate = `${y}-${String(second).padStart(2, '0')}-${String(first).padStart(2, '0')}`;
      if (isValidYYYYMMDD(candidate)) return candidate;
    }
  }

  return '';
}

export function parseGradeValue(val: unknown): ReceiveGrade | '' {
  const s = String(val || '').trim().toUpperCase();
  if (s === 'A' || s === 'GRADE A') return 'A';
  if (s === 'B' || s === 'GRADE B') return 'B';
  if (s === 'C' || s === 'GRADE C') return 'C';
  if (s === 'D' || s === 'GRADE D') return 'D';
  if (s === 'SAMPLE' || s === 'S' || s === 'R&D' || s === 'R&D SAMPLE') return 'Sample';
  return '';
}

function parseNumericCell(val: unknown): number {
  if (typeof val === 'number') return val;
  const cleaned = String(val ?? '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === '–') return NaN;
  return Number(cleaned);
}

function parseBooleanOpeningCell(val: unknown, fallback: boolean): boolean {
  if (val === undefined || val === null) return fallback;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (!s) return fallback;
  if (s === 'yes' || s === 'true' || s === '1' || s === 'y' || s === 'opening') return true;
  if (s === 'no' || s === 'false' || s === '0' || s === 'n' || s === 'regular') return false;
  return fallback;
}

export function detectPurchasedStockSheet(rawRows: Record<string, unknown>[]): boolean {
  for (const row of rawRows.slice(0, 15)) {
    if (!row || typeof row !== 'object') continue;
    const keys = new Set(Object.keys(row).map(normalizeHeaderKey));
    const hasMot = keys.has('mot') || keys.has('movementtype') || keys.has('type');
    const hasRcvdCols =
      keys.has('rcvdrollqty') ||
      keys.has('rcvdkgqty') ||
      keys.has('rcvdroll') ||
      keys.has('rcvdkg') ||
      keys.has('receivedkgqty');
    const hasDelCols =
      keys.has('delrollqty') ||
      keys.has('delkgqty') ||
      keys.has('delroll') ||
      keys.has('delkg');
    if (hasMot && (hasRcvdCols || hasDelCols)) {
      return true;
    }
  }
  return false;
}

function buildDeliveryLookupMap(deliveries: DeliveryRecord[] = []): Map<string, MatchedDeliverySummary> {
  const map = new Map<string, MatchedDeliverySummary>();
  for (const d of deliveries) {
    if (!d || d.isCancelled) continue;
    const key = normalizeUpper(d.batch);
    if (!key) continue;

    const existing = map.get(key);
    // Prioritize Delivered records over Pending records
    if (existing && existing.status === 'Delivered' && d.status !== 'Delivered') {
      continue;
    }

    const delDate = extractLiteralDate(d.deliveredAt || d.receivedAt || d.createdAt || '');
    map.set(key, {
      id: d.id,
      batch: normalizeUpper(d.batch),
      status: d.status,
      deliveryDate: delDate,
      kgQty: round2(Number(d.kgQty) || 0),
      rollQty: Math.round(Number(d.rollQty) || 0),
      customerName: d.customerName,
    });
  }
  return map;
}

/**
 * Splits total integer rolls and decimal KG across `count` lines cleanly,
 * weighting proportionally by `weights` when available while preserving exact totals.
 */
function distributeRollsAndKg(
  totalRolls: number,
  totalKg: number,
  weights: number[]
): { rolls: number[]; kgs: number[] } {
  const count = weights.length;
  const weightSum = weights.reduce((s, w) => s + (w > 0 ? w : 0), 0);
  const ratios =
    weightSum > 0
      ? weights.map(w => (w > 0 ? w / weightSum : 1 / count))
      : Array(count).fill(1 / count);

  const kgs: number[] = [];
  let runningKg = 0;
  for (let i = 0; i < count; i++) {
    if (i === count - 1) {
      kgs.push(round2(Math.max(0.01, totalKg - runningKg)));
    } else {
      const part = round2(totalKg * ratios[i]);
      kgs.push(part);
      runningKg = round2(runningKg + part);
    }
  }

  const rolls: number[] = Array(count).fill(1);
  if (totalRolls >= count) {
    let assigned = 0;
    const remainders: { idx: number; frac: number }[] = [];
    for (let i = 0; i < count; i++) {
      const exact = totalRolls * ratios[i];
      const base = Math.max(1, Math.floor(exact));
      rolls[i] = base;
      assigned += base;
      remainders.push({ idx: i, frac: exact - base });
    }
    let diff = totalRolls - assigned;
    remainders.sort((a, b) => b.frac - a.frac);
    let cursor = 0;
    while (diff > 0 && remainders.length > 0) {
      rolls[remainders[cursor % remainders.length].idx] += 1;
      diff--;
      cursor++;
    }
    while (diff < 0) {
      const reducible = rolls.findIndex(r => r > 1);
      if (reducible === -1) break;
      rolls[reducible] -= 1;
      diff++;
    }
  }

  return { rolls, kgs };
}

function inferPurchasedGrade(rawGradeVal: unknown, batchUpper: string, isLabDelivery: boolean): ReceiveGrade {
  const explicit = parseGradeValue(rawGradeVal);
  if (explicit) return explicit;
  if (isLabDelivery || batchUpper.startsWith('SF')) return 'Sample';
  return 'A';
}

function buildPurchasedRemarks(rowMap: Record<string, unknown>): string | undefined {
  const fields: [string, string[]][] = [
    ['MoT', ['mot', 'movementtype']],
    ['Buyer', ['buyer', 'buyername']],
    ['SO', ['salesorder', 'so', 'sono', 'orderno']],
    ['Color', ['color', 'shade', 'colour']],
    ['Challan', ['challan', 'challanno']],
    ['PO', ['po', 'pono', 'ponumber']],
    ['Inv', ['importinv', 'inv', 'invoiceno']],
    ['LC', ['importlc', 'lc', 'lcno']],
    ['MRN', ['mrn', 'mrnno']],
    ['F/T', ['ft', 'fabrictype', 'type']],
    ['GSM', ['gsm']],
  ];
  const parts: string[] = [];
  for (const [label, aliases] of fields) {
    const val = pickColumnValue(rowMap, aliases);
    if (val !== undefined && String(val).trim() !== '' && String(val).trim() !== '-') {
      parts.push(`${label}: ${String(val).trim()}`);
    }
  }
  return parts.length > 0 ? parts.join(' | ').slice(0, 260) : undefined;
}

function parsePurchasedStockRows(
  nonEmptyRows: Record<string, unknown>[],
  options: {
    receivedByFallback: string;
    deliveryMap: Map<string, MatchedDeliverySummary>;
  }
): ParsedOpeningStockRow[] {
  const results: ParsedOpeningStockRow[] = [];
  let expandedIdx = 0;

  nonEmptyRows.forEach((raw, srcIdx) => {
    const sourceRowIndex = srcIdx + 1;
    const rowMap: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      const nk = normalizeHeaderKey(k);
      if (nk) rowMap[nk] = v;
    }

    const rawDate = pickColumnValue(rowMap, ['date', 'receivedate', 'receiveddate', 'txdate', 'transactiondate']);
    const rawMot = pickColumnValue(rowMap, ['mot', 'movementtype', 'type']);
    const rawDev = pickColumnValue(rowMap, ['dev', 'deve', 'development', 'devcode', 'developmentcode']);
    const rawCustomer = pickColumnValue(rowMap, ['customer', 'customername', 'party']);
    const rawBuyer = pickColumnValue(rowMap, ['buyer', 'buyername']);
    const rawSalesOrder = pickColumnValue(rowMap, ['salesorder', 'so', 'sono', 'orderno']);
    const rawColor = pickColumnValue(rowMap, ['color', 'shade', 'colour']);
    const rawBatch = pickColumnValue(rowMap, ['batch', 'usedbatch', 'batchid', 'batchcode', 'batchno']);
    const rawLot = pickColumnValue(rowMap, ['lot', 'lotno', 'supplierlot', 'knittingpo', 'kpo']);
    const rawGrade = pickColumnValue(rowMap, ['grade', 'fabricgrade', 'receivegrade', 'quality']);

    const rawRcvdRoll = pickColumnValue(rowMap, ['rcvdrollqty', 'rcvdroll', 'rcvdrolls', 'receivedrollqty', 'roll', 'rolls']);
    const rawRcvdKg = pickColumnValue(rowMap, ['rcvdkgqty', 'rcvdkg', 'receivedkgqty', 'rcvdqty', 'kg', 'kgqty']);
    const rawDelRoll = pickColumnValue(rowMap, ['delrollqty', 'delroll', 'delrolls', 'deliveredrollqty']);
    const rawDelKg = pickColumnValue(rowMap, ['delkgqty', 'delkg', 'deliveredkgqty', 'delqty']);

    const motStr = String(rawMot ?? '').trim();
    const motLower = motStr.toLowerCase();
    const devStr = normalizeUpper(String(rawDev ?? ''));
    const lotAsPo = normalizeUpper(String(rawLot ?? ''));

    // Skip spreadsheet subtotal/summary rows above header or at bottom
    const rawDateText = String(rawDate ?? '').trim().toLowerCase();
    if ((!rawDateText && !motStr && !lotAsPo) || rawDateText.includes('total') || motLower === 'total') {
      return;
    }

    const parsedDate = parseSpreadsheetDate(rawDate);
    const rcvdKgRaw = parseNumericCell(rawRcvdKg);
    const rcvdRollRaw = parseNumericCell(rawRcvdRoll);
    const delKgRaw = parseNumericCell(rawDelKg);
    const delRollRaw = parseNumericCell(rawDelRoll);

    const hasRcvdKg = Number.isFinite(rcvdKgRaw) && rcvdKgRaw > 0;
    const hasDelKg = Number.isFinite(delKgRaw) && delKgRaw > 0;

    const isDeliveryMot =
      motLower.includes('delivery') ||
      motLower.includes('batching') ||
      motLower.includes('lab') ||
      motLower.includes('issue') ||
      (!hasRcvdKg && hasDelKg);
    const isLabDelivery = motLower.includes('lab');

    const batchLinesRaw = splitCellLines(rawBatch);
    const batchLines = batchLinesRaw.length > 0 ? batchLinesRaw : [''];
    const lineCount = batchLines.length;
    const expandedFromMultiLine = lineCount > 1;

    const customerResolved =
      String(rawCustomer ?? '').trim() || String(rawBuyer ?? '').trim();
    const salesOrder = rawSalesOrder !== undefined ? String(rawSalesOrder).trim().toUpperCase() : undefined;
    const color = rawColor !== undefined ? String(rawColor).trim().toUpperCase() : undefined;
    const remarks = buildPurchasedRemarks(rowMap);

    for (let i = 0; i < lineCount; i++) {
      expandedIdx += 1;
      const subLineIndex = i + 1;
      const rowLabel = expandedFromMultiLine ? `${sourceRowIndex}.${subLineIndex}` : `${sourceRowIndex}`;
      const errors: string[] = [];

      if (!parsedDate) {
        errors.push(`Date "${String(rawDate ?? '')}" is missing or invalid (use DD-MMM-YYYY or YYYY-MM-DD).`);
      }
      if (!lotAsPo) {
        errors.push('Lot (mapped to Knitting PO) is required.');
      }
      if (!devStr) {
        errors.push('Dev code is required.');
      }

      const batchUpper = normalizeUpper(batchLines[i] || '');
      const grade = inferPurchasedGrade(rawGrade, batchUpper, isLabDelivery);

      if (isDeliveryMot) {
        // Delivery-to-Batching or Delivery-to-Lab -> updates/creates DeliveryRecord and deducts from matching Receive lot
        if (!hasDelKg) {
          errors.push('Del. KG Qty must be > 0 for Delivery rows.');
        }

        const totalDelRolls =
          Number.isFinite(delRollRaw) && delRollRaw >= 1 ? Math.round(delRollRaw) : Math.max(1, lineCount);
        const delKg = round2(hasDelKg ? (expandedFromMultiLine ? delKgRaw / lineCount : delKgRaw) : 0);
        const delRolls = expandedFromMultiLine
          ? Math.max(1, Math.round(totalDelRolls / lineCount))
          : totalDelRolls;

        const effectiveBatch =
          batchUpper ||
          (parsedDate
            ? `LAB-${parsedDate.replace(/-/g, '')}-${(lotAsPo.replace(/[^A-Z0-9]/g, '').slice(0, 8) || 'LOT')}-${sourceRowIndex}`
            : `LAB-ROW${sourceRowIndex}`);

        if (!batchUpper && !isLabDelivery) {
          errors.push('Batch is missing for Delivery-to-Batching row (expected F / SF / A batch).');
        }

        const issue: ParsedDeliveryIssueRow = {
          grade,
          development: devStr || 'SAMPLE',
          customerName: normalizeReceiveCustomer(customerResolved, grade) || 'Customer',
          batch: effectiveBatch,
          deliveryDate: parsedDate,
          knittingPo: lotAsPo,
          rollQty: delRolls,
          kgQty: delKg,
          salesOrder: salesOrder || undefined,
          color: color || undefined,
          mot: motStr || 'Delivery-to-Batching',
          isLabDelivery,
          remarks,
        };

        const matchedDelivery = options.deliveryMap.get(effectiveBatch);

        results.push({
          rowIndex: expandedIdx,
          sourceRowIndex,
          subLineIndex,
          rowLabel,
          expandedFromMultiLine,
          rowKind: 'delivery-issue',
          raw,
          deliveryIssue: errors.length === 0 ? issue : undefined,
          matchedDelivery,
          errors,
          valid: errors.length === 0,
        });
      } else {
        // Received-From-supplier -> ReceiveRecord with isPurchasedStock=true, knittingPo=Lot, yarnLot=''
        if (!hasRcvdKg) {
          errors.push('Rcvd. KG Qty must be > 0 for Received-From-supplier rows.');
        }

        const totalRcvdRolls =
          Number.isFinite(rcvdRollRaw) && rcvdRollRaw >= 1 ? Math.round(rcvdRollRaw) : Math.max(1, lineCount);
        const recKg = round2(hasRcvdKg ? (expandedFromMultiLine ? rcvdKgRaw / lineCount : rcvdKgRaw) : 0);
        const recRolls = expandedFromMultiLine
          ? Math.max(1, Math.round(totalRcvdRolls / lineCount))
          : totalRcvdRolls;

        const matchedDelivery = batchUpper ? options.deliveryMap.get(batchUpper) : undefined;
        const batchDeliveryDate =
          matchedDelivery?.deliveryDate || (batchUpper ? parsedDate : '');

        const candidate = {
          grade,
          development: devStr || 'UNSPECIFIED',
          customerName: normalizeReceiveCustomer(customerResolved, grade),
          batch: batchUpper,
          batchDeliveryDate,
          knittingPo: lotAsPo,
          yarnLot: '', // Strictly blank per Purchased Stock DB merge rule
          rollQty: recRolls,
          kgQty: recKg,
          receiveDate: parsedDate,
          receivedBy: options.receivedByFallback || 'Admin',
          isOpeningStock: false,
          isPurchasedStock: true,
          remarks,
          salesOrder,
          color,
          hasExplicitDeliveryDate: Boolean(batchUpper && batchDeliveryDate),
        };

        if (errors.length === 0) {
          const schemaCheck = receiveCreateInputSchema.safeParse(candidate);
          if (!schemaCheck.success) {
            for (const issue of schemaCheck.error.issues) {
              errors.push(`${issue.path.join('.') || 'field'}: ${issue.message}`);
            }
          }
        }

        results.push({
          rowIndex: expandedIdx,
          sourceRowIndex,
          subLineIndex,
          rowLabel,
          expandedFromMultiLine,
          rowKind: 'receive',
          raw,
          normalized: errors.length === 0 ? candidate : undefined,
          matchedDelivery,
          dateTakenFromDelivery: Boolean(matchedDelivery?.deliveryDate),
          errors,
          valid: errors.length === 0,
        });
      }
    }
  });

  return results;
}

/**
 * Parses and normalizes bulk stock, opening stock, or purchased stock spreadsheet rows.
 * Supports:
 * - Standard template columns: Grade, Deve, Customer, Batch, Delivery Date, Knitting PO, Yarn Lot, Roll, KG (or Roll KG), Receive date
 * - Multi-line values inside Batch / Delivery Date (and optional Knitting PO / Yarn Lot / Roll / KG)
 * - Purchased Stock sheet (Date, MoT, Dev, Customer, Buyer, Sales Order, Color, Batch, Lot, Rcvd. Roll/KG Qty, Del. Roll/KG Qty)
 */
export function parseBulkStockRows(
  rawRows: Record<string, unknown>[],
  options: ParseBulkStockOptions = {}
): ParsedOpeningStockRow[] {
  const {
    receivedByFallback = 'Admin',
    uploadType = 'bulk-stock',
    deliveries = [],
    syncDatesFromMatchedDeliveries = true,
  } = options;

  const nonEmptyRows = rawRows.filter(row => {
    if (!row || typeof row !== 'object') return false;
    return Object.values(row).some(v => v !== undefined && v !== null && String(v).trim() !== '');
  });

  const deliveryMap = buildDeliveryLookupMap(deliveries);

  // Route to Purchased Stock parser if uploadType === 'purchased-stock' OR auto-detected MoT sheet
  if (uploadType === 'purchased-stock' || detectPurchasedStockSheet(nonEmptyRows)) {
    return parsePurchasedStockRows(nonEmptyRows, {
      receivedByFallback,
      deliveryMap,
    });
  }

  const defaultOpening = uploadType === 'opening-stock';
  const results: ParsedOpeningStockRow[] = [];
  let expandedIdx = 0;

  nonEmptyRows.forEach((raw, srcIdx) => {
    const sourceRowIndex = srcIdx + 1;
    const rowMap: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw)) {
      const nk = normalizeHeaderKey(k);
      if (nk) rowMap[nk] = v;
    }

    const rawGrade = pickColumnValue(rowMap, ['grade', 'fabricgrade', 'receivegrade', 'quality']);
    const grade = parseGradeValue(rawGrade);

    const rawDev = pickColumnValue(rowMap, ['deve', 'development', 'devcode', 'dev', 'developmentcode', 'fabriccode']);
    const rawCust = pickColumnValue(rowMap, ['customer', 'customername', 'buyer', 'party', 'buyername']);
    const rawBatch = pickColumnValue(rowMap, ['batch', 'usedbatch', 'batchid', 'batchcode', 'batchno', 'batches']);
    const rawPlanDate = pickColumnValue(rowMap, [
      'deliverydate',
      'batchdeliverydate',
      'deliveryplandate',
      'plandate',
      'committeddate',
      'targetdate',
    ]);
    const rawPo = pickColumnValue(rowMap, [
      'knittingpo',
      'knittingpono',
      'kpo',
      'po',
      'pono',
      'ponumber',
    ]);
    const rawYarn = pickColumnValue(rowMap, ['yarnlot', 'yarn', 'lot', 'lotno', 'yarnlotno']);
    const rawRolls = pickColumnValue(rowMap, ['roll', 'rolls', 'rollqty', 'totalrolls']);
    const rawKg = pickColumnValue(rowMap, ['kg', 'kgqty', 'qtykg', 'weight', 'weightkg', 'quantity']);
    const rawRollKgCombined = pickColumnValue(rowMap, [
      'rollkg',
      'rollskg',
      'rollsandkg',
      'rollqtykgqty',
    ]);
    const rawRecDate = pickColumnValue(rowMap, [
      'receivedate',
      'receiveddate',
      'openingdate',
      'date',
      'stockdate',
    ]);
    const rawRecBy = pickColumnValue(rowMap, ['receivedby', 'entryby', 'user']);
    const rawOpeningCol = pickColumnValue(rowMap, ['openingstock', 'isopeningstock', 'opening']);
    const rawRemarks = pickColumnValue(rowMap, ['remarks', 'remark', 'note', 'notes']);
    const rawSalesOrder = pickColumnValue(rowMap, ['salesorder', 'so', 'sono', 'orderno']);
    const rawColor = pickColumnValue(rowMap, ['color', 'shade', 'colour']);

    const batchLinesRaw = splitCellLines(rawBatch);
    const batchLines = batchLinesRaw.length > 0 ? batchLinesRaw : [''];
    const lineCount = batchLines.length;
    const expandedFromMultiLine = lineCount > 1;

    const planDateLines =
      typeof rawPlanDate === 'number' || rawPlanDate instanceof Date
        ? [parseSpreadsheetDate(rawPlanDate)].filter(Boolean)
        : splitCellLines(rawPlanDate);
    const poLines = splitCellLines(rawPo);
    const yarnLines = splitCellLines(rawYarn);
    const recDateLines =
      typeof rawRecDate === 'number' || rawRecDate instanceof Date
        ? [parseSpreadsheetDate(rawRecDate)].filter(Boolean)
        : splitCellLines(rawRecDate);

    // Resolve Roll & KG (either separate columns or combined "Roll KG" column)
    let rollLines = splitCellLines(rawRolls);
    let kgLines = splitCellLines(rawKg);
    const combinedLines = splitCellLines(rawRollKgCombined);

    if ((rollLines.length === 0 || kgLines.length === 0) && combinedLines.length > 0) {
      const parsedPairs = combinedLines.map(line => parseRollKgPair(line));
      if (rollLines.length === 0 && parsedPairs.every(p => p !== null)) {
        rollLines = parsedPairs.map(p => String(p!.rolls));
      }
      if (kgLines.length === 0 && parsedPairs.every(p => p !== null)) {
        kgLines = parsedPairs.map(p => String(p!.kg));
      }
    }

    // Pre-calculate batch Delivery matches for all sub-lines
    const matchedPerLine: (MatchedDeliverySummary | undefined)[] = batchLines.map(b =>
      deliveryMap.get(normalizeUpper(b))
    );

    // If multi-line and single total Roll/KG provided, split proportionally across matched deliveries or evenly
    let distributedRolls: number[] | null = null;
    let distributedKgs: number[] | null = null;
    let multiSplitRollError = '';
    let multiSplitKgError = '';

    if (expandedFromMultiLine) {
      if (rollLines.length === 1 && kgLines.length === 1) {
        const singleRolls = Math.round(parseNumericCell(rollLines[0]));
        const singleKg = round2(parseNumericCell(kgLines[0]));

        if (!Number.isFinite(singleRolls) || singleRolls < lineCount) {
          multiSplitRollError = `Roll Qty (${String(rollLines[0])}) must be >= ${lineCount} batches or entered on separate lines.`;
        } else if (!Number.isFinite(singleKg) || singleKg <= 0) {
          multiSplitKgError = 'KG Qty must be a number greater than 0.';
        } else {
          const allMatchedHaveKg = matchedPerLine.every(m => m && m.kgQty > 0);
          const weights = allMatchedHaveKg
            ? matchedPerLine.map(m => m!.kgQty)
            : Array(lineCount).fill(1);
          const dist = distributeRollsAndKg(singleRolls, singleKg, weights);
          distributedRolls = dist.rolls;
          distributedKgs = dist.kgs;
        }
      }
    }

    const rowIsOpeningStock = defaultOpening
      ? true
      : parseBooleanOpeningCell(rawOpeningCol, false);

    for (let i = 0; i < lineCount; i++) {
      expandedIdx += 1;
      const subLineIndex = i + 1;
      const rowLabel = expandedFromMultiLine ? `${sourceRowIndex}.${subLineIndex}` : `${sourceRowIndex}`;
      const errors: string[] = [];

      if (!grade) {
        errors.push(`Invalid Grade "${String(rawGrade ?? '')}" (must be A, B, C, D, or Sample).`);
      }

      const batchStr = normalizeUpper(batchLines[i] || '');
      const matchedDelivery = batchStr ? matchedPerLine[i] : undefined;

      // Delivery Date validation & auto-take from matched Delivered batch
      if (planDateLines.length > 1 && planDateLines.length !== lineCount) {
        errors.push(
          `Delivery Date has ${planDateLines.length} lines, expected 1 or ${lineCount} matching Batch lines.`
        );
      }

      const rawPlanToken =
        planDateLines.length === lineCount
          ? planDateLines[i]
          : planDateLines.length === 1
            ? planDateLines[0]
            : planDateLines.length > 0
              ? planDateLines[Math.min(i, planDateLines.length - 1)]
              : '';

      const sheetDeliveryDate = rawPlanToken ? parseSpreadsheetDate(rawPlanToken) : '';
      if (rawPlanToken && !sheetDeliveryDate) {
        errors.push(`Delivery Date "${rawPlanToken}" is invalid (use YYYY-MM-DD or DD/MM/YYYY).`);
      }

      let dateTakenFromDelivery = false;
      let batchDeliveryDate = sheetDeliveryDate;
      const matchedDeliveredDate =
        matchedDelivery && matchedDelivery.status === 'Delivered' ? matchedDelivery.deliveryDate : '';

      if (syncDatesFromMatchedDeliveries && matchedDeliveredDate) {
        batchDeliveryDate = matchedDeliveredDate;
        dateTakenFromDelivery = true;
      } else if (!batchDeliveryDate && matchedDelivery?.deliveryDate) {
        batchDeliveryDate = matchedDelivery.deliveryDate;
        dateTakenFromDelivery = true;
      }

      // Receive Date resolution
      const rawRecToken =
        recDateLines.length === lineCount
          ? recDateLines[i]
          : recDateLines.length === 1
            ? recDateLines[0]
            : recDateLines[0] ?? '';
      let receiveDate = rawRecToken ? parseSpreadsheetDate(rawRecToken) : '';
      if (!receiveDate && matchedDelivery?.deliveryDate) {
        // Fallback if Receive date omitted on an already-delivered matched row
        receiveDate = matchedDelivery.deliveryDate;
      }
      if (!receiveDate) {
        errors.push('Receive Date is missing or invalid (use YYYY-MM-DD).');
      }

      // Knitting PO & Yarn Lot
      if (poLines.length > 1 && poLines.length !== lineCount) {
        errors.push(`Knitting PO has ${poLines.length} lines, expected 1 or ${lineCount}.`);
      }
      const rawPoToken =
        poLines.length === lineCount ? poLines[i] : poLines.length > 0 ? poLines[0] : '';

      if (yarnLines.length > 1 && yarnLines.length !== lineCount) {
        errors.push(`Yarn Lot has ${yarnLines.length} lines, expected 1 or ${lineCount}.`);
      }
      const rawYarnToken =
        yarnLines.length === lineCount ? yarnLines[i] : yarnLines.length > 0 ? yarnLines[0] : '';

      // Roll & KG resolution
      let rollQtyNum = NaN;
      let kgQtyNum = NaN;

      if (distributedRolls && distributedKgs) {
        rollQtyNum = distributedRolls[i];
        kgQtyNum = distributedKgs[i];
      } else {
        if (multiSplitRollError) {
          errors.push(multiSplitRollError);
        } else if (rollLines.length > 1 && rollLines.length !== lineCount) {
          errors.push(`Roll column has ${rollLines.length} lines, expected 1 or ${lineCount}.`);
        } else {
          const rTok = rollLines.length === lineCount ? rollLines[i] : rollLines[0];
          rollQtyNum = Math.round(parseNumericCell(rTok));
          if (!Number.isFinite(rollQtyNum) || rollQtyNum < 1) {
            errors.push('Roll Qty must be a whole number >= 1.');
          }
        }

        if (multiSplitKgError) {
          errors.push(multiSplitKgError);
        } else if (kgLines.length > 1 && kgLines.length !== lineCount) {
          errors.push(`KG column has ${kgLines.length} lines, expected 1 or ${lineCount}.`);
        } else {
          const kTok = kgLines.length === lineCount ? kgLines[i] : kgLines[0];
          kgQtyNum = round2(parseNumericCell(kTok));
          if (!Number.isFinite(kgQtyNum) || kgQtyNum <= 0) {
            errors.push('KG Qty must be a number greater than 0.');
          }
        }
      }

      const resolvedGrade: ReceiveGrade = grade || 'A';
      let development = normalizeUpper(String(rawDev ?? ''));
      if (!development && resolvedGrade === 'Sample') {
        development = 'SAMPLE';
      }
      const customerName = normalizeReceiveCustomer(
        String(rawCust ?? '') || matchedDelivery?.customerName || '',
        resolvedGrade
      );
      const knittingPo = normalizeUpper(rawPoToken);
      const yarnLot = normalizeUpper(rawYarnToken);
      const receivedBy = String(rawRecBy ?? '').trim() || receivedByFallback;
      const remarks = rawRemarks !== undefined ? String(rawRemarks).trim() : undefined;
      const salesOrder = rawSalesOrder !== undefined ? String(rawSalesOrder).trim().toUpperCase() : undefined;
      const color = rawColor !== undefined ? String(rawColor).trim().toUpperCase() : undefined;

      const candidate = {
        grade: resolvedGrade,
        development,
        customerName,
        batch: batchStr,
        batchDeliveryDate,
        knittingPo,
        yarnLot,
        rollQty: rollQtyNum,
        kgQty: kgQtyNum,
        receiveDate,
        receivedBy,
        isOpeningStock: rowIsOpeningStock,
        isPurchasedStock: false,
        remarks: remarks || undefined,
        salesOrder: salesOrder || undefined,
        color: color || undefined,
        hasExplicitDeliveryDate: Boolean(batchStr && sheetDeliveryDate),
      };

      if (errors.length === 0) {
        const schemaCheck = receiveCreateInputSchema.safeParse(candidate);
        if (!schemaCheck.success) {
          for (const issue of schemaCheck.error.issues) {
            errors.push(`${issue.path.join('.') || 'field'}: ${issue.message}`);
          }
        }
      }

      results.push({
        rowIndex: expandedIdx,
        sourceRowIndex,
        subLineIndex,
        rowLabel,
        expandedFromMultiLine,
        rowKind: 'receive',
        raw,
        normalized: errors.length === 0 ? candidate : undefined,
        matchedDelivery,
        dateTakenFromDelivery,
        errors,
        valid: errors.length === 0,
      });
    }
  });

  return results;
}

/**
 * Extracts raw rows from an Excel/CSV sheet, automatically skipping any top summary/totals row
 * above the true table header (e.g., Purchased Stock sheets where row 1 has column totals).
 */
export function extractSheetRowsSmart(sheet: XLSX.WorkSheet): Record<string, unknown>[] {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    raw: true,
  });
  if (!Array.isArray(matrix) || matrix.length === 0) return [];

  const headerTokens = new Set([
    'date',
    'receivedate',
    'receiveddate',
    'mot',
    'grade',
    'dev',
    'deve',
    'development',
    'batch',
    'lot',
    'knittingpo',
    'yarnlot',
    'roll',
    'kg',
    'rollkg',
    'rcvdrollqty',
    'rcvdkgqty',
  ]);

  let headerRowIdx = 0;
  let bestScore = -1;
  const searchLimit = Math.min(matrix.length, 10);
  for (let r = 0; r < searchLimit; r++) {
    const row = matrix[r];
    if (!Array.isArray(row)) continue;
    let score = 0;
    for (const cell of row) {
      const nk = normalizeHeaderKey(String(cell ?? ''));
      if (headerTokens.has(nk)) score++;
    }
    if (score > bestScore && score >= 2) {
      bestScore = score;
      headerRowIdx = r;
    }
  }

  const headerCells = (matrix[headerRowIdx] || []).map((cell, idx) => {
    const text = String(cell ?? '').trim();
    return text || `Col_${idx + 1}`;
  });

  const out: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const cells = matrix[r];
    if (!Array.isArray(cells)) continue;
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    headerCells.forEach((h, cIdx) => {
      const v = cells[cIdx] !== undefined ? cells[cIdx] : '';
      if (v !== '' && v !== null && v !== undefined) hasValue = true;
      obj[h] = v;
    });
    if (hasValue) out.push(obj);
  }
  return out;
}

export function parseBulkStockWorkbook(
  buffer: ArrayBuffer,
  options: ParseBulkStockOptions = {}
): ParsedOpeningStockRow[] {
  const wb = XLSX.read(buffer, { type: 'array', cellDates: false });
  const firstSheetName = wb.SheetNames[0];
  if (!firstSheetName) return [];
  const sheet = wb.Sheets[firstSheetName];
  const rawRows = extractSheetRowsSmart(sheet);
  return parseBulkStockRows(rawRows, options);
}

export function summarizeParsedUploadRows(rows: ParsedOpeningStockRow[]): ParsedUploadSummary {
  const sourceRows = new Set<number>();
  const multiLineSourceRows = new Set<number>();
  let validCount = 0;
  let receiveValidCount = 0;
  let deliveryIssueCount = 0;
  let deliveryIssueKg = 0;
  let invalidCount = 0;
  let totalRolls = 0;
  let totalKg = 0;
  let matchedDeliveredCount = 0;
  let matchedDeliveredKg = 0;
  let matchedPendingCount = 0;

  for (const r of rows) {
    sourceRows.add(r.sourceRowIndex);
    if (r.expandedFromMultiLine) multiLineSourceRows.add(r.sourceRowIndex);
    if (r.valid && r.rowKind === 'delivery-issue' && r.deliveryIssue) {
      validCount++;
      deliveryIssueCount++;
      deliveryIssueKg = round2(deliveryIssueKg + r.deliveryIssue.kgQty);
    } else if (r.valid && r.normalized) {
      validCount++;
      receiveValidCount++;
      totalRolls += r.normalized.rollQty;
      totalKg = round2(totalKg + r.normalized.kgQty);
      if (r.matchedDelivery?.status === 'Delivered') {
        matchedDeliveredCount++;
        matchedDeliveredKg = round2(matchedDeliveredKg + r.normalized.kgQty);
      } else if (r.matchedDelivery?.status === 'Pending') {
        matchedPendingCount++;
      }
    } else {
      invalidCount++;
    }
  }

  return {
    sourceRowCount: sourceRows.size,
    expandedLotCount: rows.length,
    validCount,
    receiveValidCount,
    deliveryIssueCount,
    deliveryIssueKg,
    invalidCount,
    totalRolls,
    totalKg,
    matchedDeliveredCount,
    matchedDeliveredKg,
    matchedPendingCount,
    multiLineBatchRows: multiLineSourceRows.size,
  };
}

/**
 * Backwards-compatible wrapper for Opening Stock parsing.
 */
export function parseOpeningStockRows(
  rawRows: Record<string, unknown>[],
  receivedByFallback: string = 'Admin'
): ParsedOpeningStockRow[] {
  return parseBulkStockRows(rawRows, {
    receivedByFallback,
    uploadType: 'opening-stock',
  });
}

/**
 * Backwards-compatible wrapper for Opening Stock workbook parsing.
 */
export function parseOpeningStockWorkbook(
  buffer: ArrayBuffer,
  receivedByFallback: string = 'Admin'
): ParsedOpeningStockRow[] {
  return parseBulkStockWorkbook(buffer, {
    receivedByFallback,
    uploadType: 'opening-stock',
  });
}

