import { DeliveryRecord, DeliveryStockLink, ReceiveGrade } from '../types';
import { extractLiteralDate } from './formatters';
import { resolveDeliveryGrade } from './receiveValidation';

export interface PlHandoffPayload {
  source: 'production-flow-tracker';
  mode: 'create-pl';
  batch: string;
  development: string;
  customerName: string;
  salesOrder: string;
  color: string;
  grade: ReceiveGrade;
  orderType: 'Bulk' | 'Sample';
  rollQty: number;
  kgQty: number;
  receivedAt: string;
  receiveDate: string;
  deliveredAt: string;
  deliveryDate: string;
  status: 'Pending' | 'Delivered';
  priority: 'Regular' | 'High' | 'Hold';
  remarks: string;
  knittingPo: string;
  yarnLot: string;
  sl?: number;
}

export interface IncomingPlImportItem {
  batch: string;
  development: string;
  customerName?: string;
  salesOrder?: string;
  color?: string;
  grade?: ReceiveGrade;
  orderType?: 'Bulk' | 'Sample';
  rollQty?: number;
  kgQty?: number;
  receivedAt?: string;
  deliveredAt?: string;
  priority?: 'Regular' | 'High' | 'Hold';
  remarks?: string;
  knittingPo?: string;
  yarnLot?: string;
}

/**
 * Normalizes a base URL entered by the user/admin for external PL Creation / PL Tracker integration.
 */
export function normalizePlTrackerUrl(rawUrl: string | undefined | null): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/')) return trimmed;
  return `https://${trimmed}`;
}

/**
 * Extracts clean PL handoff fields from an edited or in-progress delivery batch + linked stock lots.
 */
export function buildPlPayloadFromRecord(
  record: Partial<DeliveryRecord>,
  linkedReceives?: DeliveryStockLink[]
): PlHandoffPayload {
  const grade = resolveDeliveryGrade({
    grade: record.grade,
    orderType: record.orderType || 'Bulk',
  });
  const orderType: 'Bulk' | 'Sample' = grade === 'Sample' ? 'Sample' : 'Bulk';
  const links = Array.isArray(linkedReceives)
    ? linkedReceives
    : Array.isArray(record.linkedReceives)
    ? record.linkedReceives
    : [];

  const knittingPos = Array.from(
    new Set(links.map(l => String(l.knittingPo || '').trim().toUpperCase()).filter(Boolean))
  ).join(', ');
  const yarnLots = Array.from(
    new Set(links.map(l => String(l.yarnLot || '').trim().toUpperCase()).filter(Boolean))
  ).join(', ');

  const receivedAt = String(record.receivedAt || '').trim();
  const deliveredAt = String(record.deliveredAt || '').trim();

  return {
    source: 'production-flow-tracker',
    mode: 'create-pl',
    batch: String(record.batch || '').trim().toUpperCase(),
    development: String(record.development || '').trim().toUpperCase(),
    customerName: String(record.customerName || '').trim(),
    salesOrder: String(record.salesOrder || '').trim().toUpperCase(),
    color: String(record.color || '').trim(),
    grade,
    orderType,
    rollQty: Math.max(0, Math.round(Number(record.rollQty) || 0)),
    kgQty: Math.round((Number(record.kgQty) || 0) * 100) / 100,
    receivedAt,
    receiveDate: extractLiteralDate(receivedAt) || '',
    deliveredAt,
    deliveryDate: extractLiteralDate(deliveredAt) || '',
    status: record.status === 'Delivered' ? 'Delivered' : 'Pending',
    priority:
      record.priority === 'High' || record.priority === 'Hold' ? record.priority : 'Regular',
    remarks: record.remarks && record.remarks !== '-' ? String(record.remarks).trim() : '',
    knittingPo: knittingPos,
    yarnLot: yarnLots,
    sl: typeof record.sl === 'number' ? record.sl : undefined,
  };
}

/**
 * Builds the full external PL Creation URL with structured query params so the PL Tracker
 * automatically grabs every available field of the batch.
 */
export function buildPlCreationUrl(
  baseUrl: string,
  record: Partial<DeliveryRecord>,
  linkedReceives?: DeliveryStockLink[]
): string {
  const normalizedBase = normalizePlTrackerUrl(baseUrl);
  if (!normalizedBase) return '';

  const payload = buildPlPayloadFromRecord(record, linkedReceives);
  const params = new URLSearchParams();

  params.set('source', payload.source);
  params.set('mode', payload.mode);
  if (payload.batch) params.set('batch', payload.batch);
  if (payload.development) params.set('development', payload.development);
  if (payload.customerName) {
    params.set('customerName', payload.customerName);
    params.set('customer', payload.customerName);
  }
  if (payload.salesOrder) params.set('salesOrder', payload.salesOrder);
  if (payload.color) params.set('color', payload.color);
  params.set('grade', payload.grade);
  params.set('orderType', payload.orderType);
  if (payload.rollQty > 0) params.set('rollQty', String(payload.rollQty));
  if (payload.kgQty > 0) params.set('kgQty', String(payload.kgQty));
  if (payload.receivedAt) params.set('receivedAt', payload.receivedAt);
  if (payload.receiveDate) params.set('receiveDate', payload.receiveDate);
  if (payload.deliveredAt) params.set('deliveredAt', payload.deliveredAt);
  if (payload.deliveryDate) params.set('deliveryDate', payload.deliveryDate);
  params.set('status', payload.status);
  params.set('priority', payload.priority);
  if (payload.remarks) params.set('remarks', payload.remarks);
  if (payload.knittingPo) params.set('knittingPo', payload.knittingPo);
  if (payload.yarnLot) params.set('yarnLot', payload.yarnLot);
  if (payload.sl !== undefined) params.set('sl', String(payload.sl));
  params.set('plPayload', JSON.stringify(payload));

  const separator = normalizedBase.includes('?') ? '&' : '?';
  return `${normalizedBase}${separator}${params.toString()}`;
}

function normalizeIncomingGrade(rawGrade: unknown, rawOrderType: unknown, batch: string): ReceiveGrade {
  const g = String(rawGrade || '').trim().toUpperCase();
  if (g === 'A' || g === 'B' || g === 'C' || g === 'D') return g;
  if (g === 'SAMPLE' || String(rawOrderType || '').trim().toUpperCase() === 'SAMPLE') return 'Sample';
  if (batch.toUpperCase().startsWith('SF')) return 'Sample';
  return 'A';
}

function mapRawObjectToPlItem(obj: Record<string, unknown>): IncomingPlImportItem | null {
  const getStr = (...keys: string[]) => {
    for (const k of keys) {
      if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') {
        return String(obj[k]).trim();
      }
      const lowerKey = Object.keys(obj).find(ok => ok.toLowerCase() === k.toLowerCase());
      if (lowerKey && obj[lowerKey] !== undefined && obj[lowerKey] !== null && String(obj[lowerKey]).trim() !== '') {
        return String(obj[lowerKey]).trim();
      }
    }
    return '';
  };

  const batch = getStr('batch', 'batchNo', 'batch_no', 'batchNumber').toUpperCase();
  const development = getStr('development', 'dev', 'devCode', 'style', 'fabricCode').toUpperCase();
  const customerName = getStr('customerName', 'customer', 'buyer', 'party', 'client');
  const salesOrder = getStr('salesOrder', 'so', 'soNo', 'sales_order').toUpperCase();
  const color = getStr('color', 'shade');
  const rollRaw = getStr('rollQty', 'rolls', 'roll', 'roll_qty');
  const kgRaw = getStr('kgQty', 'kg', 'qty', 'weight', 'kg_qty');
  const receivedAt = getStr('receivedAt', 'receiveDate', 'receive_date', 'date');
  const deliveredAt = getStr('deliveredAt', 'deliveryDate', 'delivery_date');
  const remarks = getStr('remarks', 'note', 'notes', 'plNo', 'plNumber');
  const knittingPo = getStr('knittingPo', 'po', 'knitting_po').toUpperCase();
  const yarnLot = getStr('yarnLot', 'lot', 'yarn_lot').toUpperCase();
  const priorityRaw = getStr('priority');
  const grade = normalizeIncomingGrade(getStr('grade'), getStr('orderType'), batch);

  if (!batch && !development && !customerName && !kgRaw) {
    return null;
  }

  const rollQty = rollRaw ? Math.max(0, Math.round(Number(rollRaw))) : undefined;
  const kgQty = kgRaw ? Math.max(0, Math.round(Number(kgRaw) * 100) / 100) : undefined;
  const priority: 'Regular' | 'High' | 'Hold' | undefined =
    priorityRaw.toLowerCase() === 'high'
      ? 'High'
      : priorityRaw.toLowerCase() === 'hold'
      ? 'Hold'
      : priorityRaw.toLowerCase() === 'regular'
      ? 'Regular'
      : undefined;

  return {
    batch,
    development,
    customerName: customerName || undefined,
    salesOrder: salesOrder || undefined,
    color: color || undefined,
    grade,
    orderType: grade === 'Sample' ? 'Sample' : 'Bulk',
    rollQty: rollQty && !isNaN(rollQty) && rollQty > 0 ? rollQty : undefined,
    kgQty: kgQty && !isNaN(kgQty) && kgQty > 0 ? kgQty : undefined,
    receivedAt: receivedAt || undefined,
    deliveredAt: deliveredAt || undefined,
    priority,
    remarks: remarks || undefined,
    knittingPo: knittingPo || undefined,
    yarnLot: yarnLot || undefined,
  };
}

/**
 * Parses incoming PL Tracker data from URL query string / hash params.
 * Supports:
 * - ?plData=<json> / ?data=<json> / ?payload=<json>
 * - Direct fields ?batch=...&development=...&customerName=...
 */
export function parseIncomingPlParams(search: string, hash = ''): IncomingPlImportItem | null {
  const combinedQueries: URLSearchParams[] = [];
  if (search) {
    combinedQueries.push(new URLSearchParams(search.startsWith('?') ? search.slice(1) : search));
  }
  if (hash && hash.includes('?')) {
    combinedQueries.push(new URLSearchParams(hash.split('?')[1] || ''));
  }

  for (const params of combinedQueries) {
    const jsonRaw =
      params.get('plData') || params.get('plPayload') || params.get('data') || params.get('payload');
    if (jsonRaw) {
      try {
        const parsed = JSON.parse(jsonRaw);
        const first = Array.isArray(parsed) ? parsed[0] : parsed;
        if (first && typeof first === 'object') {
          const mapped = mapRawObjectToPlItem(first as Record<string, unknown>);
          if (mapped) return mapped;
        }
      } catch {
        // Fall through to key/value parsing
      }
    }

    const rawObj: Record<string, unknown> = {};
    params.forEach((v, k) => {
      rawObj[k] = v;
    });

    const hasPlMarker =
      params.has('batch') ||
      params.has('development') ||
      params.get('from') === 'pl' ||
      params.get('source') === 'pl-tracker' ||
      params.get('action') === 'add-from-pl';

    if (hasPlMarker) {
      const mapped = mapRawObjectToPlItem(rawObj);
      if (mapped) return mapped;
    }
  }

  return null;
}

/**
 * Parses pasted text from PL Tracker (supports a full PL handoff URL, JSON object/array, or tab/CSV lines).
 */
export function parsePastedPlTransferInput(rawText: string): IncomingPlImportItem[] {
  const text = String(rawText || '').trim();
  if (!text) return [];

  // 1. Check if user pasted a URL containing query parameters
  if (/^https?:\/\//i.test(text) || text.startsWith('?') || text.includes('batch=')) {
    const qIndex = text.indexOf('?');
    if (qIndex >= 0) {
      const parsed = parseIncomingPlParams(text.slice(qIndex));
      if (parsed) return [parsed];
    }
  }

  // 2. Check if JSON object or array
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .map(item =>
          item && typeof item === 'object'
            ? mapRawObjectToPlItem(item as Record<string, unknown>)
            : null
        )
        .filter((x): x is IncomingPlImportItem => Boolean(x));
    } catch {
      // Fall through to tabular parse
    }
  }

  // 3. Tabular / CSV (header row + data rows, e.g. copied from PL Tracker Excel/table)
  const lines = text
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  const delimiter = lines[0].includes('\t') ? '\t' : ',';
  const splitLine = (line: string) => line.split(delimiter).map(c => c.trim());

  if (lines.length >= 2) {
    const headers = splitLine(lines[0]).map(h =>
      h.toLowerCase().replace(/[^a-z0-9]/g, '')
    );
    const hasHeaderKeywords = headers.some(h =>
      ['batch', 'batchno', 'development', 'dev', 'customer', 'kg', 'roll', 'rolls', 'grade'].includes(h)
    );
    if (hasHeaderKeywords) {
      const items: IncomingPlImportItem[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = splitLine(lines[i]);
        const rowObj: Record<string, unknown> = {};
        headers.forEach((h, idx) => {
          if (cols[idx] !== undefined && cols[idx] !== '') {
            rowObj[h] = cols[idx];
          }
        });
        const mapped = mapRawObjectToPlItem(rowObj);
        if (mapped) items.push(mapped);
      }
      if (items.length > 0) return items;
    }
  }

  // 4. Key: Value lines (single entry)
  const kvObj: Record<string, unknown> = {};
  for (const line of lines) {
    const match = line.match(/^([A-Za-z0-9 _-]+?)\s*[:=]\s*(.+)$/);
    if (match) {
      const cleanKey = match[1].toLowerCase().replace(/[^a-z0-9]/g, '');
      kvObj[cleanKey] = match[2].trim();
    }
  }
  const singleKv = mapRawObjectToPlItem(kvObj);
  if (singleKv) return [singleKv];

  return [];
}
