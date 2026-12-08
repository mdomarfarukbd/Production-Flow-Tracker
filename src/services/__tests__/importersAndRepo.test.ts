import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSqlDump } from '../sqlParser';
import { JsonReceivesRepository } from '../../server/repo/jsonReceivesRepo';
import { UploadTransactionStore } from '../../server/uploadTransactionStore';
import {
  autoLinkUploadedReceivesToDeliveries,
  prepareUploadRowsWithDeliveryDates,
  syncBulkUploadWithDeliveries,
} from '../../server/bulkUploadLinker';
import { allocateDeliveriesToReceives } from '../stockService';
import { DeliveryRecord } from '../../types';

describe('SQL importer (parseSqlDump)', () => {
  it('parses INSERT statements cleanly with literal timestamps and Sample inference', () => {
    const sql = `
      INSERT INTO greige_deliveries (sl, development, batch, customer_name, roll_qty, kg_qty, received_at, status, delivered_at)
      VALUES
      (201, 'SCMOZ0410B', 'F2604100', 'DIVINE INTIMATES LTD.', 20, 480.50, '2026-11-01 09:00:00', 'Delivered', '2026-11-02 15:30:00'),
      (202, 'DEV-955', 'SF2600829', '', 2, 18.25, '2026-11-03 10:15:00', 'Pending', NULL);
    `;
    const res = parseSqlDump(sql, []);
    expect(res.parsedRecords).toHaveLength(2);
    expect(res.parsedRecords[0].batch).toBe('F2604100');
    expect(res.parsedRecords[0].status).toBe('Delivered');
    expect(res.parsedRecords[1].orderType).toBe('Sample');
  });
});

describe('JsonReceivesRepository', () => {
  let tmpDir: string;
  let repo: JsonReceivesRepository;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tpl-rcv-test-'));
    repo = new JsonReceivesRepository(tmpDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('adds, validates prefix, prevents exact duplicate, updates with optimistic concurrency 409, and imports opening stock', () => {
    const added = repo.add({
      grade: 'A',
      development: 'SCMOZ0410B',
      customerName: 'DIVINE INTIMATES LTD.',
      batch: 'F2604100',
      batchDeliveryDate: '2026-11-10',
      knittingPo: 'K260010',
      yarnLot: 'YL-55',
      rollQty: 15,
      kgQty: 350.25,
      receiveDate: '2026-11-01',
      receivedBy: 'Admin',
      isOpeningStock: false,
    });

    expect(added.receive.sl).toBe(1);
    expect(added.receive.version).toBe(1);

    // Exact duplicate blocked
    expect(() =>
      repo.add({
        grade: 'A',
        development: 'SCMOZ0410B',
        customerName: 'DIVINE INTIMATES LTD.',
        batch: 'F2604100',
        batchDeliveryDate: '2026-11-10',
        knittingPo: 'K260010',
        yarnLot: 'YL-55',
        rollQty: 15,
        kgQty: 350.25,
        receiveDate: '2026-11-01',
        receivedBy: 'Admin',
        isOpeningStock: false,
      })
    ).toThrow(/Duplicate receive blocked/);

    // Partial lot allowed with warning
    const partialLot = repo.add({
      grade: 'A',
      development: 'SCMOZ0410B',
      customerName: 'DIVINE INTIMATES LTD.',
      batch: 'F2604100',
      batchDeliveryDate: '2026-11-10',
      knittingPo: 'K260010',
      yarnLot: 'YL-55',
      rollQty: 5,
      kgQty: 120,
      receiveDate: '2026-11-02',
      receivedBy: 'Admin',
      isOpeningStock: false,
    });
    expect(partialLot.warning).toBeTruthy();

    // Update single + optimistic concurrency
    const up = repo.updateSingle(added.receive.id, { kgQty: 360 }, 1);
    expect(up.status).toBe('ok');
    expect(up.receive?.version).toBe(2);

    const stale = repo.updateSingle(added.receive.id, { kgQty: 370 }, 1);
    expect(stale.status).toBe('conflict');
    expect(stale.latestRecord?.kgQty).toBe(360);

    // Opening stock import reports added, merged, rejected
    const imp = repo.importOpeningStock([
      {
        grade: 'B',
        development: 'PVPEEL002D',
        customerName: 'Talisman Limited',
        batch: 'F2603878',
        batchDeliveryDate: '2026-11-08',
        knittingPo: 'K260001',
        yarnLot: 'YL-1',
        rollQty: 10,
        kgQty: 250,
        receiveDate: '2026-10-31',
      },
      {
        grade: 'A',
        development: 'BAD',
        customerName: 'X',
        batch: 'F99',
        batchDeliveryDate: '2026-11-08',
        knittingPo: 'WRONG_PREFIX',
        yarnLot: 'YL-2',
        rollQty: 10,
        kgQty: 250,
        receiveDate: '2026-10-31',
      },
    ]);
    expect(imp.addedCount).toBe(1);
    expect(imp.rejected).toHaveLength(1);
  });

  it('persists bulk-stock uploads with uploadTransactionId, auto-links Knitting POs to Delivered batches, and logs UploadTransactions', () => {
    const deliveries: DeliveryRecord[] = [
      {
        id: 'del-match-1',
        sl: 10,
        orderType: 'Bulk',
        grade: 'A',
        development: 'SCMOZ0410B',
        batch: 'F260700',
        customerName: 'DIVINE INTIMATES LTD.',
        salesOrder: 'SO-700',
        rollQty: 12,
        kgQty: 300,
        priority: 'Regular',
        color: 'NAVY',
        remarks: '',
        receivedAt: '2026-11-10 08:00',
        receivedBy: 'Admin',
        status: 'Delivered',
        deliveredAt: '2026-11-19 16:45',
        deliveredBy: 'Admin',
        createdAt: '2026-11-10 08:00',
        version: 1,
      },
    ];

    const prepared = prepareUploadRowsWithDeliveryDates(
      [
        {
          grade: 'A',
          development: 'SCMOZ0410B',
          customerName: '',
          batch: 'F260700',
          batchDeliveryDate: '2026-11-25',
          knittingPo: 'K260777',
          yarnLot: 'YL-77',
          rollQty: 12,
          kgQty: 300,
          receiveDate: '2026-11-12',
        },
      ],
      deliveries,
      true
    );

    const txId = 'utx-test-1';
    const imp = repo.importOpeningStock(prepared, {
      forceOpeningStock: false,
      uploadTransactionId: txId,
    });

    expect(imp.addedCount).toBe(1);
    expect(imp.affectedReceives).toHaveLength(1);
    expect(imp.affectedReceives[0].isOpeningStock).toBe(false);
    expect(imp.affectedReceives[0].uploadTransactionId).toBe(txId);
    expect(imp.affectedReceives[0].batchDeliveryDate).toBe('2026-11-19');
    expect(imp.affectedReceives[0].customerName).toBe('DIVINE INTIMATES LTD.');

    // Auto-link with Delivered batch
    const linkOutcome = autoLinkUploadedReceivesToDeliveries(imp.affectedReceives, deliveries, 'Admin');
    expect(linkOutcome.changed).toBe(true);
    expect(linkOutcome.linkedLotsCount).toBe(1);
    expect(linkOutcome.linkedKgTotal).toBe(300);
    expect(linkOutcome.matchedBatches).toEqual(['F260700']);
    expect(linkOutcome.updatedRecords[0].linkedReceives).toHaveLength(1);
    expect(linkOutcome.updatedRecords[0].linkedReceives?.[0]).toMatchObject({
      receiveId: imp.affectedReceives[0].id,
      knittingPo: 'K260777',
      usedKg: 300,
      linkedAt: '2026-11-19',
    });

    // Running auto-link again with same receiveId must not create duplicate links
    const repeatLink = autoLinkUploadedReceivesToDeliveries(
      imp.affectedReceives,
      linkOutcome.updatedRecords,
      'Admin'
    );
    expect(repeatLink.changed).toBe(false);
    expect(repeatLink.linkedLotsCount).toBe(0);

    // UploadTransactionStore persists atomically
    const txStore = new UploadTransactionStore(tmpDir);
    txStore.add({
      id: txId,
      uploadedAt: '2026-11-20T10:00:00.000Z',
      uploadDate: '2026-11-20',
      uploadedBy: 'Admin',
      fileName: 'november-stock.xlsx',
      uploadType: 'bulk-stock',
      sourceRowCount: 1,
      expandedLotCount: 1,
      addedCount: imp.addedCount,
      mergedCount: imp.mergedCount,
      rejectedCount: imp.rejected.length,
      autoLinkedCount: linkOutcome.linkedLotsCount,
      autoLinkedKg: linkOutcome.linkedKgTotal,
      totalRolls: 12,
      totalKg: 300,
      receiveIds: imp.affectedReceives.map(r => r.id),
      matchedBatches: linkOutcome.matchedBatches,
    });
    const persisted = txStore.getAll();
    expect(persisted).toHaveLength(1);
    expect(persisted[0].autoLinkedKg).toBe(300);
  });

  it('accepts bulk-stock lots with missing batch and delivery date and keeps them strictly In Stock', () => {
    const deliveries: DeliveryRecord[] = [
      {
        id: 'del-other',
        sl: 1,
        orderType: 'Bulk',
        grade: 'A',
        development: 'DEV-X',
        batch: 'F260111',
        customerName: 'GMA',
        salesOrder: 'SO-1',
        rollQty: 10,
        kgQty: 250,
        priority: 'Regular',
        color: 'WHITE',
        remarks: '',
        receivedAt: '2026-11-10 08:00',
        receivedBy: 'Admin',
        status: 'Delivered',
        deliveredAt: '2026-11-11 10:00',
        deliveredBy: 'Admin',
        createdAt: '2026-11-10 08:00',
      },
    ];

    const imp = repo.importOpeningStock(
      [
        {
          grade: 'A',
          development: 'PVPEEL002D',
          customerName: 'GMA',
          batch: '',
          batchDeliveryDate: '',
          knittingPo: 'K260888',
          yarnLot: 'YL-88',
          rollQty: 12,
          kgQty: 280,
          receiveDate: '2026-11-15',
        },
      ],
      { forceOpeningStock: false, uploadTransactionId: 'utx-unbatched' }
    );

    expect(imp.addedCount).toBe(1);
    expect(imp.rejected).toHaveLength(0);
    expect(imp.affectedReceives[0].batch).toBe('');
    expect(imp.affectedReceives[0].batchDeliveryDate).toBe('');

    const linkRes = autoLinkUploadedReceivesToDeliveries(imp.affectedReceives, deliveries, 'Admin');
    expect(linkRes.changed).toBe(false);
    expect(linkRes.linkedLotsCount).toBe(0);

    const allocated = allocateDeliveriesToReceives(imp.affectedReceives, deliveries);
    expect(allocated).toHaveLength(1);
    expect(allocated[0].status).toBe('In Stock');
    expect(allocated[0].deliveredKg).toBe(0);
    expect(allocated[0].balanceKg).toBe(280);
  });

  it('creates new Delivered records, promotes Pending deliveries, and deducts Purchased Stock supplier lots FIFO by Lot', () => {
    const existingDeliveries: DeliveryRecord[] = [
      {
        id: 'del-pending-1',
        sl: 50,
        orderType: 'Bulk',
        grade: 'A',
        development: 'DEV-PEND',
        batch: 'F260801',
        customerName: 'Alpha',
        rollQty: 10,
        kgQty: 200,
        priority: 'Regular',
        receivedAt: '2026-11-01 09:00:00',
        receivedBy: 'Admin',
        status: 'Pending',
        deliveredAt: null,
        createdAt: '2026-11-01T09:00:00Z',
        version: 1,
      },
    ];

    // 1. Bulk upload: promotes Pending F260801 -> Delivered AND creates new Delivered F260802
    const bulkRows = prepareUploadRowsWithDeliveryDates(
      [
        {
          grade: 'A',
          development: 'DEV-PEND',
          customerName: 'Alpha',
          batch: 'F260801',
          batchDeliveryDate: '2026-11-12',
          knittingPo: 'K260801',
          yarnLot: 'YL-801',
          rollQty: 10,
          kgQty: 200,
          receiveDate: '2026-11-01',
          hasExplicitDeliveryDate: true,
        },
        {
          grade: 'B',
          development: 'DEV-NEW',
          customerName: 'Beta',
          batch: 'F260802',
          batchDeliveryDate: '2026-11-14',
          knittingPo: 'K260802',
          yarnLot: 'YL-802',
          rollQty: 15,
          kgQty: 320,
          receiveDate: '2026-11-05',
          salesOrder: 'SO-802',
          color: 'BLACK',
          hasExplicitDeliveryDate: true,
        },
      ],
      existingDeliveries,
      true
    );

    const bulkImp = repo.importOpeningStock(bulkRows, {
      forceOpeningStock: false,
      uploadTransactionId: 'utx-del-sync',
    });

    const bulkSync = syncBulkUploadWithDeliveries({
      uploadedReceives: bulkImp.affectedReceives,
      allReceives: bulkImp.receives,
      deliveries: existingDeliveries,
      linkedBy: 'Admin',
      rowMeta: bulkRows as any,
      autoLinkMatchedDeliveries: true,
    });

    expect(bulkSync.changed).toBe(true);
    expect(bulkSync.updatedDeliveriesCount).toBe(1);
    expect(bulkSync.createdDeliveriesCount).toBe(1);

    const promoted = bulkSync.updatedRecords.find(d => d.batch === 'F260801')!;
    expect(promoted.status).toBe('Delivered');
    expect(promoted.deliveredAt).toContain('2026-11-12');
    expect(promoted.linkedReceives).toHaveLength(1);

    const created = bulkSync.updatedRecords.find(d => d.batch === 'F260802')!;
    expect(created.status).toBe('Delivered');
    expect(created.deliveredAt).toContain('2026-11-14');
    expect(created.salesOrder).toBe('SO-802');
    expect(created.color).toBe('BLACK');
    expect(created.linkedReceives).toHaveLength(1);

    // 2. Purchased Stock merge: 1600 KG received under Lot Z2909,S3-R1625/1 -> two Batching deliveries (500.69 + 530.01)
    const purchasedImp = repo.importOpeningStock(
      [
        {
          grade: 'A',
          development: 'SVCSB0547A',
          customerName: 'Four H D',
          batch: '',
          batchDeliveryDate: '',
          knittingPo: 'Z2909,S3-R1625/1',
          yarnLot: '',
          rollQty: 69,
          kgQty: 1600.0,
          receiveDate: '2026-07-08',
          receivedBy: 'Admin',
          isPurchasedStock: true,
        },
      ],
      { forceOpeningStock: false, uploadTransactionId: 'utx-purchased' }
    );
    expect(purchasedImp.addedCount).toBe(1);
    expect(purchasedImp.affectedReceives[0].yarnLot).toBe('');
    expect(purchasedImp.affectedReceives[0].isPurchasedStock).toBe(true);

    const purchasedSync = syncBulkUploadWithDeliveries({
      uploadedReceives: purchasedImp.affectedReceives,
      allReceives: purchasedImp.receives,
      deliveries: bulkSync.updatedRecords,
      linkedBy: 'Admin',
      deliveryIssues: [
        {
          grade: 'A',
          development: 'SVCSB0547A',
          customerName: 'Four H D',
          batch: 'F2602668',
          deliveryDate: '2026-07-16',
          knittingPo: 'Z2909,S3-R1625/1',
          rollQty: 22,
          kgQty: 500.69,
          salesOrder: 'SAL2600136',
          color: 'DARK',
        },
        {
          grade: 'A',
          development: 'SVCSB0547A',
          customerName: 'Four H D',
          batch: 'F2602667',
          deliveryDate: '2026-07-17',
          knittingPo: 'Z2909,S3-R1625/1',
          rollQty: 23,
          kgQty: 530.01,
          salesOrder: 'SAL2600136',
          color: 'DARK',
        },
      ],
    });

    expect(purchasedSync.createdDeliveriesCount).toBe(2);
    expect(purchasedSync.linkedKgTotal).toBe(1030.7);

    // Verify FIFO deduction leaves exact remaining 569.30 KG on the Purchased receive lot
    const allocatedPurchased = allocateDeliveriesToReceives(
      purchasedImp.affectedReceives,
      purchasedSync.updatedRecords
    );
    expect(allocatedPurchased[0].deliveredKg).toBe(1030.7);
    expect(allocatedPurchased[0].balanceKg).toBe(569.3);
    expect(allocatedPurchased[0].status).toBe('Partial');
  });
});

