import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SqliteReceivesRepository } from '../../server/repo/sqliteReceivesRepo';
import { createReceivesRepository } from '../../server/repo';
import { DEMO_RECEIVES } from '../../constants/demoReceives';
import { DEMO_RECORDS } from '../../constants/demoRecords';
import { allocateDeliveriesToReceives, computeStockPosition } from '../stockService';

function makeTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tpl-sqlite-repo-'));
}

describe('Phase 5: SqliteReceivesRepository & Storage Driver Factory', () => {
  let tempDir: string;
  let openRepos: SqliteReceivesRepository[] = [];

  beforeEach(() => {
    tempDir = makeTempDir();
    openRepos = [];
  });

  afterEach(() => {
    for (const r of openRepos) {
      try {
        r.close();
      } catch {}
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('migrates existing receives.json automatically when SQLite table is empty and supports CRUD + 409 conflict', () => {
    const seed = [
      {
        id: 'rcv-seed-1',
        sl: 1,
        grade: 'A' as const,
        development: 'IPOLV0117D',
        customerName: 'Apex Fashion Wear',
        batch: 'F2601001',
        batchDeliveryDate: '2026-11-25',
        knittingPo: 'K-260101',
        yarnLot: 'YL-100',
        rollQty: 10,
        kgQty: 250.5,
        receiveDate: '2026-11-20',
        receivedBy: 'Admin',
        isOpeningStock: false,
        status: 'In Stock' as const,
        isCancelled: false,
        createdAt: '2026-11-20T09:00:00.000Z',
        version: 1,
      },
    ];
    fs.writeFileSync(path.join(tempDir, 'receives.json'), JSON.stringify(seed, null, 2), 'utf-8');

    const repo = new SqliteReceivesRepository(tempDir);
    openRepos.push(repo);

    // Migrated on startup
    const initial = repo.getAll();
    expect(initial).toHaveLength(1);
    expect(initial[0].batch).toBe('F2601001');

    // Add Sample receive with valid SK prefix
    const added = repo.add({
      grade: 'Sample',
      development: 'SAMPLE-POLY',
      customerName: '',
      batch: 'sf2609999',
      batchDeliveryDate: '2026-11-28',
      knittingPo: 'sk-260900',
      yarnLot: 'yl-sm1',
      rollQty: 4,
      kgQty: 88.25,
      receiveDate: '2026-11-22',
      receivedBy: 'Admin',
      isOpeningStock: false,
    });
    expect(added.receive.batch).toBe('SF2609999');
    expect(added.receive.knittingPo).toBe('SK-260900');
    expect(added.receive.customerName).toBe('R&D Sample');
    expect(added.receive.sl).toBe(2);

    // Reject Sample with non-SK prefix
    expect(() =>
      repo.add({
        grade: 'Sample',
        development: 'SAMPLE-POLY',
        customerName: 'R&D Sample',
        batch: 'SF2609998',
        batchDeliveryDate: '2026-11-28',
        knittingPo: 'K-260900',
        yarnLot: 'YL-SM2',
        rollQty: 2,
        kgQty: 40,
        receiveDate: '2026-11-22',
        receivedBy: 'Admin',
        isOpeningStock: false,
      })
    ).toThrow();

    // Update single succeeds and increments version
    const upd = repo.updateSingle(added.receive.id, { remarks: 'Updated in SQLite' }, 1);
    expect(upd.status).toBe('ok');
    expect(upd.receive?.version).toBe(2);

    // Stale expectedVersion returns 409 conflict
    const stale = repo.updateSingle(added.receive.id, { remarks: 'Stale write' }, 1);
    expect(stale.status).toBe('conflict');
    expect(stale.latestRecord?.remarks).toBe('Updated in SQLite');

    // Bulk update + bulk delete
    const bulkUpd = repo.bulkUpdate([added.receive.id], { yarnLot: 'YL-SM99' });
    expect(bulkUpd.updatedCount).toBe(1);
    expect(repo.getAll().find(r => r.id === added.receive.id)?.yarnLot).toBe('YL-SM99');

    const bulkDel = repo.bulkDelete([added.receive.id]);
    expect(bulkDel.deletedCount).toBe(1);
    expect(repo.getAll()).toHaveLength(1);

    // Reset empties SQLite table
    expect(repo.reset()).toEqual([]);
    expect(repo.getAll()).toEqual([]);
  });

  it('imports opening stock idempotently and rejects duplicates/invalid rows in SQLite', () => {
    const repo = new SqliteReceivesRepository(tempDir);
    openRepos.push(repo);

    repo.add({
      grade: 'A',
      development: 'PVPEEL002D',
      customerName: 'Blue Ridge Apparel',
      batch: 'F2605000',
      batchDeliveryDate: '2026-11-25',
      knittingPo: 'K-260500',
      yarnLot: 'YL-500',
      rollQty: 15,
      kgQty: 300,
      receiveDate: '2026-11-10',
      receivedBy: 'Admin',
      isOpeningStock: false,
    });

    const res1 = repo.importOpeningStock([
      {
        grade: 'A',
        development: 'PVPEEL002D',
        customerName: 'Blue Ridge Apparel',
        batch: 'F2605001',
        batchDeliveryDate: '2026-11-25',
        knittingPo: 'K-260501',
        yarnLot: 'YL-501',
        rollQty: 20,
        kgQty: 500,
        receiveDate: '2026-10-31',
        receivedBy: 'Admin',
      },
      // Exact match to existing non-opening lot -> rejected
      {
        grade: 'A',
        development: 'PVPEEL002D',
        customerName: 'Blue Ridge Apparel',
        batch: 'F2605000',
        batchDeliveryDate: '2026-11-25',
        knittingPo: 'K-260500',
        yarnLot: 'YL-500',
        rollQty: 15,
        kgQty: 300,
        receiveDate: '2026-11-10',
        receivedBy: 'Admin',
      },
    ]);

    expect(res1.addedCount).toBe(1);
    expect(res1.mergedCount).toBe(0);
    expect(res1.rejected).toHaveLength(1);

    // Re-importing same opening row updates/merges it cleanly
    const res2 = repo.importOpeningStock([
      {
        grade: 'B',
        development: 'PVPEEL002D',
        customerName: 'Blue Ridge Apparel',
        batch: 'F2605001',
        batchDeliveryDate: '2026-11-28',
        knittingPo: 'K-260501',
        yarnLot: 'YL-501',
        rollQty: 22,
        kgQty: 500,
        receiveDate: '2026-10-31',
        receivedBy: 'Admin',
      },
    ]);
    expect(res2.addedCount).toBe(0);
    expect(res2.mergedCount).toBe(1);
    expect(res2.receives.find(r => r.batch === 'F2605001')?.grade).toBe('B');
  });

  it('factory createReceivesRepository selects json by default and sqlite when requested', () => {
    const jsonRes = createReceivesRepository(tempDir, 'json');
    expect(jsonRes.driver).toBe('json');

    const sqliteRes = createReceivesRepository(tempDir, 'sqlite');
    expect(sqliteRes.driver).toBe('sqlite');
    if ('close' in sqliteRes.repo && typeof (sqliteRes.repo as any).close === 'function') {
      openRepos.push(sqliteRes.repo as SqliteReceivesRepository);
    }
  });

  it('paired DEMO_RECEIVES + DEMO_RECORDS produce valid FIFO Partial/Delivered/In Stock statuses', () => {
    const allocations = allocateDeliveriesToReceives(DEMO_RECEIVES, DEMO_RECORDS);
    const statuses = new Set(allocations.map(a => a.status));
    expect(statuses.has('Delivered')).toBe(true);
    expect(statuses.has('Partial')).toBe(true);
    expect(statuses.has('In Stock')).toBe(true);

    const stockPos = computeStockPosition(DEMO_RECEIVES, DEMO_RECORDS, '2026-11-24');
    expect(stockPos.closingKg).toBeGreaterThan(0);
    expect(stockPos.openingKg).toBeGreaterThan(0);
  });
});
