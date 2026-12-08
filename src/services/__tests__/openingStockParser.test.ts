import { describe, it, expect } from 'vitest';
import * as XLSX from 'xlsx';
import {
  parseBulkStockRows,
  parseBulkStockWorkbook,
  parseOpeningStockRows,
  parseOpeningStockWorkbook,
  parseRollKgPair,
  parseSpreadsheetDate,
  summarizeParsedUploadRows,
} from '../openingStockParser';
import { DeliveryRecord } from '../../types';

describe('openingStockParser', () => {
  it('parses Excel serial numbers and DD/MM/YYYY into wall-clock YYYY-MM-DD without timezone drift', () => {
    // 46320 in Excel 1900 date system corresponds to 2026-10-25
    expect(parseSpreadsheetDate(46320)).toBe('2026-10-25');
    expect(parseSpreadsheetDate('25/10/2026')).toBe('2026-10-25');
    expect(parseSpreadsheetDate('2026-10-25 14:30:00')).toBe('2026-10-25');
  });

  it('normalizes valid bulk and sample rows and flags invalid PO prefixes', () => {
    const parsed = parseOpeningStockRows(
      [
        {
          Grade: 'a',
          Development: 'pvpeel002d',
          'Customer Name': 'DIVINE INTIMATES LTD.',
          Batch: 'f260101',
          'Batch Delivery Date': '2026-11-28',
          'Knitting PO': 'k260001',
          'Yarn Lot': 'yl-10',
          'Roll Qty': '12',
          'KG Qty': '245.55',
          'Receive Date': '2026-11-01',
        },
        {
          Grade: 'Sample',
          Development: 'sposv0566b',
          'Customer Name': '',
          Batch: 'sf260005',
          'Batch Delivery Date': '2026-11-30',
          'Knitting PO': 'sk260008',
          'Yarn Lot': '',
          'Roll Qty': 2,
          'KG Qty': 40,
          'Receive Date': '2026-11-02',
        },
        {
          Grade: 'Sample',
          Development: 'sposv0566b',
          Batch: 'sf260009',
          'Batch Delivery Date': '2026-11-30',
          'Knitting PO': 'K260009', // invalid for Sample (needs SK)
          'Roll Qty': 1,
          'KG Qty': 15,
          'Receive Date': '2026-11-02',
        },
      ],
      'AdminUser'
    );

    expect(parsed).toHaveLength(3);
    expect(parsed[0].valid).toBe(true);
    expect(parsed[0].normalized).toMatchObject({
      grade: 'A',
      development: 'PVPEEL002D',
      batch: 'F260101',
      knittingPo: 'K260001',
      yarnLot: 'YL-10',
      rollQty: 12,
      kgQty: 245.55,
      isOpeningStock: true,
      receivedBy: 'AdminUser',
    });

    expect(parsed[1].valid).toBe(true);
    expect(parsed[1].normalized?.customerName).toBe('R&D Sample');
    expect(parsed[1].normalized?.knittingPo).toBe('SK260008');

    expect(parsed[2].valid).toBe(false);
    expect(parsed[2].errors.some(e => e.includes('SK'))).toBe(true);
  });

  it('reads binary .xlsx workbook buffers via SheetJS accurately', () => {
    const ws = XLSX.utils.json_to_sheet([
      {
        Grade: 'B',
        Development: 'DPOSV0601A',
        'Customer Name': 'GMA',
        Batch: 'F260202',
        'Batch Delivery Date': '2026-12-05',
        'Knitting PO': 'K260055',
        'Yarn Lot': 'YL-99',
        'Roll Qty': 10,
        'KG Qty': 210.75,
        'Receive Date': '2026-11-10',
      },
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Opening');
    const arr = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const rows = parseOpeningStockWorkbook(arr, 'Admin');
    expect(rows).toHaveLength(1);
    expect(rows[0].valid).toBe(true);
    expect(rows[0].normalized?.batch).toBe('F260202');
    expect(rows[0].normalized?.kgQty).toBe(210.75);
  });

  it('parses exact bulk template columns, combined Roll KG, and multi-line batches with matching Delivery Dates', () => {
    expect(parseRollKgPair('18 / 420.5')).toEqual({ rolls: 18, kg: 420.5 });
    expect(parseRollKgPair('12R 300.25KG')).toEqual({ rolls: 12, kg: 300.25 });

    const deliveries: DeliveryRecord[] = [
      {
        id: 'del-1',
        sl: 1,
        orderType: 'Bulk',
        grade: 'A',
        development: 'SCMOZ0410B',
        batch: 'F260501',
        customerName: 'DIVINE INTIMATES LTD.',
        salesOrder: 'SO-1',
        rollQty: 10,
        kgQty: 200,
        priority: 'Regular',
        color: 'BLACK',
        remarks: '',
        receivedAt: '2026-11-15 09:00',
        receivedBy: 'Admin',
        status: 'Delivered',
        deliveredAt: '2026-11-18 14:15',
        deliveredBy: 'Admin',
        createdAt: '2026-11-15 09:00',
      },
    ];

    const parsed = parseBulkStockRows(
      [
        // Single-line row with combined Roll KG & exact template column headers
        {
          Grade: 'A',
          Deve: 'SCMOZ0410B',
          Customer: 'DIVINE INTIMATES LTD.',
          Batch: 'F260501',
          'Delivery Date': '2026-11-25', // Overridden by Delivered date 2026-11-18
          'Knitting PO': 'K260120',
          'Yarn Lot': 'YL-501',
          'Roll KG': '10 / 200',
          'Receive date': '2026-11-14',
        },
        // Multi-line batch & matching multi-line delivery date with total Roll & KG split evenly
        {
          Grade: 'B',
          Deve: 'PVPEEL002D',
          Customer: 'GMA',
          Batch: 'F260502\nF260503',
          'Delivery Date': '2026-11-26\n2026-11-28',
          'Knitting PO': 'K260121\nK260122',
          'Yarn Lot': 'YL-502',
          Roll: 12,
          KG: 300,
          'Receive date': '2026-11-16',
        },
      ],
      {
        receivedByFallback: 'Admin',
        uploadType: 'bulk-stock',
        deliveries,
        syncDatesFromMatchedDeliveries: true,
      }
    );

    expect(parsed).toHaveLength(3);

    // Row 1 matched Delivered record & inherited its delivery date
    expect(parsed[0].valid).toBe(true);
    expect(parsed[0].normalized?.isOpeningStock).toBe(false);
    expect(parsed[0].normalized?.batchDeliveryDate).toBe('2026-11-18');
    expect(parsed[0].dateTakenFromDelivery).toBe(true);
    expect(parsed[0].matchedDelivery?.status).toBe('Delivered');
    expect(parsed[0].normalized?.rollQty).toBe(10);
    expect(parsed[0].normalized?.kgQty).toBe(200);

    // Row 2 expanded into 2.1 and 2.2 cleanly
    expect(parsed[1].valid).toBe(true);
    expect(parsed[1].rowLabel).toBe('2.1');
    expect(parsed[1].expandedFromMultiLine).toBe(true);
    expect(parsed[1].normalized?.batch).toBe('F260502');
    expect(parsed[1].normalized?.batchDeliveryDate).toBe('2026-11-26');
    expect(parsed[1].normalized?.knittingPo).toBe('K260121');
    expect(parsed[1].normalized?.rollQty).toBe(6);
    expect(parsed[1].normalized?.kgQty).toBe(150);

    expect(parsed[2].valid).toBe(true);
    expect(parsed[2].rowLabel).toBe('2.2');
    expect(parsed[2].normalized?.batch).toBe('F260503');
    expect(parsed[2].normalized?.batchDeliveryDate).toBe('2026-11-28');
    expect(parsed[2].normalized?.knittingPo).toBe('K260122');
    expect(parsed[2].normalized?.rollQty).toBe(6);
    expect(parsed[2].normalized?.kgQty).toBe(150);

    const summary = summarizeParsedUploadRows(parsed);
    expect(summary.sourceRowCount).toBe(2);
    expect(summary.expandedLotCount).toBe(3);
    expect(summary.totalRolls).toBe(22);
    expect(summary.totalKg).toBe(500);
    expect(summary.matchedDeliveredCount).toBe(1);
    expect(summary.matchedDeliveredKg).toBe(200);
    expect(summary.multiLineBatchRows).toBe(1);
  });

  it('flags mismatched multi-line Delivery Date counts cleanly', () => {
    const parsed = parseBulkStockRows(
      [
        {
          Grade: 'A',
          Deve: 'DEV-1',
          Customer: 'GMA',
          Batch: 'F260601\nF260602\nF260603',
          'Delivery Date': '2026-11-20\n2026-11-21', // 2 dates for 3 batches
          'Knitting PO': 'K260200',
          Roll: 9,
          KG: 180,
          'Receive date': '2026-11-10',
        },
      ],
      { uploadType: 'bulk-stock' }
    );

    expect(parsed).toHaveLength(3);
    expect(parsed.every(r => !r.valid)).toBe(true);
    expect(parsed[0].errors.some(e => e.includes('3 matching Batch lines'))).toBe(true);
  });

  it('allows missing Batch and Delivery Date for rows that are not delivered yet (In Stock)', () => {
    const parsed = parseBulkStockRows(
      [
        {
          Grade: 'A',
          Deve: 'PVPEEL002D',
          Customer: 'GMA',
          Batch: '',
          'Delivery Date': '',
          'Knitting PO': 'K260301',
          'Yarn Lot': 'YL-301',
          Roll: 14,
          KG: 310.5,
          'Receive date': '2026-11-18',
        },
        {
          Grade: 'B',
          Deve: 'SCMOZ0410B',
          Customer: 'Talisman Limited',
          Batch: 'F260999',
          'Delivery Date': '',
          'Knitting PO': 'K260302',
          'Yarn Lot': 'YL-302',
          Roll: 8,
          KG: 175,
          'Receive date': '2026-11-18',
        },
      ],
      { uploadType: 'bulk-stock', deliveries: [] }
    );

    expect(parsed).toHaveLength(2);
    expect(parsed[0].valid).toBe(true);
    expect(parsed[0].normalized).toMatchObject({
      batch: '',
      batchDeliveryDate: '',
      knittingPo: 'K260301',
      rollQty: 14,
      kgQty: 310.5,
      isOpeningStock: false,
    });
    expect(parsed[0].matchedDelivery).toBeUndefined();

    expect(parsed[1].valid).toBe(true);
    expect(parsed[1].normalized).toMatchObject({
      batch: 'F260999',
      batchDeliveryDate: '',
      knittingPo: 'K260302',
    });
  });

  it('parses DD-MMM-YYYY / D-MMM-YYYY dates and Purchased Stock sheet (skipping top totals row, mapping Lot -> knittingPo, blank yarnLot, and Delivery-to-Batching/Lab)', () => {
    expect(parseSpreadsheetDate('26-Feb-2026')).toBe('2026-02-26');
    expect(parseSpreadsheetDate('12-Sep-2025')).toBe('2025-09-12');
    expect(parseSpreadsheetDate('7-Sep-2026')).toBe('2026-09-07');
    expect(parseSpreadsheetDate('16-Jul-2026')).toBe('2026-07-16');

    // Simulate exact Purchased Stock sheet with a top totals row above the header row
    const aoa = [
      ['', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', '', 6615, 163878.17, 6439, 159617.21, 176, 4260.96],
      ['Date', 'MoT', 'Dev', 'Customer', 'Buyer', 'Sales Order', 'Color', 'Batch', 'Lot', 'Rcvd. Roll Qty', 'Rcvd. KG Qty', 'Del. Roll Qty', 'Del. KG Qty'],
      ['08-Jul-2026', 'Received-From-supplier', 'SVCSB0547A', 'Four H D', 'Vernar', 'SAL2600136', 'Dark', '', 'Z2909,S3-R1625/1', 69, 1600.00, '', ''],
      ['16-Jul-2026', 'Delivery-to-Batching', 'SVCSB0547A', 'Four H D', 'Vernar', 'SAL2600136', 'Dark', 'F2602668', 'Z2909,S3-R1625/1', '', '', 22, 500.69],
      ['31-Aug-2026', 'Delivery-to-Batching', 'SVCBI0411A', 'Four H D', 'PVH', 'SAL2600094', '', 'SF2600476', '1597/1', '', '', 1, 20.00],
      ['25-Aug-2026', 'Delivery-to-Lab', 'SVCSB0547B', 'Four H D', 'Vernar', 'SAL2600091', 'Black', '', 'D2658-HT2602', '', '', '-', 4.00],
      ['09-Jul-2026', 'Received-From-supplier', 'DEV-A1', 'Four H D', 'PVH', 'SAL2600999', 'Navy', 'A260012', 'LOT-A9', 5, 110.25, '', ''],
    ];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Purchased Stock');
    const arr = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const rows = parseBulkStockWorkbook(arr, {
      receivedByFallback: 'Admin',
      uploadType: 'purchased-stock',
    });

    expect(rows).toHaveLength(5);
    expect(rows.every(r => r.valid)).toBe(true);

    // Row 1: Received-From-supplier (blank Batch, Lot -> knittingPo, yarnLot blank)
    expect(rows[0].rowKind).toBe('receive');
    expect(rows[0].normalized).toMatchObject({
      grade: 'A',
      development: 'SVCSB0547A',
      batch: '',
      knittingPo: 'Z2909,S3-R1625/1',
      yarnLot: '',
      rollQty: 69,
      kgQty: 1600,
      receiveDate: '2026-07-08',
      isPurchasedStock: true,
      salesOrder: 'SAL2600136',
      color: 'DARK',
    });

    // Row 2: Delivery-to-Batching with F-prefix batch
    expect(rows[1].rowKind).toBe('delivery-issue');
    expect(rows[1].deliveryIssue).toMatchObject({
      grade: 'A',
      batch: 'F2602668',
      knittingPo: 'Z2909,S3-R1625/1',
      deliveryDate: '2026-07-16',
      rollQty: 22,
      kgQty: 500.69,
      isLabDelivery: false,
    });

    // Row 3: SF-prefix batch auto-classified as Sample grade
    expect(rows[2].rowKind).toBe('delivery-issue');
    expect(rows[2].deliveryIssue?.grade).toBe('Sample');
    expect(rows[2].deliveryIssue?.batch).toBe('SF2600476');

    // Row 4: Delivery-to-Lab without batch generates LAB-* batch with Sample grade
    expect(rows[3].rowKind).toBe('delivery-issue');
    expect(rows[3].deliveryIssue?.isLabDelivery).toBe(true);
    expect(rows[3].deliveryIssue?.grade).toBe('Sample');
    expect(rows[3].deliveryIssue?.batch).toMatch(/^LAB-20260825-/);
    expect(rows[3].deliveryIssue?.kgQty).toBe(4);

    // Row 5: A-prefix batch allowed on receive
    expect(rows[4].rowKind).toBe('receive');
    expect(rows[4].normalized?.batch).toBe('A260012');

    const summary = summarizeParsedUploadRows(rows);
    expect(summary.receiveValidCount).toBe(2);
    expect(summary.deliveryIssueCount).toBe(3);
    expect(summary.deliveryIssueKg).toBe(524.69);
    expect(summary.totalKg).toBe(1710.25);
  });
});

