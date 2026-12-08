import { UserRole } from '../types';
import { extractLiteralDate } from '../services/formatters';

export interface DateEditCheckResult {
  allowed: boolean;
  error?: string;
}

function normalizeTimestampValue(val: string | null | undefined): string {
  return String(val ?? '').trim();
}

/**
 * Validates whether a user role is permitted to set receive/delivery dates when creating a batch.
 * Only Admins can set custom deliveredAt or arbitrary historical delivery timestamps on creation.
 */
export function validateCreateDatePermission(params: {
  role: UserRole;
  deliveredAt?: string | null;
  status?: 'Pending' | 'Delivered';
  todayYmd?: string;
}): DateEditCheckResult {
  if (params.role === 'admin') {
    return { allowed: true };
  }

  const delVal = normalizeTimestampValue(params.deliveredAt);
  if (delVal) {
    const today = params.todayYmd || extractLiteralDate(new Date().toISOString());
    const delDate = extractLiteralDate(delVal);
    if (params.status !== 'Delivered' || (today && delDate && delDate !== today)) {
      return {
        allowed: false,
        error: 'Forbidden: Only Admin users can set or modify Delivery Date.',
      };
    }
  }

  return { allowed: true };
}

/**
 * Validates single-record date modification permissions.
 * - Admin: can freely edit both receivedAt and deliveredAt.
 * - Editor: CANNOT change receivedAt or manually change deliveredAt.
 *   Editors are only allowed to clear deliveredAt (null) or stamp today's deliveredAt
 *   as part of a live Pending <-> Delivered 1-click status toggle.
 */
export function validateSingleRecordDatePermission(params: {
  role: UserRole;
  existing: {
    receivedAt?: string | null;
    deliveredAt?: string | null;
    status?: string;
  };
  updates: {
    receivedAt?: string | null;
    deliveredAt?: string | null;
    status?: string;
  };
  todayYmd?: string;
}): DateEditCheckResult {
  if (params.role === 'admin') {
    return { allowed: true };
  }

  const { existing, updates } = params;

  if (updates.receivedAt !== undefined) {
    const prevRec = normalizeTimestampValue(existing.receivedAt);
    const nextRec = normalizeTimestampValue(updates.receivedAt);
    if (nextRec !== prevRec) {
      return {
        allowed: false,
        error: 'Forbidden: Only Admin users can change Receive Date.',
      };
    }
  }

  if (updates.deliveredAt !== undefined) {
    const prevDel = normalizeTimestampValue(existing.deliveredAt);
    const nextDel = normalizeTimestampValue(updates.deliveredAt);

    if (nextDel !== prevDel) {
      const isPendingToDeliveredToggle =
        existing.status !== 'Delivered' && updates.status === 'Delivered';
      const isDeliveredToPendingReopen =
        existing.status === 'Delivered' && updates.status === 'Pending' && nextDel === '';

      if (!isPendingToDeliveredToggle && !isDeliveredToPendingReopen) {
        return {
          allowed: false,
          error: 'Forbidden: Only Admin users can change Delivery Date.',
        };
      }

      if (isPendingToDeliveredToggle && nextDel) {
        const today = params.todayYmd || extractLiteralDate(new Date().toISOString());
        const nextDate = extractLiteralDate(nextDel);
        if (today && nextDate && nextDate !== today) {
          return {
            allowed: false,
            error: 'Forbidden: Only Admin users can set a custom or backdated Delivery Date.',
          };
        }
      }
    }
  }

  return { allowed: true };
}

/**
 * Validates bulk-update payload date modification permissions.
 * Only Admin users can include receivedAt or deliveredAt modifications in bulk updates.
 */
export function validateBulkUpdateDatePermission(params: {
  role: UserRole;
  items: Array<{
    updates: {
      receivedAt?: string | null;
      deliveredAt?: string | null;
    };
  }>;
}): DateEditCheckResult {
  if (params.role === 'admin') {
    return { allowed: true };
  }

  for (const item of params.items) {
    if (item.updates.receivedAt !== undefined || item.updates.deliveredAt !== undefined) {
      return {
        allowed: false,
        error: 'Forbidden: Only Admin users can modify Receive Date or Delivery Date.',
      };
    }
  }

  return { allowed: true };
}
