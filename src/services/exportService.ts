import * as XLSX from 'xlsx';
import {
  AllocatedReceiveRecord,
  DeliveryRecord,
  AdminExportType,
  DateFilter,
  StockPositionSummary,
  StockBucketMetrics,
  ReceiveAgingSummary,
  AgingGroupSummary,
  OverdueVsPlanSummary,
  OverduePlanRow,
  StockMovementPoint,
  UploadTransactionType,
} from '../types';
import { formatDisplayDateOnly, formatDateToYYYYMMDD } from './storage';
import { formatSharePct } from './formatters';
import { isSampleDelivery, resolveDeliveryGrade } from './receiveValidation';

/**
 * Computes auto-fitted column widths for a SheetJS worksheet.
 */
export function autoFitWorksheetColumns(
  worksheet: XLSX.WorkSheet,
  rows: Record<string, unknown>[],
  minWidth = 10,
  maxWidth = 42
): void {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  worksheet['!cols'] = headers.map(header => {
    let widest = header.length;
    for (const row of rows) {
      const val = row[header];
      const str = val === null || val === undefined ? '' : String(val);
      if (str.length > widest) widest = str.length;
    }
    return { wch: Math.min(maxWidth, Math.max(minWidth, widest + 3)) };
  });
}

/**
 * Generates and downloads an Excel file based on selected export type.
 * Ensures numeric quantities are preserved as numbers.
 */
export function exportToExcel(
  records: DeliveryRecord[],
  exportType: AdminExportType,
  dateFilter?: DateFilter
): void {
  const today = new Date();
  const todayStr = formatDateToYYYYMMDD(today);

  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const yesterdayStr = formatDateToYYYYMMDD(yesterday);

  let filename = `TPL_Greige_${exportType}_${todayStr}.xlsx`;
  let dataRows: Record<string, any>[] = [];

  const mapRecord = (r: DeliveryRecord) => ({
    'SL': r.sl || '',
    'Grade': resolveDeliveryGrade(r),
    'Order Type': r.orderType,
    'Dev Code': r.development,
    'Customer Name': r.customerName || '-',
    'Sales Order': r.salesOrder || '-',
    'Batch ID': r.batch,
    'Color / Shade': r.color || '-',
    'Roll Qty': Number(r.rollQty),
    'KG Qty': Number(r.kgQty),
    'Priority': r.priority || 'Regular',
    'Status': r.status,
    'Received At': r.receivedAt || r.createdAt,
    'Received By': r.receivedBy || 'Admin',
    'Delivered At': r.deliveredAt || '-',
    'Delivered By': r.deliveredBy || '-',
    'Short Qty (KG)': r.shortQty !== undefined && r.shortQty !== null ? Number(r.shortQty) : 0,
    'Linked Stock Lots': Array.isArray(r.linkedReceives) && r.linkedReceives.length > 0
      ? r.linkedReceives.map(l => `${l.knittingPo || l.batch}:${l.usedKg}KG`).join('; ')
      : '-',
    'Remarks': r.remarks || '-',
    'Is Cancelled': r.isCancelled ? 'Yes' : 'No',
    'Cancel Reason': r.cancelReason || '-',
    'Cancelled At': r.cancelledAt || '-',
    'Cancelled By': r.cancelledBy || '-',
    'System Created At': r.createdAt || '-',
  });

  switch (exportType) {
    case 'all': {
      filename = `TPL_Greige_All_Records_${todayStr}.xlsx`;
      dataRows = records.map(mapRecord);
      break;
    }

    case 'previous-day': {
      filename = `TPL_Greige_Previous_Day_${yesterdayStr}.xlsx`;
      const prevRecords = records.filter(r => (r.receivedAt || r.createdAt || '').split(' ')[0].split('T')[0] === yesterdayStr);
      dataRows = prevRecords.map(mapRecord);
      break;
    }

    case 'selected-date': {
      const targetStart = dateFilter?.startDate || todayStr;
      const targetEnd = dateFilter?.endDate || todayStr;
      filename = `TPL_Greige_Delivery_${targetStart}_to_${targetEnd}.xlsx`;
      const filtered = records.filter(r => {
        const d = (r.receivedAt || r.createdAt || '').split(' ')[0].split('T')[0];
        return d >= targetStart && d <= targetEnd;
      });
      dataRows = filtered.map(mapRecord);
      break;
    }

    case 'pending': {
      filename = `TPL_Greige_Pending_Quantities_${todayStr}.xlsx`;
      const pendingRecords = records.filter(r => r.status === 'Pending');
      dataRows = pendingRecords.map(r => {
        const recDate = new Date((r.receivedAt || r.createdAt || '').split(' ')[0]);
        const ageDays = Math.max(0, Math.floor((today.getTime() - recDate.getTime()) / (1000 * 60 * 60 * 24)));
        return {
          ...mapRecord(r),
          'Age (Days)': isNaN(ageDays) ? 0 : ageDays,
        };
      });
      break;
    }

    case 'aging': {
      filename = `TPL_Greige_Aging_Report_${todayStr}.xlsx`;
      const pendingItems = records.filter(r => r.status === 'Pending');
      dataRows = pendingItems.map(r => {
        const recDate = new Date((r.receivedAt || r.createdAt || '').split(' ')[0]);
        const ageDays = Math.max(0, Math.floor((today.getTime() - recDate.getTime()) / (1000 * 60 * 60 * 24)));
        let bracket = '0 - 3 Days';
        if (ageDays >= 15) bracket = '15+ Days (Critical)';
        else if (ageDays >= 8) bracket = '8 - 14 Days (Delayed)';
        else if (ageDays >= 4) bracket = '4 - 7 Days (Moderate)';

        return {
          'Receipt Date': (r.receivedAt || r.createdAt || '').split(' ')[0],
          'Batch': r.batch,
          'Dev Code': r.development,
          'Color': r.color || '-',
          'Grade': resolveDeliveryGrade(r),
          'Order Type': r.orderType,
          'Roll Qty': Number(r.rollQty),
          'KG Qty': Number(r.kgQty),
          'Age (Days)': isNaN(ageDays) ? 0 : ageDays,
          'Aging Bracket': bracket,
          'Remarks': r.remarks || '',
        };
      });
      dataRows.sort((a, b) => b['Age (Days)'] - a['Age (Days)']);
      break;
    }

    case 'development-wise': {
      filename = `TPL_Greige_Development_Summary_${todayStr}.xlsx`;
      const map: Record<string, { dev: string; rolls: number; kg: number; batches: Set<string>; bulkKg: number; sampleKg: number; deliveredKg: number; pendingKg: number }> = {};

      records.forEach(r => {
        const isSample = isSampleDelivery(r);
        const dev = isSample ? 'Sample' : (r.development || 'UNKNOWN').trim().toUpperCase();
        if (!map[dev]) {
          map[dev] = { dev, rolls: 0, kg: 0, batches: new Set(), bulkKg: 0, sampleKg: 0, deliveredKg: 0, pendingKg: 0 };
        }
        map[dev].rolls += Number(r.rollQty) || 0;
        map[dev].kg += Number(r.kgQty) || 0;
        map[dev].batches.add(r.batch);
        if (!isSample) map[dev].bulkKg += Number(r.kgQty) || 0;
        else map[dev].sampleKg += Number(r.kgQty) || 0;

        if (r.status === 'Delivered') map[dev].deliveredKg += Number(r.kgQty) || 0;
        else map[dev].pendingKg += Number(r.kgQty) || 0;
      });

      dataRows = Object.values(map).map(item => ({
        'Development Code': item.dev,
        'Total Batches': item.batches.size,
        'Total Rolls': item.rolls,
        'Total KG': Number(item.kg.toFixed(2)),
        'Delivered KG': Number(item.deliveredKg.toFixed(2)),
        'Pending KG': Number(item.pendingKg.toFixed(2)),
        'Bulk KG': Number(item.bulkKg.toFixed(2)),
        'Sample KG': Number(item.sampleKg.toFixed(2)),
      }));
      dataRows.sort((a, b) => b['Total KG'] - a['Total KG']);
      break;
    }

    case 'batch-wise': {
      filename = `TPL_Greige_Batch_Details_${todayStr}.xlsx`;
      dataRows = records.map(mapRecord);
      dataRows.sort((a, b) => a['Batch'].localeCompare(b['Batch']));
      break;
    }

    case 'receiving-delivery-summary': {
      filename = `TPL_Greige_Daily_Summary_${todayStr}.xlsx`;
      const dateMap: Record<string, { date: string; recRolls: number; recKg: number; delRolls: number; delKg: number }> = {};

      records.forEach(r => {
        const d = (r.receivedAt || r.createdAt || '').split(' ')[0].split('T')[0];
        if (!dateMap[d]) {
          dateMap[d] = { date: d, recRolls: 0, recKg: 0, delRolls: 0, delKg: 0 };
        }
        dateMap[d].recRolls += Number(r.rollQty) || 0;
        dateMap[d].recKg += Number(r.kgQty) || 0;
        if (r.status === 'Delivered') {
          dateMap[d].delRolls += Number(r.rollQty) || 0;
          dateMap[d].delKg += Number(r.kgQty) || 0;
        }
      });

      dataRows = Object.values(dateMap).map(item => ({
        'Date': formatDisplayDateOnly(item.date),
        'Received Rolls': item.recRolls,
        'Received KG': Number(item.recKg.toFixed(2)),
        'Delivered Rolls': item.delRolls,
        'Delivered KG': Number(item.delKg.toFixed(2)),
        'Net Remaining KG': Number((item.recKg - item.delKg).toFixed(2)),
      }));
      dataRows.sort((a, b) => b['Date'].localeCompare(a['Date']));
      break;
    }
  }

  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  autoFitWorksheetColumns(worksheet, dataRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'TPL Greige Data');

  XLSX.writeFile(workbook, filename);
}

/**
 * Exports Receiving Ledger rows (including FIFO-allocated delivered/balance KG and derived status).
 */
export function exportReceivesToExcel(
  rows: (AllocatedReceiveRecord & { ageDays?: number })[],
  label = 'Ledger'
): void {
  const todayStr = formatDateToYYYYMMDD(new Date());
  const dataRows = rows.map(r => ({
    'SL': r.sl,
    'Grade': r.grade,
    'Development': r.development,
    'Customer': r.customerName || '-',
    'Batch': r.batch || 'In Stock (No Batch)',
    'Knitting PO': r.knittingPo,
    'Yarn Lot': r.yarnLot || '-',
    'Rolls': Number(r.rollQty) || 0,
    'Received KG': Number(r.kgQty) || 0,
    'Delivered KG': Number(r.deliveredKg) || 0,
    'Balance KG': Number(r.balanceKg) || 0,
    'Receive Date': r.receiveDate,
    'Batch Delivery Date': r.batchDeliveryDate || '-',
    'Opening Stock': r.isOpeningStock ? 'Yes' : 'No',
    'Status': r.isCancelled ? 'Cancelled' : r.status,
    'Age (Days)': r.balanceKg > 0 && !r.isCancelled ? (r.ageDays ?? 0) : 0,
    'Delivered At': r.deliveredAt || '-',
    'Received By': r.receivedBy || 'Admin',
    'Remarks': r.remarks || '',
  }));

  const worksheet = XLSX.utils.json_to_sheet(dataRows);
  autoFitWorksheetColumns(worksheet, dataRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Receiving Ledger');
  XLSX.writeFile(workbook, `TPL_Greige_Receiving_${label}_${todayStr}.xlsx`);
}

/**
 * Downloads a clean Excel template for Bulk Stock & Opening Stock upload with exact columns
 * (Grade, Deve, Customer, Batch, Delivery Date, Knitting PO, Yarn Lot, Roll, KG, Receive date),
 * including single-batch, multi-line batch + delivery date, and Sample examples.
 */
export function exportPurchasedStockTemplate(): void {
  const todayStr = formatDateToYYYYMMDD(new Date());
  const sampleRows = [
    {
      'Date': '08-Jul-2026',
      'MoT': 'Received-From-supplier',
      'Challan': '25676',
      'PO': 'KSG260000006',
      'Import Inv': 'FHD/TALISMAN/113/2026',
      'Import LC': 'LC 5614040126270005',
      'MRN': '',
      'Dev': 'SVCSB0547A',
      'Customer': 'Four H Dyeing & Printing Ltd.',
      'Buyer': 'Vernar',
      'F/T': 'Single Jersey',
      'Composition': '66% Viscose 29% Nylon 5% Elastane',
      'GSM': 160,
      'Sales Order': 'SAL2600136',
      'Color': 'Dark',
      'Batch': '',
      'Lot': 'Z2909,S3-R1625/1',
      'Rcvd. Roll Qty': 69,
      'Rcvd. KG Qty': 1600.0,
      'Del. Roll Qty': '',
      'Del. KG Qty': '',
    },
    {
      'Date': '16-Jul-2026',
      'MoT': 'Delivery-to-Batching',
      'Challan': '',
      'PO': '',
      'Import Inv': '',
      'Import LC': '',
      'MRN': '',
      'Dev': 'SVCSB0547A',
      'Customer': 'Four H Dyeing & Printing Ltd.',
      'Buyer': 'Vernar',
      'F/T': 'Single Jersey',
      'Composition': '66% Viscose 29% Nylon 5% Elastane',
      'GSM': 160,
      'Sales Order': 'SAL2600136',
      'Color': 'Dark',
      'Batch': 'F2602668',
      'Lot': 'Z2909,S3-R1625/1',
      'Rcvd. Roll Qty': '',
      'Rcvd. KG Qty': '',
      'Del. Roll Qty': 22,
      'Del. KG Qty': 500.69,
    },
    {
      'Date': '25-Aug-2026',
      'MoT': 'Delivery-to-Lab',
      'Challan': '',
      'PO': '',
      'Import Inv': '',
      'Import LC': '',
      'MRN': '',
      'Dev': 'SVCSB0547B',
      'Customer': 'Four H Dyeing & Printing Ltd.',
      'Buyer': 'Vernar',
      'F/T': 'Single Jersey',
      'Composition': '66% Viscose 29% Nylon 5% Elastane',
      'GSM': 160,
      'Sales Order': 'SAL2600091',
      'Color': 'Black',
      'Batch': '',
      'Lot': 'D2658-HT2602',
      'Rcvd. Roll Qty': '',
      'Rcvd. KG Qty': '',
      'Del. Roll Qty': 1,
      'Del. KG Qty': 4.0,
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleRows);
  autoFitWorksheetColumns(worksheet, sampleRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, 'Purchased Stock');
  XLSX.writeFile(workbook, `TPL_Purchased_Stock_Merge_Template_${todayStr}.xlsx`);
}

export function exportOpeningStockTemplate(
  mode: UploadTransactionType = 'bulk-stock'
): void {
  if (mode === 'purchased-stock') {
    exportPurchasedStockTemplate();
    return;
  }

  const todayStr = formatDateToYYYYMMDD(new Date());
  const isOpening = mode === 'opening-stock';
  const sampleRows = [
    {
      'Grade': 'A',
      'Deve': 'PVPEEL002D',
      'Customer': 'DIVINE INTIMATES LTD.',
      'Batch': 'F260101',
      'Delivery Date': todayStr,
      'Knitting PO': 'K260001',
      'Yarn Lot': 'YL-4021',
      'Roll': 18,
      'KG': 420.5,
      'Receive date': todayStr,
      'Opening Stock': isOpening ? 'Yes' : 'No',
      'Remarks': isOpening ? 'Carry-forward bulk opening stock' : 'Single batch stock upload',
    },
    {
      'Grade': 'A',
      'Deve': 'SCMOZ0410B',
      'Customer': 'Talisman Limited',
      'Batch': 'F260102\nF260103',
      'Delivery Date': `${todayStr}\n${todayStr}`,
      'Knitting PO': 'K260002',
      'Yarn Lot': 'YL-4022',
      'Roll': '10\n12',
      'KG': '240.00\n285.50',
      'Receive date': todayStr,
      'Opening Stock': isOpening ? 'Yes' : 'No',
      'Remarks': 'Multi-batch example (Alt+Enter new line in Batch, Delivery Date, Roll, KG)',
    },
    {
      'Grade': 'Sample',
      'Deve': 'SPOSV0566B',
      'Customer': 'R&D Sample',
      'Batch': 'SF260012',
      'Delivery Date': todayStr,
      'Knitting PO': 'SK260008',
      'Yarn Lot': 'YL-S102',
      'Roll': 2,
      'KG': 38.25,
      'Receive date': todayStr,
      'Opening Stock': isOpening ? 'Yes' : 'No',
      'Remarks': 'Sample stock (Knitting PO must start with SK)',
    },
    {
      'Grade': 'A',
      'Deve': 'DPOSV0601A',
      'Customer': 'GMA',
      'Batch': '',
      'Delivery Date': '',
      'Knitting PO': 'K260015',
      'Yarn Lot': 'YL-4030',
      'Roll': 14,
      'KG': 310.0,
      'Receive date': todayStr,
      'Opening Stock': isOpening ? 'Yes' : 'No',
      'Remarks': 'Not yet delivered (Batch & Delivery Date blank = In Stock)',
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleRows);
  autoFitWorksheetColumns(worksheet, sampleRows);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    isOpening ? 'Opening Stock Template' : 'Bulk Stock Template'
  );
  XLSX.writeFile(
    workbook,
    isOpening
      ? `TPL_Greige_Opening_Stock_Template_${todayStr}.xlsx`
      : `TPL_Greige_Bulk_Stock_Template_${todayStr}.xlsx`
  );
}

export function exportBulkStockTemplate(): void {
  exportOpeningStockTemplate('bulk-stock');
}

// ============================================================================
// PHASE 4: STOCK ANALYSIS & RECEIVE AGING EXCEL EXPORTS
// ============================================================================

function appendAutoSheet(
  workbook: XLSX.WorkBook,
  sheetName: string,
  rows: Record<string, unknown>[]
): void {
  const safeName = sheetName.slice(0, 31);
  const effectiveRows = rows.length > 0 ? rows : [{ Message: 'No records for selected criteria' }];
  const ws = XLSX.utils.json_to_sheet(effectiveRows);
  autoFitWorksheetColumns(ws, effectiveRows);
  XLSX.utils.book_append_sheet(workbook, ws, safeName);
}

function mapStockBucketsToRows(labelCol: string, buckets: StockBucketMetrics[], totalClosingKg: number) {
  return buckets.map(b => ({
    [labelCol]: b.key,
    'Opening KG': Number(b.openingKg.toFixed(2)),
    'Received KG': Number(b.receivedKg.toFixed(2)),
    'Delivered KG': Number(b.deliveredKg.toFixed(2)),
    'Closing KG': Number(b.closingKg.toFixed(2)),
    'Share (%)': formatSharePct(b.closingKg, totalClosingKg),
    'In-Stock Rolls': b.rolls,
    'In-Stock Batches': b.batches,
  }));
}

export function buildStockPositionWorkbook(pos: StockPositionSummary): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  appendAutoSheet(wb, 'Overview', [
    {
      'As-Of Date': pos.asOfDate,
      'Opening Stock (KG)': Number(pos.openingKg.toFixed(2)),
      'Received (KG)': Number(pos.receivedKg.toFixed(2)),
      'FIFO Delivered (KG)': Number(pos.deliveredKg.toFixed(2)),
      'Closing Stock (KG)': Number(pos.closingKg.toFixed(2)),
      'In-Stock Rolls': pos.rolls,
      'Active Stock Batches': pos.batches,
      'In Stock Lots': pos.inStockCount,
      'Partial Lots': pos.partialCount,
      'Delivered Lots': pos.deliveredCount,
    },
  ]);

  appendAutoSheet(wb, 'By Grade', mapStockBucketsToRows('Grade', pos.byGrade, pos.closingKg));
  appendAutoSheet(wb, 'By Development', mapStockBucketsToRows('Development', pos.byDevelopment, pos.closingKg));
  appendAutoSheet(wb, 'By Customer', mapStockBucketsToRows('Customer', pos.byCustomer, pos.closingKg));
  appendAutoSheet(wb, 'By Batch', mapStockBucketsToRows('Batch', pos.byBatch, pos.closingKg));

  return wb;
}

export function exportStockPositionReport(pos: StockPositionSummary): void {
  const wb = buildStockPositionWorkbook(pos);
  XLSX.writeFile(wb, `TPL_Stock_Position_Summary_${pos.asOfDate || formatDateToYYYYMMDD(new Date())}.xlsx`);
}

export function exportStockBucketReport(
  sheetTitle: string,
  filenamePrefix: string,
  labelCol: string,
  buckets: StockBucketMetrics[],
  totalClosingKg: number,
  asOfDate: string
): void {
  const wb = XLSX.utils.book_new();
  appendAutoSheet(wb, sheetTitle, mapStockBucketsToRows(labelCol, buckets, totalClosingKg));
  XLSX.writeFile(wb, `${filenamePrefix}_${asOfDate || formatDateToYYYYMMDD(new Date())}.xlsx`);
}

function mapAgingGroupRows(labelCol: string, groups: AgingGroupSummary[], totalBalanceKg: number) {
  return groups.map(g => ({
    [labelCol]: g.key,
    'Balance KG': Number(g.kg.toFixed(2)),
    'Share (%)': formatSharePct(g.kg, totalBalanceKg),
    'Batches': g.batches,
    'Est. Rolls': g.rolls,
    'Weighted Avg Age (Days)': g.weightedAvgAgeDays,
    'Max Age (Days)': g.maxAgeDays,
  }));
}

export function buildReceiveAgingWorkbook(aging: ReceiveAgingSummary): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  appendAutoSheet(
    wb,
    'Aging Buckets',
    aging.buckets.map(b => ({
      'Aging Bucket': b.bucket,
      'Total Balance KG': Number(b.kg.toFixed(2)),
      'Share (%)': formatSharePct(b.kg, aging.totalBalanceKg),
      'Batches': b.batches,
      'Est. Rolls': b.rolls,
      'Grade A (KG)': Number(b.byGrade.A.toFixed(2)),
      'Grade B (KG)': Number(b.byGrade.B.toFixed(2)),
      'Grade C (KG)': Number(b.byGrade.C.toFixed(2)),
      'Grade D (KG)': Number(b.byGrade.D.toFixed(2)),
      'Sample (KG)': Number(b.byGrade.Sample.toFixed(2)),
    }))
  );

  appendAutoSheet(
    wb,
    'Aging Detail',
    aging.rows.map(r => ({
      'SL': r.sl,
      'Batch': r.batch,
      'Grade': r.grade,
      'Development': r.development,
      'Customer': r.customerName,
      'Knitting PO': r.knittingPo,
      'Yarn Lot': r.yarnLot,
      'Receive Date': r.receiveDate,
      'Plan Delivery Date': r.batchDeliveryDate,
      'Age (Days)': r.ageDays,
      'Aging Bucket': r.bucket,
      'Status': r.status,
      'Received KG': Number(r.kgQty.toFixed(2)),
      'Delivered KG': Number(r.deliveredKg.toFixed(2)),
      'Balance KG': Number(r.balanceKg.toFixed(2)),
      'Opening Stock': r.isOpeningStock ? 'Yes' : 'No',
    }))
  );

  appendAutoSheet(wb, 'By Grade', mapAgingGroupRows('Grade', aging.byGrade, aging.totalBalanceKg));
  appendAutoSheet(wb, 'By Development', mapAgingGroupRows('Development', aging.byDevelopment, aging.totalBalanceKg));
  appendAutoSheet(wb, 'By Customer', mapAgingGroupRows('Customer', aging.byCustomer, aging.totalBalanceKg));
  appendAutoSheet(wb, 'By Knitting PO', mapAgingGroupRows('Knitting PO', aging.byKnittingPo, aging.totalBalanceKg));
  appendAutoSheet(wb, 'By Yarn Lot', mapAgingGroupRows('Yarn Lot', aging.byYarnLot, aging.totalBalanceKg));

  return wb;
}

export function exportReceiveAgingReport(aging: ReceiveAgingSummary): void {
  const wb = buildReceiveAgingWorkbook(aging);
  XLSX.writeFile(wb, `TPL_Receive_Aging_${aging.asOfDate || formatDateToYYYYMMDD(new Date())}.xlsx`);
}

function mapOverduePlanRows(rows: OverduePlanRow[]) {
  return rows.map(r => ({
    'SL': r.sl,
    'Plan Status': r.planStatus,
    'Days Overdue / Diff': r.daysOverdue,
    'Batch': r.batch,
    'Grade': r.grade,
    'Development': r.development,
    'Customer': r.customerName,
    'Knitting PO': r.knittingPo,
    'Yarn Lot': r.yarnLot,
    'Receive Date': r.receiveDate,
    'Plan Delivery Date': r.batchDeliveryDate,
    'Balance KG': Number(r.balanceKg.toFixed(2)),
    'Rolls': r.rollQty,
    'Status': r.status,
  }));
}

export function buildOverdueVsPlanWorkbook(overdue: OverdueVsPlanSummary): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  appendAutoSheet(
    wb,
    'Customer Risk',
    overdue.byCustomer.map(c => ({
      'Customer': c.customer,
      'Overdue Batches': c.overdueBatches,
      'Overdue KG': Number(c.overdueKg.toFixed(2)),
      'Max Days Overdue': c.maxDaysOverdue,
      'Due Today KG': Number(c.dueTodayKg.toFixed(2)),
      'Due Soon (<=3d) KG': Number(c.dueSoonKg.toFixed(2)),
    }))
  );

  appendAutoSheet(wb, 'Overdue', mapOverduePlanRows(overdue.overdueRows));
  appendAutoSheet(wb, 'Due Today', mapOverduePlanRows(overdue.dueTodayRows));
  appendAutoSheet(wb, 'Due Soon', mapOverduePlanRows(overdue.dueSoonRows));

  return wb;
}

export function exportOverdueVsPlanReport(overdue: OverdueVsPlanSummary): void {
  const wb = buildOverdueVsPlanWorkbook(overdue);
  XLSX.writeFile(wb, `TPL_Overdue_Vs_Plan_${overdue.asOfDate || formatDateToYYYYMMDD(new Date())}.xlsx`);
}

export function buildStockMovementWorkbook(
  daily: StockMovementPoint[],
  monthly: StockMovementPoint[]
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const mapPoint = (p: StockMovementPoint) => ({
    'Period': p.period,
    'Label': p.label,
    'Opening KG': Number(p.openingKg.toFixed(2)),
    'Received KG': Number(p.receivedKg.toFixed(2)),
    'Delivered KG': Number(p.deliveredKg.toFixed(2)),
    'Closing KG': Number(p.closingKg.toFixed(2)),
    'Received Batches': p.receivedBatches,
    'Delivered Batches': p.deliveredBatches,
  });

  appendAutoSheet(wb, 'Daily Movement', daily.map(mapPoint));
  appendAutoSheet(wb, 'Monthly Movement', monthly.map(mapPoint));
  return wb;
}

export function exportStockMovementReport(
  daily: StockMovementPoint[],
  monthly: StockMovementPoint[],
  startDate: string,
  endDate: string
): void {
  const wb = buildStockMovementWorkbook(daily, monthly);
  XLSX.writeFile(wb, `TPL_Stock_Movement_${startDate}_to_${endDate}.xlsx`);
}

