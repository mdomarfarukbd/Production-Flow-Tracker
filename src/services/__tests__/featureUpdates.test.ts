import { describe, expect, it } from 'vitest';
import {
  validateCreateDatePermission,
  validateSingleRecordDatePermission,
  validateBulkUpdateDatePermission,
} from '../../server/deliveryAccessControl';
import {
  normalizePlTrackerUrl,
  buildPlPayloadFromRecord,
  buildPlCreationUrl,
  parseIncomingPlParams,
  parsePastedPlTransferInput,
} from '../plIntegration';
import { detectLiveRecordChanges } from '../liveUpdateTracker';
import { DeliveryRecord } from '../../types';

function makeRecord(overrides: Partial<DeliveryRecord> = {}): DeliveryRecord {
  return {
    id: 'rec-1',
    sl: 1,
    receivedAt: '2026-12-01 09:00:00',
    createdAt: '2026-12-01 09:00:00',
    deliveredAt: null,
    development: 'DEV-101',
    customerName: 'Apex Apparel',
    salesOrder: 'SO-2001',
    batch: 'B-5001',
    color: 'Navy',
    rollQty: 12,
    kgQty: 240.5,
    orderType: 'Bulk',
    grade: 'A',
    status: 'Pending',
    priority: 'Regular',
    remarks: 'Ready for dye',
    receivedBy: 'Admin',
    ...overrides,
  };
}

describe('Admin-only Receive & Delivery Date Access Control', () => {
  it('allows admin to create records with arbitrary delivery timestamps', () => {
    const res = validateCreateDatePermission({
      role: 'admin',
      deliveredAt: '2026-11-20 14:30:00',
      status: 'Delivered',
      todayYmd: '2026-12-06',
    });
    expect(res.allowed).toBe(true);
  });

  it('blocks non-admin from creating records with custom or backdated deliveredAt', () => {
    const res = validateCreateDatePermission({
      role: 'editor',
      deliveredAt: '2026-11-20 14:30:00',
      status: 'Delivered',
      todayYmd: '2026-12-06',
    });
    expect(res.allowed).toBe(false);
    expect(res.error).toContain('Only Admin');
  });

  it('blocks editor from changing receivedAt on existing records', () => {
    const res = validateSingleRecordDatePermission({
      role: 'editor',
      existing: { receivedAt: '2026-12-01 09:00:00', deliveredAt: null, status: 'Pending' },
      updates: { receivedAt: '2026-12-02 09:00:00' },
      todayYmd: '2026-12-06',
    });
    expect(res.allowed).toBe(false);
    expect(res.error).toContain('Receive Date');
  });

  it('permits editor 1-click today deliver toggle and reopen-to-pending', () => {
    const deliverToday = validateSingleRecordDatePermission({
      role: 'editor',
      existing: { receivedAt: '2026-12-01 09:00:00', deliveredAt: null, status: 'Pending' },
      updates: { status: 'Delivered', deliveredAt: '2026-12-06 11:00:00' },
      todayYmd: '2026-12-06',
    });
    expect(deliverToday.allowed).toBe(true);

    const reopen = validateSingleRecordDatePermission({
      role: 'editor',
      existing: { receivedAt: '2026-12-01 09:00:00', deliveredAt: '2026-12-06 11:00:00', status: 'Delivered' },
      updates: { status: 'Pending', deliveredAt: null },
      todayYmd: '2026-12-06',
    });
    expect(reopen.allowed).toBe(true);

    const backdatedToggle = validateSingleRecordDatePermission({
      role: 'editor',
      existing: { receivedAt: '2026-12-01 09:00:00', deliveredAt: null, status: 'Pending' },
      updates: { status: 'Delivered', deliveredAt: '2026-12-01 11:00:00' },
      todayYmd: '2026-12-06',
    });
    expect(backdatedToggle.allowed).toBe(false);
  });

  it('blocks editor from modifying receivedAt or deliveredAt in bulk updates, allows admin', () => {
    const editorRes = validateBulkUpdateDatePermission({
      role: 'editor',
      items: [{ updates: { receivedAt: '2026-12-03 08:00:00' } }],
    });
    expect(editorRes.allowed).toBe(false);

    const adminRes = validateBulkUpdateDatePermission({
      role: 'admin',
      items: [{ updates: { receivedAt: '2026-12-03 08:00:00', deliveredAt: '2026-12-05 15:00:00' } }],
    });
    expect(adminRes.allowed).toBe(true);
  });
});

describe('PL Tracker Bi-Directional Integration', () => {
  it('normalizes PL tracker base URLs cleanly', () => {
    expect(normalizePlTrackerUrl('pl.example.com/new')).toBe('https://pl.example.com/new');
    expect(normalizePlTrackerUrl('https://pl.example.com/?view=new')).toBe('https://pl.example.com/?view=new');
    expect(normalizePlTrackerUrl('   ')).toBe('');
  });

  it('builds PL creation URL with all available batch fields and linked stock metadata', () => {
    const rec = makeRecord({
      grade: 'Sample',
      orderType: 'Sample',
      batch: 'SF-900',
      deliveredAt: '2026-12-04 16:45:00',
      status: 'Delivered',
    });
    const url = buildPlCreationUrl('https://pl.example.com/entry', rec, [
      { receiveId: 'rcv-1', batch: 'SF-900', knittingPo: 'KP-77', yarnLot: 'YL-88', usedKg: 120, usedRolls: 6 },
    ]);

    expect(url).toContain('https://pl.example.com/entry?');
    const parsed = new URL(url);
    expect(parsed.searchParams.get('batch')).toBe('SF-900');
    expect(parsed.searchParams.get('development')).toBe('DEV-101');
    expect(parsed.searchParams.get('customerName')).toBe('Apex Apparel');
    expect(parsed.searchParams.get('knittingPo')).toBe('KP-77');
    expect(parsed.searchParams.get('yarnLot')).toBe('YL-88');
    expect(parsed.searchParams.get('grade')).toBe('Sample');
    expect(parsed.searchParams.get('deliveryDate')).toBe('2026-12-04');

    const payload = buildPlPayloadFromRecord(rec);
    expect(payload.orderType).toBe('Sample');
    expect(payload.receiveDate).toBe('2026-12-01');
  });

  it('parses incoming PL URL query params and JSON payloads', () => {
    const fromQuery = parseIncomingPlParams(
      '?source=pl-tracker&batch=b-778&development=dev-99&customer=Zara&rolls=10&kg=215.4&grade=B'
    );
    expect(fromQuery).not.toBeNull();
    expect(fromQuery?.batch).toBe('B-778');
    expect(fromQuery?.development).toBe('DEV-99');
    expect(fromQuery?.customerName).toBe('Zara');
    expect(fromQuery?.rollQty).toBe(10);
    expect(fromQuery?.kgQty).toBe(215.4);
    expect(fromQuery?.grade).toBe('B');

    const jsonEncoded = encodeURIComponent(
      JSON.stringify({ batch: 'SF-12', dev: 'DEV-400', customerName: 'H&M', kgQty: 88 })
    );
    const fromJsonParam = parseIncomingPlParams(`?plData=${jsonEncoded}`);
    expect(fromJsonParam?.batch).toBe('SF-12');
    expect(fromJsonParam?.grade).toBe('Sample');
    expect(fromJsonParam?.orderType).toBe('Sample');
  });

  it('parses pasted PL URLs, JSON arrays, TSV rows, and Key:Value blocks', () => {
    const tsv = [
      'Batch\tDevelopment\tCustomer\tRolls\tKG\tGrade',
      'B-1001\tDEV-12\tGap\t5\t110.25\tA',
      'SF-2002\tDEV-13\tNext\t2\t42\tSample',
    ].join('\n');
    const tsvRows = parsePastedPlTransferInput(tsv);
    expect(tsvRows).toHaveLength(2);
    expect(tsvRows[0].batch).toBe('B-1001');
    expect(tsvRows[1].grade).toBe('Sample');

    const kv = parsePastedPlTransferInput('Batch: B-555\nDevelopment: DEV-88\nCustomer: Mango\nKG: 320');
    expect(kv).toHaveLength(1);
    expect(kv[0].batch).toBe('B-555');
    expect(kv[0].kgQty).toBe(320);
  });
});

describe('Live Dashboard Update Diff Detection', () => {
  it('returns no changes when records and stock are identical', () => {
    const r1 = makeRecord();
    const diff = detectLiveRecordChanges([r1], [{ ...r1 }], { enabled: true, closingKg: 500 }, { enabled: true, closingKg: 500 });
    expect(diff.hasAnyChange).toBe(false);
    expect(diff.changeCount).toBe(0);
    expect(diff.changedSummaryKeys.size).toBe(0);
  });

  it('flags changed record IDs, dates, months, and KPI summary keys on live updates', () => {
    const prev = [makeRecord({ id: 'r1', status: 'Pending', kgQty: 200, receivedAt: '2026-12-01 08:00:00', deliveredAt: null })];
    const next = [
      makeRecord({
        id: 'r1',
        status: 'Delivered',
        kgQty: 200,
        receivedAt: '2026-12-01 08:00:00',
        deliveredAt: '2026-12-06 10:15:00',
      }),
    ];

    const diff = detectLiveRecordChanges(prev, next, { enabled: true, closingKg: 500 }, { enabled: true, closingKg: 420 });
    expect(diff.hasAnyChange).toBe(true);
    expect(diff.changedRecordIds.has('r1')).toBe(true);
    expect(diff.changedDates.has('2026-12-06')).toBe(true);
    expect(diff.changedMonths.has('2026-12')).toBe(true);
    expect(diff.changedSummaryKeys.has('delivered')).toBe(true);
    expect(diff.changedSummaryKeys.has('pending')).toBe(true);
    expect(diff.changedSummaryKeys.has('stock')).toBe(true);
  });
});
