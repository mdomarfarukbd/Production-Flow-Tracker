import { ReceiveRecord } from '../../types';

export interface OpeningStockImportRowResult {
  rowIndex: number;
  batch: string;
  reason: string;
}

export interface ImportOpeningStockOptions {
  forceOpeningStock?: boolean;
  uploadTransactionId?: string;
}

export interface ImportOpeningStockResult {
  addedCount: number;
  mergedCount: number;
  rejected: OpeningStockImportRowResult[];
  receives: ReceiveRecord[];
  affectedReceives: ReceiveRecord[];
}

export interface AddReceiveResult {
  receive: ReceiveRecord;
  warning?: string;
  receives: ReceiveRecord[];
}

export interface UpdateSingleReceiveResult {
  status: 'ok' | 'not_found' | 'conflict' | 'validation_error' | 'duplicate';
  receive?: ReceiveRecord;
  latestRecord?: ReceiveRecord;
  error?: string;
}

export interface ReceivesRepository {
  getAll(): ReceiveRecord[];
  replaceAll(receives: ReceiveRecord[]): ReceiveRecord[];
  add(input: unknown): AddReceiveResult;
  updateSingle(
    id: string,
    updates: unknown,
    expectedVersion?: number
  ): UpdateSingleReceiveResult;
  bulkDelete(ids: string[]): { deletedCount: number; receives: ReceiveRecord[] };
  bulkUpdate(
    ids: string[],
    updates: unknown
  ): { updatedCount: number; receives: ReceiveRecord[] };
  importOpeningStock(
    rows: unknown[],
    options?: ImportOpeningStockOptions
  ): ImportOpeningStockResult;
  reset(): ReceiveRecord[];
}
