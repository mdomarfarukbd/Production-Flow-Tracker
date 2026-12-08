import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import { DeliveryRecord, ReceiveRecord } from '../../types';
import {
  computeOverdueVsPlan,
  computeReceiveAging,
  computeStockMovement,
  computeStockPosition,
} from '../stockService';
import {
  buildOverdueVsPlanWorkbook,
  buildReceiveAgingWorkbook,
  buildStockMovementWorkbook,
  buildStockPositionWorkbook,
} from '../exportService';

const sampleReceives: ReceiveRecord[] = [
  {
    id: 'rcv-1',
    sl: 1,
    grade: 'A',
    development: 'PVPEEL002D',
    customerName: 'DIVINE INTIMATES LTD.',
    batch: 'F260101',
    batchDeliveryDate: '2026-10-18',
    knittingPo: 'K26001',
    yarnLot: 'YL-10',
    rollQty: 10,
    kgQty: 250,
    receiveDate: '2026-10-01',
    receivedBy: 'Admin',
    isOpeningStock: false,
    createdAt: '2026-10-01 09:00:00',
  },
  {
    id: 'rcv-2',
    sl: 2,
    grade: 'Sample',
    development: 'SDEV-99',
    customerName: 'R&D Sample',
    batch: 'SF26005',
    batchDeliveryDate: '2026-10-20',
    knittingPo: 'SK26005',
    yarnLot: 'YL-S1',
    rollQty: 2,
    kgQty: 40,
    receiveDate: '2026-10-10',
    receivedBy: 'Admin',
    isOpeningStock: false,
    createdAt: '2026-10-10 10:00:00',
  },
  {
    id: 'rcv-3',
    sl: 3,
    grade: 'B',
    development: 'SCMOZ0410B',
    customerName: 'GMA',
    batch: 'F260202',
    batchDeliveryDate: '2026-10-22',
    knittingPo: 'K26002',
    yarnLot: 'YL-20',
    rollQty: 5,
    kgQty: 100,
    receiveDate: '2026-10-15',
    receivedBy: 'Admin',
    isOpeningStock: true,
    createdAt: '2026-10-15 08:00:00',
  },
];

const sampleDeliveries: DeliveryRecord[] = [
  {
    id: 'del-1',
    sl: 1,
    orderType: 'Bulk',
    development: 'PVPEEL002D',
    batch: 'F260101',
    customerName: 'DIVINE INTIMATES LTD.',
    rollQty: 4,
    kgQty: 100,
    priority: 'Regular',
    receivedAt: '2026-10-05 10:00:00',
    receivedBy: 'Admin',
    status: 'Delivered',
    deliveredAt: '2026-10-06 14:00:00',
    deliveredBy: 'Admin',
    createdAt: '2026-10-05 10:00:00',
  },
];

describe('Phase 4 Stock & Aging Workbook Exports', () => {
  it('buildStockPositionWorkbook creates all 5 sheets with Sample consolidated in By Development', () => {
    const pos = computeStockPosition(sampleReceives, sampleDeliveries, '2026-10-20');
    const wb = buildStockPositionWorkbook(pos);

    expect(wb.SheetNames).toEqual([
      'Overview',
      'By Grade',
      'By Development',
      'By Customer',
      'By Batch',
    ]);

    const overview = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Overview']);
    expect(overview).toHaveLength(1);
    expect(overview[0]['Closing Stock (KG)']).toBe(290);
    expect(overview[0]['Opening Stock (KG)']).toBe(100);
    expect(overview[0]['Received (KG)']).toBe(290);
    expect(overview[0]['FIFO Delivered (KG)']).toBe(100);

    const byDev = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['By Development']);
    const devNames = byDev.map(r => r['Development']);
    expect(devNames).toContain('Sample');
    expect(devNames).not.toContain('SDEV-99');

    // Auto-fit column widths populated
    expect(wb.Sheets['By Customer']['!cols']?.length).toBeGreaterThan(0);
  });

  it('buildReceiveAgingWorkbook exports all 6 buckets and 7 sheets with accurate aging detail', () => {
    const aging = computeReceiveAging(sampleReceives, sampleDeliveries, '2026-10-20');
    const wb = buildReceiveAgingWorkbook(aging);

    expect(wb.SheetNames).toEqual([
      'Aging Buckets',
      'Aging Detail',
      'By Grade',
      'By Development',
      'By Customer',
      'By Knitting PO',
      'By Yarn Lot',
    ]);

    const buckets = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Aging Buckets']);
    expect(buckets).toHaveLength(6);

    const detail = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Aging Detail']);
    expect(detail).toHaveLength(3);
    // Oldest first: F260101 received 2026-10-01 -> 19 days as of 2026-10-20, Partial status
    expect(detail[0]['Batch']).toBe('F260101');
    expect(detail[0]['Age (Days)']).toBe(19);
    expect(detail[0]['Status']).toBe('Partial');
    expect(detail[0]['Balance KG']).toBe(150);
  });

  it('buildOverdueVsPlanWorkbook classifies overdue, due today, and due soon into sheets', () => {
    const overdue = computeOverdueVsPlan(sampleReceives, '2026-10-20', sampleDeliveries);
    const wb = buildOverdueVsPlanWorkbook(overdue);

    expect(wb.SheetNames).toEqual(['Customer Risk', 'Overdue', 'Due Today', 'Due Soon']);

    const overdueSheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Overdue']);
    expect(overdueSheet).toHaveLength(1);
    expect(overdueSheet[0]['Batch']).toBe('F260101');
    expect(overdueSheet[0]['Days Overdue / Diff']).toBe(2);

    const dueTodaySheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Due Today']);
    expect(dueTodaySheet).toHaveLength(1);
    expect(dueTodaySheet[0]['Batch']).toBe('SF26005');

    const dueSoonSheet = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Due Soon']);
    expect(dueSoonSheet).toHaveLength(1);
    expect(dueSoonSheet[0]['Batch']).toBe('F260202');
  });

  it('buildStockMovementWorkbook builds Daily and Monthly sheets preserving closing stock identity', () => {
    const movement = computeStockMovement(sampleReceives, sampleDeliveries, '2026-10-01', '2026-10-20');
    const wb = buildStockMovementWorkbook(movement.daily, movement.monthly);

    expect(wb.SheetNames).toEqual(['Daily Movement', 'Monthly Movement']);
    const daily = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets['Daily Movement']);
    expect(daily).toHaveLength(20);
    const oct20 = daily[daily.length - 1];
    expect(oct20['Period']).toBe('2026-10-20');
    expect(oct20['Closing KG']).toBe(290);
  });
});
