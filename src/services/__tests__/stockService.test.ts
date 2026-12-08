import { describe, expect, it } from 'vitest';
import { DeliveryRecord, ReceiveRecord } from '../../types';
import {
  allocateDeliveriesToReceives,
  computeGradeMix,
  computeOverdueVsPlan,
  computeReceiveAging,
  computeStockMovement,
  computeStockPosition,
} from '../stockService';
import {
  applyKnittingPoPrefixForGrade,
  checkReceiveDuplicate,
  isSampleDelivery,
  matchesDeliverySearch,
  resolveDeliveryGrade,
  validateKnittingPoPrefix,
} from '../receiveValidation';
import {
  calendarDayDiff,
  extractLiteralDate,
  formatSharePct,
  formatWeightDisplay,
  isValidYYYYMMDD,
} from '../formatters';

function makeReceive(overrides: Partial<ReceiveRecord> = {}): ReceiveRecord {
  return {
    id: overrides.id || 'rcv-1',
    sl: overrides.sl ?? 1,
    grade: overrides.grade ?? 'A',
    development: overrides.development ?? 'SCMOZ0410B',
    customerName: overrides.customerName ?? 'DIVINE INTIMATES LTD.',
    batch: overrides.batch ?? 'F2604100',
    batchDeliveryDate: overrides.batchDeliveryDate ?? '2026-11-10',
    knittingPo: overrides.knittingPo ?? 'K260001',
    yarnLot: overrides.yarnLot ?? 'YL-101',
    rollQty: overrides.rollQty ?? 10,
    kgQty: overrides.kgQty ?? 250,
    receiveDate: overrides.receiveDate ?? '2026-11-01',
    receivedBy: overrides.receivedBy ?? 'Admin',
    isOpeningStock: overrides.isOpeningStock ?? false,
    createdAt: overrides.createdAt ?? '2026-11-01T08:00:00',
    ...overrides,
  };
}

function makeDelivery(overrides: Partial<DeliveryRecord> = {}): DeliveryRecord {
  return {
    id: overrides.id || 'del-1',
    sl: overrides.sl ?? 1001,
    orderType: overrides.orderType ?? 'Bulk',
    development: overrides.development ?? 'SCMOZ0410B',
    batch: overrides.batch ?? 'F2604100',
    customerName: overrides.customerName ?? 'DIVINE INTIMATES LTD.',
    rollQty: overrides.rollQty ?? 10,
    kgQty: overrides.kgQty ?? 250,
    priority: overrides.priority ?? 'Regular',
    receivedAt: overrides.receivedAt ?? '2026-11-02 09:00:00',
    receivedBy: overrides.receivedBy ?? 'Admin',
    status: overrides.status ?? 'Pending',
    deliveredAt: overrides.deliveredAt ?? null,
    createdAt: overrides.createdAt ?? '2026-11-02T09:00:00',
    ...overrides,
  };
}

describe('Date normalization & formatting helpers', () => {
  it('extracts literal YYYY-MM-DD without timezone shifts', () => {
    expect(extractLiteralDate('2026-11-01 23:59:59')).toBe('2026-11-01');
    expect(extractLiteralDate('2026-11-01T00:05:00.000Z')).toBe('2026-11-01');
    expect(extractLiteralDate('01/11/2026')).toBe('2026-11-01');
    expect(extractLiteralDate('2026/11/05')).toBe('2026-11-05');
    expect(extractLiteralDate('0000-00-00 00:00:00')).toBe('');
    expect(isValidYYYYMMDD('2026-02-29')).toBe(false);
    expect(isValidYYYYMMDD('2026-11-30')).toBe(true);
  });

  it('computes exact calendar day differences', () => {
    expect(calendarDayDiff('2026-11-10', '2026-11-01')).toBe(9);
    expect(calendarDayDiff('2026-03-01', '2026-02-28')).toBe(1);
    expect(calendarDayDiff('2026-11-01', '2026-11-05')).toBe(-4);
  });

  it('formats weights and shares identically to dashboard rules', () => {
    expect(formatWeightDisplay(9999)).toBe('9,999 KG');
    expect(formatWeightDisplay(10000)).toBe('10.0 Ton');
    expect(formatSharePct(1, 500)).toBe(0.2);
    expect(formatSharePct(50, 100)).toBe(50);
  });
});

describe('Knitting PO prefix & batch uniqueness validation', () => {
  it('enforces K prefix for grades A-D and SK prefix for Sample', () => {
    expect(validateKnittingPoPrefix('K26001', 'A').valid).toBe(true);
    expect(validateKnittingPoPrefix('SK26001', 'A').valid).toBe(false);
    expect(validateKnittingPoPrefix('M26001', 'B').valid).toBe(false);
    expect(validateKnittingPoPrefix('SK26001', 'Sample').valid).toBe(true);
    expect(validateKnittingPoPrefix('K26001', 'Sample').valid).toBe(false);
  });

  it('auto-switches Knitting PO prefix between K and SK', () => {
    expect(applyKnittingPoPrefixForGrade('K26001', 'Sample')).toBe('SK26001');
    expect(applyKnittingPoPrefixForGrade('SK26001', 'A')).toBe('K26001');
    expect(applyKnittingPoPrefixForGrade('26001', 'Sample')).toBe('SK26001');
  });

  it('warns on partial-lot key match and blocks exact 5-field duplicate', () => {
    const existing = [
      makeReceive({
        id: 'r1',
        batch: 'F2604100',
        knittingPo: 'K260001',
        yarnLot: 'YL-1',
        receiveDate: '2026-11-01',
        kgQty: 250,
      }),
    ];

    // Different PO -> clean
    expect(
      checkReceiveDuplicate(
        { batch: 'F2604100', knittingPo: 'K260002', yarnLot: 'YL-1', receiveDate: '2026-11-01', kgQty: 250 },
        existing
      )
    ).toEqual({ isBlocked: false, isWarning: false });

    // Same batch + PO + yarnLot, different date -> non-blocking warning
    const warn = checkReceiveDuplicate(
      { batch: 'f2604100', knittingPo: 'k260001', yarnLot: 'yl-1', receiveDate: '2026-11-02', kgQty: 250 },
      existing
    );
    expect(warn.isBlocked).toBe(false);
    expect(warn.isWarning).toBe(true);

    // Exact duplicate -> blocked
    const blocked = checkReceiveDuplicate(
      { batch: 'F2604100', knittingPo: 'K260001', yarnLot: 'YL-1', receiveDate: '2026-11-01', kgQty: 250 },
      existing
    );
    expect(blocked.isBlocked).toBe(true);
  });
});

describe('allocateDeliveriesToReceives', () => {
  it('allocates FIFO by receiveDate across multiple lots including Partial status', () => {
    const receives: ReceiveRecord[] = [
      makeReceive({ id: 'r-new', sl: 2, batch: 'F2605000', receiveDate: '2026-11-05', kgQty: 200, knittingPo: 'K2' }),
      makeReceive({ id: 'r-old', sl: 1, batch: 'F2605000', receiveDate: '2026-11-01', kgQty: 300, knittingPo: 'K1' }),
    ];
    const deliveries: DeliveryRecord[] = [
      makeDelivery({
        id: 'd-1',
        batch: 'F2605000',
        status: 'Delivered',
        kgQty: 420,
        deliveredAt: '2026-11-08 14:00:00',
      }),
    ];

    const res = allocateDeliveriesToReceives(receives, deliveries);
    const oldRow = res.find(r => r.id === 'r-old')!;
    const newRow = res.find(r => r.id === 'r-new')!;

    expect(oldRow.status).toBe('Delivered');
    expect(oldRow.deliveredKg).toBe(300);
    expect(oldRow.balanceKg).toBe(0);
    expect(oldRow.deliveredAt).toBe('2026-11-08 14:00:00');

    expect(newRow.status).toBe('Partial');
    expect(newRow.deliveredKg).toBe(120);
    expect(newRow.balanceKg).toBe(80);
    expect(newRow.deliveredAt).toBe('2026-11-08 14:00:00');
  });

  it('ignores cancelled deliveries and Pending deliveries', () => {
    const receives = [makeReceive({ id: 'r1', batch: 'F1', kgQty: 100 })];
    const deliveries = [
      makeDelivery({ id: 'd1', batch: 'F1', status: 'Delivered', isCancelled: true, kgQty: 100, deliveredAt: '2026-11-05 10:00:00' }),
    ];
    const res = allocateDeliveriesToReceives(receives, deliveries);
    expect(res[0].status).toBe('In Stock');
    expect(res[0].balanceKg).toBe(100);
    expect(res[0].deliveredKg).toBe(0);
  });

  it('respects asOfDate for point-in-time historical status', () => {
    const receives = [makeReceive({ id: 'r1', batch: 'F1', receiveDate: '2026-11-01', kgQty: 100 })];
    const deliveries = [
      makeDelivery({ id: 'd1', batch: 'F1', status: 'Delivered', kgQty: 100, deliveredAt: '2026-11-10 10:00:00' }),
    ];
    expect(allocateDeliveriesToReceives(receives, deliveries, '2026-11-05')[0].status).toBe('In Stock');
    expect(allocateDeliveriesToReceives(receives, deliveries, '2026-11-10')[0].status).toBe('Delivered');
  });
});

describe('computeStockPosition & computeStockMovement', () => {
  const receives: ReceiveRecord[] = [
    makeReceive({
      id: 'open-1',
      sl: 1,
      grade: 'A',
      batch: 'F100',
      receiveDate: '2026-10-31',
      kgQty: 500,
      rollQty: 20,
      isOpeningStock: true,
      customerName: 'Alpha Garments',
      development: 'DEV01',
    }),
    makeReceive({
      id: 'rcv-2',
      sl: 2,
      grade: 'B',
      batch: 'F101',
      receiveDate: '2026-11-02',
      kgQty: 300,
      rollQty: 12,
      isOpeningStock: false,
      customerName: 'Alpha Garments',
      development: 'DEV01',
    }),
    makeReceive({
      id: 'rcv-sample',
      sl: 3,
      grade: 'Sample',
      batch: 'SF200',
      knittingPo: 'SK200',
      receiveDate: '2026-11-03',
      kgQty: 25,
      rollQty: 2,
      isOpeningStock: false,
      customerName: '',
      development: 'DEV-SMP-99',
    }),
    makeReceive({
      id: 'rcv-cancelled',
      sl: 4,
      grade: 'A',
      batch: 'F999',
      receiveDate: '2026-11-03',
      kgQty: 999,
      rollQty: 40,
      isCancelled: true,
    }),
  ];

  const deliveries: DeliveryRecord[] = [
    makeDelivery({
      id: 'del-100',
      batch: 'F100',
      status: 'Delivered',
      kgQty: 500,
      deliveredAt: '2026-11-04 12:00:00',
    }),
  ];

  it('calculates Opening, Received, Delivered, Closing accurately by date and consolidates Sample', () => {
    const nov2 = computeStockPosition(receives, deliveries, '2026-11-02');
    expect(nov2.openingKg).toBe(500);
    expect(nov2.receivedKg).toBe(300);
    expect(nov2.deliveredKg).toBe(0);
    expect(nov2.closingKg).toBe(800);

    const nov5 = computeStockPosition(receives, deliveries, '2026-11-05');
    expect(nov5.openingKg).toBe(500);
    expect(nov5.receivedKg).toBe(325); // rcv-cancelled excluded
    expect(nov5.deliveredKg).toBe(500);
    expect(nov5.closingKg).toBe(325);
    expect(nov5.byDevelopment.find(d => d.key === 'Sample')?.closingKg).toBe(25);
    expect(nov5.byCustomer.find(c => c.key === 'R&D Sample')?.closingKg).toBe(25);
  });

  it('maintains Opening + Received - Delivered === Closing invariant across daily and monthly series', () => {
    const { daily, monthly } = computeStockMovement(receives, deliveries, '2026-11-01', '2026-11-05');
    expect(daily).toHaveLength(5);
    for (const pt of daily) {
      expect(Number((pt.openingKg + pt.receivedKg - pt.deliveredKg).toFixed(2))).toBe(pt.closingKg);
    }
    const nov5Pos = computeStockPosition(receives, deliveries, '2026-11-05');
    expect(daily[daily.length - 1].closingKg).toBe(nov5Pos.closingKg);
    expect(monthly).toHaveLength(1);
    expect(monthly[0].closingKg).toBe(nov5Pos.closingKg);
  });
});

describe('computeReceiveAging, computeOverdueVsPlan, computeGradeMix', () => {
  it('places balance rows in correct aging buckets and computes weighted avg age', () => {
    const receives: ReceiveRecord[] = [
      makeReceive({ id: 'r1', batch: 'F1', grade: 'A', receiveDate: '2026-11-28', kgQty: 100 }), // 2d -> 0-3d
      makeReceive({ id: 'r2', batch: 'F2', grade: 'B', receiveDate: '2026-11-24', kgQty: 100 }), // 6d -> 4-7d
      makeReceive({ id: 'r3', batch: 'F3', grade: 'C', receiveDate: '2026-11-15', kgQty: 200 }), // 15d -> 8-15d
      makeReceive({ id: 'r4', batch: 'F4', grade: 'D', receiveDate: '2026-10-20', kgQty: 400 }), // 41d -> 31-60d
      makeReceive({ id: 'r5', batch: 'F5', grade: 'A', receiveDate: '2026-09-01', kgQty: 200 }), // 90d -> 60+d
    ];

    const aging = computeReceiveAging(receives, [], '2026-11-30');
    expect(aging.totalBalanceKg).toBe(1000);
    expect(aging.buckets.find(b => b.bucket === '0-3d')?.kg).toBe(100);
    expect(aging.buckets.find(b => b.bucket === '4-7d')?.kg).toBe(100);
    expect(aging.buckets.find(b => b.bucket === '8-15d')?.kg).toBe(200);
    expect(aging.buckets.find(b => b.bucket === '31-60d')?.kg).toBe(400);
    expect(aging.buckets.find(b => b.bucket === '60+d')?.kg).toBe(200);
    expect(aging.olderThan30Kg).toBe(600);
    expect(aging.oldestBatch).toBe('F5');
    // Weighted avg = (2*100 + 6*100 + 15*200 + 41*400 + 90*200) / 1000 = 38.2
    expect(aging.weightedAvgAgeDays).toBe(38.2);
  });

  it('classifies Overdue, Due Today, and Due Soon against batchDeliveryDate', () => {
    const receives: ReceiveRecord[] = [
      makeReceive({ id: 'o1', batch: 'F-OVER', batchDeliveryDate: '2026-11-20', receiveDate: '2026-11-01', kgQty: 300, customerName: 'Cust A' }),
      makeReceive({ id: 't1', batch: 'F-TODAY', batchDeliveryDate: '2026-11-25', receiveDate: '2026-11-01', kgQty: 150, customerName: 'Cust A' }),
      makeReceive({ id: 's1', batch: 'F-SOON', batchDeliveryDate: '2026-11-28', receiveDate: '2026-11-01', kgQty: 200, customerName: 'Cust B' }),
      makeReceive({ id: 'ok1', batch: 'F-OK', batchDeliveryDate: '2026-12-05', receiveDate: '2026-11-01', kgQty: 500 }),
    ];

    const plan = computeOverdueVsPlan(receives, '2026-11-25');
    expect(plan.overdueKg).toBe(300);
    expect(plan.overdueRows[0].daysOverdue).toBe(5);
    expect(plan.dueTodayKg).toBe(150);
    expect(plan.dueSoonKg).toBe(200);
    expect(plan.byCustomer[0].customer).toBe('Cust A');
    expect(plan.byCustomer[0].maxDaysOverdue).toBe(5);
  });

  it('computes Grade Mix excluding opening stock and returns A-grade yield %', () => {
    const receives: ReceiveRecord[] = [
      makeReceive({ id: 'open', grade: 'D', isOpeningStock: true, receiveDate: '2026-11-01', kgQty: 900 }),
      makeReceive({ id: 'a1', grade: 'A', isOpeningStock: false, receiveDate: '2026-11-02', kgQty: 750 }),
      makeReceive({ id: 'b1', grade: 'B', isOpeningStock: false, receiveDate: '2026-11-05', kgQty: 250 }),
    ];

    const mix = computeGradeMix(receives, '2026-11-01', '2026-11-30');
    expect(mix.totalKg).toBe(1000);
    expect(mix.aGradeKg).toBe(750);
    expect(mix.aGradeYieldPct).toBe(75);
    expect(mix.monthlyYieldTrend).toEqual([
      { month: '2026-11', totalKg: 1000, aGradeKg: 750, aGradeYieldPct: 75 },
    ]);
  });
});

describe('Admin explicit linkedReceives stock reduction', () => {
  it('reduces stock from linked receive lots across different batch codes on both Pending and Delivered batches without double-deduction', () => {
    const receives: ReceiveRecord[] = [
      makeReceive({
        id: 'rcv-k1',
        sl: 1,
        batch: 'F260100',
        knittingPo: 'K260101',
        yarnLot: 'YL-A',
        receiveDate: '2026-11-01',
        kgQty: 300,
      }),
      makeReceive({
        id: 'rcv-k2',
        sl: 2,
        batch: 'F260100',
        knittingPo: 'K260102',
        yarnLot: 'YL-B',
        receiveDate: '2026-11-02',
        kgQty: 200,
      }),
    ];

    // Cross-batch Pending delivery explicitly consuming 150 KG from rcv-k2, plus same-batch Delivered explicitly consuming 250 KG from rcv-k1
    const deliveries: DeliveryRecord[] = [
      makeDelivery({
        id: 'del-pending-cross',
        batch: 'F260999',
        status: 'Pending',
        kgQty: 150,
        receivedAt: '2026-11-03 10:00:00',
        deliveredAt: null,
        linkedReceives: [
          {
            receiveId: 'rcv-k2',
            batch: 'F260100',
            knittingPo: 'K260102',
            yarnLot: 'YL-B',
            usedKg: 150,
          },
        ],
      }),
      makeDelivery({
        id: 'del-delivered-explicit',
        batch: 'F260100',
        status: 'Delivered',
        kgQty: 250,
        receivedAt: '2026-11-03 11:00:00',
        deliveredAt: '2026-11-04 16:00:00',
        linkedReceives: [
          {
            receiveId: 'rcv-k1',
            batch: 'F260100',
            knittingPo: 'K260101',
            yarnLot: 'YL-A',
            usedKg: 250,
          },
        ],
      }),
    ];

    const allocated = allocateDeliveriesToReceives(receives, deliveries);
    const k1 = allocated.find(r => r.id === 'rcv-k1')!;
    const k2 = allocated.find(r => r.id === 'rcv-k2')!;

    // Verify no double deduction and accurate partial/linked balances
    expect(k1.deliveredKg).toBe(250);
    expect(k1.balanceKg).toBe(50);
    expect(k1.status).toBe('Partial');
    expect(k1.linkedDeliveryBatch).toBe('F260100');

    expect(k2.deliveredKg).toBe(150);
    expect(k2.balanceKg).toBe(50);
    expect(k2.status).toBe('Partial');
    expect(k2.linkedDeliveryBatch).toBe('F260999');
    expect(k2.linkedDeliveryStatus).toBe('Pending');

    const posNov4 = computeStockPosition(receives, deliveries, '2026-11-04');
    expect(posNov4.receivedKg).toBe(500);
    expect(posNov4.deliveredKg).toBe(400);
    expect(posNov4.closingKg).toBe(100);

    const { daily } = computeStockMovement(receives, deliveries, '2026-11-01', '2026-11-04');
    for (const pt of daily) {
      expect(Number((pt.openingKg + pt.receivedKg - pt.deliveredKg).toFixed(2))).toBe(pt.closingKg);
    }
    expect(daily[daily.length - 1].closingKg).toBe(posNov4.closingKg);
  });
});

describe('Delivery Grade resolution & Grade/Linked-Stock search', () => {
  it('resolves legacy records and explicit grades and consolidates Sample', () => {
    const legacyBulk = makeDelivery({ orderType: 'Bulk', grade: undefined });
    const legacySample = makeDelivery({ orderType: 'Sample', grade: undefined });
    const gradeC = makeDelivery({ orderType: 'Bulk', grade: 'C', development: 'SCMOZ0410B' });
    const gradeSample = makeDelivery({ orderType: 'Bulk', grade: 'Sample', development: 'DEV-SMP-1' });

    expect(resolveDeliveryGrade(legacyBulk)).toBe('A');
    expect(resolveDeliveryGrade(legacySample)).toBe('Sample');
    expect(resolveDeliveryGrade(gradeC)).toBe('C');
    expect(isSampleDelivery(legacyBulk)).toBe(false);
    expect(isSampleDelivery(legacySample)).toBe(true);
    expect(isSampleDelivery(gradeSample)).toBe(true);
  });

  it('matches exact Grade queries and linked Knitting PO/Yarn Lot only when allowed', () => {
    const rec = makeDelivery({
      batch: 'F260888',
      development: 'PVPEEL002D',
      customerName: 'Apex Fashion',
      orderType: 'Bulk',
      grade: 'B',
      linkedReceives: [
        {
          receiveId: 'rcv-1',
          batch: 'F260100',
          knittingPo: 'K260777',
          yarnLot: 'YL-99',
          usedKg: 120,
        },
      ],
    });

    expect(matchesDeliverySearch(rec, 'Grade B', false)).toBe(true);
    expect(matchesDeliverySearch(rec, 'Grade A', false)).toBe(false);
    expect(matchesDeliverySearch(rec, 'B', false)).toBe(true);
    expect(matchesDeliverySearch(rec, 'K260777', false)).toBe(false);
    expect(matchesDeliverySearch(rec, 'K260777', true)).toBe(true);
    expect(matchesDeliverySearch(rec, 'YL-99', true)).toBe(true);
  });

  it('normalizes DD-MMM-YYYY receive dates and populates Stock Aging buckets cleanly', () => {
    expect(extractLiteralDate('26-Feb-2026')).toBe('2026-02-26');
    expect(extractLiteralDate('12-Sep-2025')).toBe('2025-09-12');
    expect(extractLiteralDate('7-Sep-2026')).toBe('2026-09-07');

    const receives: ReceiveRecord[] = [
      makeReceive({ id: 'p1', batch: '', knittingPo: 'Z2909,P2-4382', yarnLot: '', receiveDate: '26-Feb-2026', kgQty: 84.28, isPurchasedStock: true }),
      makeReceive({ id: 'p2', batch: '', knittingPo: '1502/1', yarnLot: '', receiveDate: '12-Sep-2025', kgQty: 28, isPurchasedStock: true }),
      makeReceive({ id: 'p3', batch: '', knittingPo: '2602,C2168M', yarnLot: '', receiveDate: '7-Sep-2026', kgQty: 2337.6, isPurchasedStock: true }),
    ];

    const aging = computeReceiveAging(receives, [], '2026-09-07');
    expect(aging.rows).toHaveLength(3);
    expect(aging.totalBalanceKg).toBe(2449.88);
    expect(aging.oldestAgeDays).toBeGreaterThan(300);
    expect(aging.buckets.find(b => b.bucket === '60+d')?.kg).toBe(112.28);
    expect(aging.buckets.find(b => b.bucket === '0-3d')?.kg).toBe(2337.6);
  });
});

