import { z } from 'zod';
import { DeliveryRecord, OrderType, ReceiveGrade, ReceiveRecord } from '../types';
import { extractLiteralDate, isValidYYYYMMDD, round2 } from './formatters';

export const RECEIVE_GRADES: ReceiveGrade[] = ['A', 'B', 'C', 'D', 'Sample'];

export function normalizeUpper(val?: string | null): string {
  return (val || '').trim().toUpperCase();
}

export function normalizeReceiveCustomer(customerName: string | undefined | null, grade: ReceiveGrade): string {
  const trimmed = (customerName || '').trim();
  if (grade === 'Sample' && !trimmed) return 'R&D Sample';
  return trimmed;
}

export function normalizeReceiveDevelopment(development: string | undefined | null, grade: ReceiveGrade): string {
  if (grade === 'Sample') return 'Sample';
  const upper = normalizeUpper(development);
  return upper || 'UNSPECIFIED';
}

/**
 * Validates Knitting PO prefix:
 * - Purchased Stock (supplier lot merged into knittingPo): any non-empty Lot/PO is allowed
 * - Sample grade: must start with 'SK'
 * - Grades A, B, C, D: must start with 'K' (and not 'SK')
 */
export function validateKnittingPoPrefix(
  knittingPo: string,
  grade: ReceiveGrade,
  isPurchasedStock: boolean = false
): { valid: boolean; error?: string } {
  const norm = normalizeUpper(knittingPo);
  if (!norm) {
    return { valid: false, error: isPurchasedStock ? 'Supplier Lot / Knitting PO is required.' : 'Knitting PO is required.' };
  }
  if (isPurchasedStock) {
    return { valid: true };
  }
  if (grade === 'Sample') {
    if (!norm.startsWith('SK')) {
      return {
        valid: false,
        error: 'Sample grade Knitting PO must start with "SK" (e.g., SK260001).',
      };
    }
    return { valid: true };
  }
  if (!norm.startsWith('K') || norm.startsWith('SK')) {
    return {
      valid: false,
      error: `Grade ${grade} Knitting PO must start with "K" (not "SK").`,
    };
  }
  return { valid: true };
}

/**
 * Auto-switches Knitting PO prefix when toggling between Sample and Bulk grades (A-D),
 * mirroring the F <-> SF batch prefix convention.
 */
export function applyKnittingPoPrefixForGrade(knittingPo: string, grade: ReceiveGrade): string {
  const norm = normalizeUpper(knittingPo);
  if (!norm) {
    return grade === 'Sample' ? 'SK' : 'K';
  }
  if (grade === 'Sample') {
    if (norm.startsWith('SK')) return norm;
    if (norm.startsWith('K')) return `S${norm}`;
    return `SK${norm}`;
  } else {
    if (norm.startsWith('SK')) return norm.slice(1);
    if (norm.startsWith('K')) return norm;
    return `K${norm}`;
  }
}

export interface DuplicateCheckResult {
  isBlocked: boolean;
  isWarning: boolean;
  message?: string;
}

/**
 * Batch uniqueness validation (Section 2.1):
 * - Same (batch + knittingPo + yarnLot) with DIFFERENT receiveDate or kgQty -> non-blocking warning (partial lot).
 * - Exact duplicate of full key (batch + knittingPo + yarnLot + receiveDate + kgQty) -> blocking error.
 */
export function checkReceiveDuplicate(
  candidate: {
    batch: string;
    knittingPo: string;
    yarnLot: string;
    receiveDate: string;
    kgQty: number;
  },
  existingReceives: ReceiveRecord[],
  excludeId?: string
): DuplicateCheckResult {
  const batch = normalizeUpper(candidate.batch);
  const po = normalizeUpper(candidate.knittingPo);
  const yarnLot = normalizeUpper(candidate.yarnLot);
  const recDate = extractLiteralDate(candidate.receiveDate);
  const kg = round2(candidate.kgQty);

  if (!batch || !po) {
    return { isBlocked: false, isWarning: false };
  }

  let hasPartialLotMatch = false;

  for (const r of existingReceives) {
    if (excludeId && r.id === excludeId) continue;
    const rBatch = normalizeUpper(r.batch);
    const rPo = normalizeUpper(r.knittingPo);
    const rYarn = normalizeUpper(r.yarnLot);

    if (rBatch === batch && rPo === po && rYarn === yarnLot) {
      const rDate = extractLiteralDate(r.receiveDate);
      const rKg = round2(r.kgQty);
      if (rDate === recDate && rKg === kg) {
        return {
          isBlocked: true,
          isWarning: false,
          message: `Duplicate receive blocked: Batch ${batch} with Knitting PO ${po}, Yarn Lot ${yarnLot || '-'}, Date ${recDate}, and ${kg} KG already exists.`,
        };
      }
      hasPartialLotMatch = true;
    }
  }

  if (hasPartialLotMatch) {
    return {
      isBlocked: false,
      isWarning: true,
      message: `Partial lot notice: Batch ${batch} + PO ${po} + Yarn Lot ${yarnLot || '-'} already has another receive entry (different date or KG).`,
    };
  }

  return { isBlocked: false, isWarning: false };
}

export const receiveGradeSchema = z.enum(['A', 'B', 'C', 'D', 'Sample']);

const dateStringSchema = z
  .string()
  .trim()
  .refine(val => isValidYYYYMMDD(extractLiteralDate(val)), {
    message: 'Must be a valid YYYY-MM-DD date.',
  });

const optionalDateStringSchema = z
  .string()
  .trim()
  .refine(val => val === '' || isValidYYYYMMDD(extractLiteralDate(val)), {
    message: 'Must be a valid YYYY-MM-DD date or blank.',
  });

export const receiveCreateInputSchema = z
  .object({
    id: z.string().trim().min(1).optional(),
    sl: z.coerce.number().int().positive().optional(),
    grade: receiveGradeSchema,
    development: z.string().trim().min(1, 'Development code is required.'),
    customerName: z.string().trim().default(''),
    batch: z.string().trim().default(''),
    batchDeliveryDate: optionalDateStringSchema.default(''),
    knittingPo: z.string().trim().min(1, 'Knitting PO is required.'),
    yarnLot: z.string().trim().default(''),
    rollQty: z.coerce.number().int().min(1, 'Roll quantity must be at least 1.'),
    kgQty: z.coerce.number().positive('KG quantity must be greater than 0.'),
    receiveDate: dateStringSchema,
    receivedBy: z.string().trim().min(1).default('Admin'),
    isOpeningStock: z.boolean().default(false),
    isPurchasedStock: z.boolean().default(false),
    uploadTransactionId: z.string().trim().min(1).optional(),
    remarks: z.string().trim().optional(),
  })
  .superRefine((val, ctx) => {
    const check = validateKnittingPoPrefix(val.knittingPo, val.grade, Boolean(val.isPurchasedStock));
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['knittingPo'],
        message: check.error || 'Invalid Knitting PO prefix.',
      });
    }
  });

export const receiveUpdateFieldsSchema = z
  .object({
    sl: z.coerce.number().int().positive().optional(),
    grade: receiveGradeSchema.optional(),
    development: z.string().trim().min(1).optional(),
    customerName: z.string().trim().optional(),
    batch: z.string().trim().optional(),
    batchDeliveryDate: optionalDateStringSchema.optional(),
    knittingPo: z.string().trim().min(1).optional(),
    yarnLot: z.string().trim().optional(),
    rollQty: z.coerce.number().int().min(1).optional(),
    kgQty: z.coerce.number().positive().optional(),
    receiveDate: dateStringSchema.optional(),
    receivedBy: z.string().trim().min(1).optional(),
    isOpeningStock: z.boolean().optional(),
    isPurchasedStock: z.boolean().optional(),
    remarks: z.string().trim().optional(),
    isCancelled: z.boolean().optional(),
    cancelledAt: z.string().optional(),
    cancelledBy: z.string().optional(),
    cancelReason: z.string().optional(),
  })
  .strict();

export function sanitizeReceiveRecord(
  input: z.infer<typeof receiveCreateInputSchema>,
  existingReceives: ReceiveRecord[]
): ReceiveRecord {
  const maxSl = existingReceives.reduce((m, r) => Math.max(m, Number(r.sl) || 0), 0);
  const nowIso = new Date().toISOString();
  const grade = input.grade;
  const isPurchased = Boolean(input.isPurchasedStock);
  return {
    id: input.id || `rcv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sl: input.sl ?? maxSl + 1,
    grade,
    development: normalizeUpper(input.development),
    customerName: normalizeReceiveCustomer(input.customerName, grade),
    batch: normalizeUpper(input.batch),
    batchDeliveryDate: input.batchDeliveryDate ? extractLiteralDate(input.batchDeliveryDate) : '',
    knittingPo: normalizeUpper(input.knittingPo),
    yarnLot: isPurchased ? '' : normalizeUpper(input.yarnLot),
    rollQty: Math.round(input.rollQty),
    kgQty: round2(input.kgQty),
    receiveDate: extractLiteralDate(input.receiveDate),
    receivedBy: input.receivedBy.trim() || 'Admin',
    isOpeningStock: Boolean(input.isOpeningStock),
    ...(isPurchased ? { isPurchasedStock: true } : {}),
    uploadTransactionId: input.uploadTransactionId?.trim() || undefined,
    remarks: input.remarks?.trim() || undefined,
    isCancelled: false,
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
  };
}

/**
 * Resolves the effective Grade ('A' | 'B' | 'C' | 'D' | 'Sample') for a DeliveryRecord.
 * Legacy records without a `grade` field map 'Sample' -> 'Sample' and 'Bulk' -> 'A'.
 */
export function resolveDeliveryGrade(record: {
  grade?: ReceiveGrade | null;
  orderType?: OrderType | string | null;
}): ReceiveGrade {
  if (
    record.grade === 'A' ||
    record.grade === 'B' ||
    record.grade === 'C' ||
    record.grade === 'D' ||
    record.grade === 'Sample'
  ) {
    return record.grade;
  }
  return String(record.orderType || '').toLowerCase() === 'sample' ? 'Sample' : 'A';
}

export function isSampleDelivery(record: {
  grade?: ReceiveGrade | null;
  orderType?: OrderType | string | null;
}): boolean {
  return resolveDeliveryGrade(record) === 'Sample' || String(record.orderType || '').toLowerCase() === 'sample';
}

export function getDeliveryGradeLabel(grade: ReceiveGrade): string {
  return grade === 'Sample' ? 'Sample' : `Grade ${grade}`;
}

/**
 * Shared delivery search matcher supporting batch, development, customer, color,
 * SO#, grade ('A'..'Sample', 'Grade A'..'Grade D'), remarks, personnel, and
 * (when includeLinkedStock=true for Admin) linked receive Knitting PO / Yarn Lot / Receive Batch.
 */
export function matchesDeliverySearch(
  record: DeliveryRecord,
  rawQuery: string,
  includeLinkedStock: boolean = false
): boolean {
  const clean = (rawQuery || '').trim();
  if (!clean) return true;

  const lower = clean.toLowerCase();
  const grade = resolveDeliveryGrade(record);
  const gradeLabel = getDeliveryGradeLabel(grade).toLowerCase();

  // Exact "Grade X" or "Grade: X" query matches strictly by grade without substring noise
  const gradeQueryMatch = /^grade\s*:?\s*(a|b|c|d|sample)$/i.exec(clean);
  if (gradeQueryMatch) {
    return grade.toLowerCase() === gradeQueryMatch[1].toLowerCase();
  }

  const matchesCore =
    (record.batch || '').toLowerCase().includes(lower) ||
    (record.development || '').toLowerCase().includes(lower) ||
    (record.customerName || '').toLowerCase().includes(lower) ||
    (record.color || '').toLowerCase().includes(lower) ||
    (record.salesOrder || '').toLowerCase().includes(lower) ||
    (record.orderType || '').toLowerCase().includes(lower) ||
    (record.remarks || '').toLowerCase().includes(lower) ||
    (record.receivedBy || '').toLowerCase().includes(lower) ||
    (record.deliveredBy || '').toLowerCase().includes(lower) ||
    grade.toLowerCase() === lower ||
    gradeLabel.includes(lower);

  if (matchesCore) return true;

  if (includeLinkedStock && Array.isArray(record.linkedReceives)) {
    return record.linkedReceives.some(
      link =>
        (link.knittingPo || '').toLowerCase().includes(lower) ||
        (link.yarnLot || '').toLowerCase().includes(lower) ||
        (link.batch || '').toLowerCase().includes(lower)
    );
  }

  return false;
}

