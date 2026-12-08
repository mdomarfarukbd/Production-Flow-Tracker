import { DeliveryRecord, DeliveryStockLink, ReceiveGrade, ReceiveRecord } from '../types';
import { extractLiteralDate, round2 } from '../services/formatters';
import { normalizeUpper } from '../services/receiveValidation';

export interface AutoLinkOutcome {
  updatedRecords: DeliveryRecord[];
  changed: boolean;
  linkedLotsCount: number;
  linkedKgTotal: number;
  matchedBatches: string[];
  createdDeliveriesCount?: number;
  updatedDeliveriesCount?: number;
}

export interface BulkUploadRowMeta {
  batch?: string;
  batchDeliveryDate?: string;
  salesOrder?: string;
  color?: string;
  hasExplicitDeliveryDate?: boolean;
}

export interface BulkDeliveryIssueInput {
  grade?: ReceiveGrade;
  development: string;
  customerName?: string;
  batch: string;
  deliveryDate: string;
  knittingPo: string;
  rollQty: number;
  kgQty: number;
  salesOrder?: string;
  color?: string;
  mot?: string;
  isLabDelivery?: boolean;
  remarks?: string;
}

/**
 * Enriches raw upload rows before saving so any row matching an active Delivered batch
 * inherits its delivery date when syncDeliveryDatesFromMatched is enabled or when sheet batchDeliveryDate is blank.
 * Also preserves whether the uploaded row originally supplied an explicit delivery date (`hasExplicitDeliveryDate`).
 */
export function prepareUploadRowsWithDeliveryDates(
  rows: unknown[],
  deliveries: DeliveryRecord[],
  syncDeliveryDatesFromMatched: boolean = true
): unknown[] {
  const deliveredByBatch = new Map<string, DeliveryRecord>();
  for (const d of deliveries) {
    if (!d || d.isCancelled) continue;
    const key = normalizeUpper(d.batch);
    if (!key) continue;
    const prev = deliveredByBatch.get(key);
    if (!prev || (d.status === 'Delivered' && prev.status !== 'Delivered')) {
      deliveredByBatch.set(key, d);
    }
  }

  return rows.map(row => {
    if (!row || typeof row !== 'object') return row;
    const obj = { ...(row as Record<string, unknown>) };
    const batchKey = normalizeUpper(String(obj.batch || ''));
    const currentDate = extractLiteralDate(String(obj.batchDeliveryDate || ''));

    if (obj.hasExplicitDeliveryDate === undefined) {
      obj.hasExplicitDeliveryDate = Boolean(batchKey && currentDate);
    }

    if (!batchKey) return obj;

    const matched = deliveredByBatch.get(batchKey);
    if (!matched) return obj;

    const matchedDate = extractLiteralDate(matched.deliveredAt || matched.receivedAt || matched.createdAt || '');

    if (matched.status === 'Delivered' && matchedDate && (syncDeliveryDatesFromMatched || !currentDate)) {
      obj.batchDeliveryDate = matchedDate;
    } else if (!currentDate && matchedDate && matched.status === 'Delivered') {
      obj.batchDeliveryDate = matchedDate;
    }

    if ((!obj.customerName || String(obj.customerName).trim() === '') && matched.customerName) {
      obj.customerName = matched.customerName;
    }

    return obj;
  });
}

function buildNewDeliveredRecord(params: {
  sl: number;
  grade: ReceiveGrade;
  development: string;
  batch: string;
  customerName: string;
  salesOrder?: string;
  color?: string;
  rollQty: number;
  kgQty: number;
  receiveDate: string;
  deliveryDate: string;
  receivedBy: string;
  deliveredBy: string;
  remarks?: string;
  linkedReceives?: DeliveryStockLink[];
}): DeliveryRecord {
  const nowIso = new Date().toISOString();
  const cleanRecDate = extractLiteralDate(params.receiveDate) || extractLiteralDate(params.deliveryDate) || nowIso.slice(0, 10);
  const cleanDelDate = extractLiteralDate(params.deliveryDate) || cleanRecDate;
  const grade = params.grade || 'A';

  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sl: params.sl,
    orderType: grade === 'Sample' ? 'Sample' : 'Bulk',
    grade,
    development: normalizeUpper(params.development) || (grade === 'Sample' ? 'SAMPLE' : 'UNSPECIFIED'),
    batch: normalizeUpper(params.batch),
    customerName: (params.customerName || '').trim() || (grade === 'Sample' ? 'R&D Sample' : 'Customer'),
    salesOrder: params.salesOrder ? String(params.salesOrder).trim().toUpperCase() : undefined,
    color: params.color ? String(params.color).trim().toUpperCase() : undefined,
    rollQty: Math.max(1, Math.round(params.rollQty || 1)),
    kgQty: round2(Math.max(0.01, params.kgQty || 0.01)),
    priority: 'Regular',
    remarks: params.remarks?.trim() || undefined,
    receivedAt: `${cleanRecDate} 09:00:00`,
    receivedBy: params.receivedBy || 'Admin',
    status: 'Delivered',
    deliveredAt: `${cleanDelDate} 17:00:00`,
    deliveredBy: params.deliveredBy || 'Admin',
    linkedReceives: params.linkedReceives && params.linkedReceives.length > 0 ? params.linkedReceives : undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
    version: 1,
    isCancelled: false,
  };
}

/**
 * Full bi-directional sync between Bulk/Opening/Purchased stock uploads and DeliveryRecords:
 * 1. Links newly uploaded/merged receives onto matching active Delivered or Pending deliveries.
 * 2. Promotes matching Pending deliveries -> Delivered when the uploaded row specifies a Delivery Date.
 * 3. Creates new Delivered DeliveryRecords when an uploaded receive row specifies both Batch and Delivery Date
 *    and no matching DeliveryRecord exists yet.
 * 4. Processes Purchased Stock delivery issues (`Delivery-to-Batching` / `Delivery-to-Lab`), creating/updating
 *    Delivered DeliveryRecords (F, SF, A, or LAB-...) and FIFO-deducting `Del. KG Qty` from matching
 *    ReceiveRecords where `knittingPo === Lot` (even when `ReceiveRecord.batch === ''`).
 */
export function syncBulkUploadWithDeliveries(params: {
  uploadedReceives: ReceiveRecord[];
  allReceives?: ReceiveRecord[];
  deliveries: DeliveryRecord[];
  linkedBy: string;
  rowMeta?: BulkUploadRowMeta[];
  deliveryIssues?: BulkDeliveryIssueInput[];
  autoLinkMatchedDeliveries?: boolean;
}): AutoLinkOutcome & { createdDeliveriesCount: number; updatedDeliveriesCount: number } {
  const {
    uploadedReceives,
    allReceives = uploadedReceives,
    deliveries,
    linkedBy,
    rowMeta = [],
    deliveryIssues = [],
    autoLinkMatchedDeliveries = true,
  } = params;

  const hasDeliveryWork =
    uploadedReceives.some(r => Boolean(normalizeUpper(r?.batch))) || deliveryIssues.length > 0;

  if (!hasDeliveryWork) {
    return {
      updatedRecords: deliveries,
      changed: false,
      linkedLotsCount: 0,
      linkedKgTotal: 0,
      matchedBatches: [],
      createdDeliveriesCount: 0,
      updatedDeliveriesCount: 0,
    };
  }

  // Track already-allocated KG per receiveId across all active deliveries
  const usedKgByReceiveId = new Map<string, number>();
  for (const d of deliveries) {
    if (!d || d.isCancelled || !Array.isArray(d.linkedReceives)) continue;
    for (const l of d.linkedReceives) {
      if (!l || !l.receiveId) continue;
      usedKgByReceiveId.set(
        l.receiveId,
        round2((usedKgByReceiveId.get(l.receiveId) || 0) + (Number(l.usedKg) || 0))
      );
    }
  }

  // Work on shallow clones of DeliveryRecords
  const nextDeliveries: DeliveryRecord[] = deliveries.map(d => ({
    ...d,
    linkedReceives: Array.isArray(d.linkedReceives) ? [...d.linkedReceives] : undefined,
  }));

  let maxSl = nextDeliveries.reduce((m, d) => Math.max(m, Number(d?.sl) || 0), 0);

  // Build metadata lookup from raw rows (salesOrder, color, explicit delivery date flag)
  const metaByBatch = new Map<string, BulkUploadRowMeta>();
  for (const m of rowMeta) {
    if (!m) continue;
    const bk = normalizeUpper(m.batch);
    if (!bk) continue;
    const prev = metaByBatch.get(bk);
    metaByBatch.set(bk, {
      batch: bk,
      batchDeliveryDate: m.batchDeliveryDate || prev?.batchDeliveryDate,
      salesOrder: m.salesOrder || prev?.salesOrder,
      color: m.color || prev?.color,
      hasExplicitDeliveryDate: Boolean(m.hasExplicitDeliveryDate || prev?.hasExplicitDeliveryDate),
    });
  }

  // Index ALL active (non-cancelled) deliveries by normalized batch, prioritizing Delivered
  const indicesByBatch = new Map<string, number[]>();
  const registerDeliveryIndex = (bk: string, idx: number) => {
    if (!bk) return;
    const list = indicesByBatch.get(bk);
    if (list) list.push(idx);
    else indicesByBatch.set(bk, [idx]);
  };
  nextDeliveries.forEach((d, idx) => {
    if (!d || d.isCancelled) return;
    registerDeliveryIndex(normalizeUpper(d.batch), idx);
  });

  let linkedLotsCount = 0;
  let linkedKgTotal = 0;
  let createdDeliveriesCount = 0;
  const updatedDeliveryIdSet = new Set<string>();
  const existingDeliveryIds = new Set(deliveries.map(d => d.id));
  let changed = false;
  const matchedBatchSet = new Set<string>();
  const nowIso = new Date().toISOString();

  // Group uploaded receives that have BOTH batch + explicit delivery date and NO existing DeliveryRecord
  const unmatchedDeliveredReceivesByBatch = new Map<string, ReceiveRecord[]>();

  // Phase A: Process newly uploaded/merged ReceiveRecords
  for (const rcv of uploadedReceives) {
    if (!rcv || rcv.isCancelled) continue;
    const bk = normalizeUpper(rcv.batch);
    if (!bk) continue;

    const matchingIndices = indicesByBatch.get(bk);
    const meta = metaByBatch.get(bk);
    const hasExplicitDate = meta ? Boolean(meta.hasExplicitDeliveryDate) : Boolean(rcv.batchDeliveryDate);

    if (!matchingIndices || matchingIndices.length === 0) {
      if (rcv.batchDeliveryDate && hasExplicitDate) {
        const list = unmatchedDeliveredReceivesByBatch.get(bk);
        if (list) list.push(rcv);
        else unmatchedDeliveredReceivesByBatch.set(bk, [rcv]);
      }
      continue;
    }

    // Sort matching indices so Delivered records are linked before Pending
    const sortedIndices = [...matchingIndices].sort((ia, ib) => {
      const aDel = nextDeliveries[ia].status === 'Delivered' ? 0 : 1;
      const bDel = nextDeliveries[ib].status === 'Delivered' ? 0 : 1;
      return aDel - bDel;
    });

    let receiveAvailKg = round2(Math.max(0, (Number(rcv.kgQty) || 0) - (usedKgByReceiveId.get(rcv.id) || 0)));

    for (const dIdx of sortedIndices) {
      const d = nextDeliveries[dIdx];
      let touchedThisRecord = false;

      // If existing delivery is Pending & sheet provided an explicit Delivery Date -> promote to Delivered
      if (d.status === 'Pending' && rcv.batchDeliveryDate && hasExplicitDate) {
        d.status = 'Delivered';
        d.deliveredAt = `${extractLiteralDate(rcv.batchDeliveryDate)} 17:00:00`;
        d.deliveredBy = d.deliveredBy || linkedBy || 'Admin';
        d.updatedAt = nowIso;
        d.version = (d.version || 1) + 1;
        touchedThisRecord = true;
        changed = true;
      }

      // Enrich missing salesOrder / color / customerName if supplied
      if (meta?.salesOrder && !d.salesOrder) {
        d.salesOrder = meta.salesOrder;
        touchedThisRecord = true;
        changed = true;
      }
      if (meta?.color && !d.color) {
        d.color = meta.color;
        touchedThisRecord = true;
        changed = true;
      }

      if (autoLinkMatchedDeliveries && receiveAvailKg > 0.005) {
        const existingLinks = d.linkedReceives || [];
        if (!existingLinks.some(l => l.receiveId === rcv.id)) {
          const alreadyLinkedToDelivery = round2(
            existingLinks.reduce((s, l) => s + (Number(l.usedKg) || 0), 0)
          );
          const deliveryRemainingNeed = round2(Math.max(0, (Number(d.kgQty) || 0) - alreadyLinkedToDelivery));
          const allocateKg = round2(Math.min(receiveAvailKg, deliveryRemainingNeed));

          if (allocateKg > 0.005) {
            const estRolls =
              rcv.kgQty > 0
                ? Math.max(1, Math.min(rcv.rollQty || 1, Math.round(((rcv.rollQty || 1) * allocateKg) / rcv.kgQty)))
                : rcv.rollQty || 1;

            const linkDate =
              extractLiteralDate(d.deliveredAt || '') ||
              extractLiteralDate(d.receivedAt || '') ||
              rcv.batchDeliveryDate ||
              rcv.receiveDate;

            const newLink: DeliveryStockLink = {
              receiveId: rcv.id,
              batch: rcv.batch,
              knittingPo: rcv.knittingPo,
              yarnLot: rcv.yarnLot,
              usedKg: allocateKg,
              usedRolls: estRolls,
              linkedAt: linkDate || nowIso,
              linkedBy,
            };

            d.linkedReceives = [...existingLinks, newLink];
            d.updatedAt = nowIso;
            d.version = (d.version || 1) + 1;

            receiveAvailKg = round2(receiveAvailKg - allocateKg);
            usedKgByReceiveId.set(rcv.id, round2((usedKgByReceiveId.get(rcv.id) || 0) + allocateKg));

            touchedThisRecord = true;
            changed = true;
            linkedLotsCount += 1;
            linkedKgTotal = round2(linkedKgTotal + allocateKg);
            matchedBatchSet.add(bk);
          }
        }
      }

      if (touchedThisRecord && existingDeliveryIds.has(d.id)) {
        updatedDeliveryIdSet.add(d.id);
        matchedBatchSet.add(bk);
      }

      if (receiveAvailKg <= 0.005) break;
    }
  }

  // Create new Delivered DeliveryRecords for uploaded rows with Batch + Delivery Date not yet in deliveries
  for (const [bk, groupReceives] of unmatchedDeliveredReceivesByBatch.entries()) {
    if (groupReceives.length === 0) continue;
    // Double check not already added in loop
    if (indicesByBatch.has(bk)) continue;

    const first = groupReceives[0];
    const meta = metaByBatch.get(bk);
    const totalRolls = groupReceives.reduce((s, r) => s + (Number(r.rollQty) || 0), 0);
    const totalKg = round2(groupReceives.reduce((s, r) => s + (Number(r.kgQty) || 0), 0));
    const deliveryDate = first.batchDeliveryDate || first.receiveDate;

    const links: DeliveryStockLink[] = [];
    if (autoLinkMatchedDeliveries) {
      for (const rcv of groupReceives) {
        const avail = round2(Math.max(0, (Number(rcv.kgQty) || 0) - (usedKgByReceiveId.get(rcv.id) || 0)));
        if (avail <= 0.005) continue;
        links.push({
          receiveId: rcv.id,
          batch: rcv.batch,
          knittingPo: rcv.knittingPo,
          yarnLot: rcv.yarnLot,
          usedKg: avail,
          usedRolls: rcv.rollQty || 1,
          linkedAt: deliveryDate,
          linkedBy,
        });
        usedKgByReceiveId.set(rcv.id, round2((usedKgByReceiveId.get(rcv.id) || 0) + avail));
        linkedLotsCount += 1;
        linkedKgTotal = round2(linkedKgTotal + avail);
      }
    }

    maxSl += 1;
    const newDelivery = buildNewDeliveredRecord({
      sl: maxSl,
      grade: first.grade,
      development: first.development,
      batch: bk,
      customerName: first.customerName,
      salesOrder: meta?.salesOrder,
      color: meta?.color,
      rollQty: totalRolls,
      kgQty: totalKg,
      receiveDate: first.receiveDate,
      deliveryDate,
      receivedBy: first.receivedBy || linkedBy,
      deliveredBy: linkedBy,
      remarks: first.remarks,
      linkedReceives: links,
    });

    nextDeliveries.unshift(newDelivery);
    // Re-index indices map carefully isn't needed if we maintain indices relative to nextDeliveries; update indicesByBatch for remaining Phase B:
    indicesByBatch.clear();
    nextDeliveries.forEach((d, idx) => {
      if (!d || d.isCancelled) return;
      registerDeliveryIndex(normalizeUpper(d.batch), idx);
    });

    createdDeliveriesCount += 1;
    changed = true;
    matchedBatchSet.add(bk);
  }

  // Phase B: Purchased Stock Delivery Issues (`Delivery-to-Batching` & `Delivery-to-Lab`)
  // Creates/updates Delivered DeliveryRecords and FIFO-links against ReceiveRecords matching `knittingPo === Lot`
  if (deliveryIssues.length > 0) {
    // Build fast index of active ReceiveRecords by knittingPo (Lot)
    const receivesByPo = new Map<string, ReceiveRecord[]>();
    for (const r of allReceives) {
      if (!r || r.isCancelled) continue;
      const poKey = normalizeUpper(r.knittingPo);
      if (!poKey) continue;
      const list = receivesByPo.get(poKey);
      if (list) list.push(r);
      else receivesByPo.set(poKey, [r]);
    }

    for (const issue of deliveryIssues) {
      if (!issue || !issue.batch || !(Number(issue.kgQty) > 0)) continue;
      const bk = normalizeUpper(issue.batch);
      const poKey = normalizeUpper(issue.knittingPo);
      const devKey = normalizeUpper(issue.development);
      const delDate = extractLiteralDate(issue.deliveryDate);
      const grade: ReceiveGrade = issue.grade || (issue.isLabDelivery || bk.startsWith('SF') ? 'Sample' : 'A');

      let dIdxList = indicesByBatch.get(bk);
      let targetIdx: number;

      if (dIdxList && dIdxList.length > 0) {
        // Prefer Delivered record if present
        targetIdx =
          dIdxList.find(i => nextDeliveries[i].status === 'Delivered') ?? dIdxList[0];
        const d = nextDeliveries[targetIdx];
        let modifiedExisting = false;

        if (d.status !== 'Delivered' && delDate) {
          d.status = 'Delivered';
          d.deliveredAt = `${delDate} 17:00:00`;
          d.deliveredBy = d.deliveredBy || linkedBy || 'Admin';
          modifiedExisting = true;
        }
        if (issue.salesOrder && !d.salesOrder) {
          d.salesOrder = issue.salesOrder;
          modifiedExisting = true;
        }
        if (issue.color && !d.color) {
          d.color = issue.color;
          modifiedExisting = true;
        }
        if (modifiedExisting) {
          d.updatedAt = nowIso;
          d.version = (d.version || 1) + 1;
          changed = true;
          if (existingDeliveryIds.has(d.id)) updatedDeliveryIdSet.add(d.id);
        }
      } else {
        maxSl += 1;
        const created = buildNewDeliveredRecord({
          sl: maxSl,
          grade,
          development: devKey || (grade === 'Sample' ? 'SAMPLE' : 'UNSPECIFIED'),
          batch: bk,
          customerName: issue.customerName || (grade === 'Sample' ? 'R&D Sample' : 'Customer'),
          salesOrder: issue.salesOrder,
          color: issue.color,
          rollQty: Math.max(1, Math.round(issue.rollQty || 1)),
          kgQty: round2(issue.kgQty),
          receiveDate: delDate,
          deliveryDate: delDate,
          receivedBy: linkedBy,
          deliveredBy: linkedBy,
          remarks: issue.remarks,
        });
        nextDeliveries.unshift(created);
        indicesByBatch.clear();
        nextDeliveries.forEach((rec, idx) => {
          if (!rec || rec.isCancelled) return;
          registerDeliveryIndex(normalizeUpper(rec.batch), idx);
        });
        targetIdx = 0;
        createdDeliveriesCount += 1;
        changed = true;
        matchedBatchSet.add(bk);
      }

      const d = nextDeliveries[targetIdx];
      const existingLinks = d.linkedReceives || [];
      const alreadyLinkedKg = round2(existingLinks.reduce((s, l) => s + (Number(l.usedKg) || 0), 0));
      let remainingNeed = round2(Math.max(0, round2(issue.kgQty) - alreadyLinkedKg));

      if (remainingNeed > 0.005 && poKey) {
        const candidates = [...(receivesByPo.get(poKey) || [])].sort((a, b) => {
          const aDev = normalizeUpper(a.development) === devKey ? 0 : 1;
          const bDev = normalizeUpper(b.development) === devKey ? 0 : 1;
          if (aDev !== bDev) return aDev - bDev;
          const da = extractLiteralDate(a.receiveDate);
          const db = extractLiteralDate(b.receiveDate);
          if (da !== db) return da.localeCompare(db);
          return (a.sl || 0) - (b.sl || 0);
        });

        for (const rcv of candidates) {
          if (remainingNeed <= 0.005) break;
          if (existingLinks.some(l => l.receiveId === rcv.id)) continue;

          const availKg = round2(Math.max(0, (Number(rcv.kgQty) || 0) - (usedKgByReceiveId.get(rcv.id) || 0)));
          if (availKg <= 0.005) continue;

          const allocKg = round2(Math.min(availKg, remainingNeed));
          if (allocKg <= 0.005) continue;

          const estRolls =
            issue.kgQty > 0
              ? Math.max(1, Math.min(rcv.rollQty || 1, Math.round(((issue.rollQty || 1) * allocKg) / issue.kgQty)))
              : 1;

          const newLink: DeliveryStockLink = {
            receiveId: rcv.id,
            batch: rcv.batch || '',
            knittingPo: rcv.knittingPo,
            yarnLot: rcv.yarnLot || '',
            usedKg: allocKg,
            usedRolls: estRolls,
            linkedAt: delDate || nowIso,
            linkedBy,
          };

          d.linkedReceives = [...(d.linkedReceives || []), newLink];
          existingLinks.push(newLink);
          d.updatedAt = nowIso;
          d.version = (d.version || 1) + 1;

          remainingNeed = round2(remainingNeed - allocKg);
          usedKgByReceiveId.set(rcv.id, round2((usedKgByReceiveId.get(rcv.id) || 0) + allocKg));

          changed = true;
          linkedLotsCount += 1;
          linkedKgTotal = round2(linkedKgTotal + allocKg);
          matchedBatchSet.add(bk);
          if (existingDeliveryIds.has(d.id)) updatedDeliveryIdSet.add(d.id);
        }
      }
    }
  }

  return {
    updatedRecords: nextDeliveries,
    changed,
    linkedLotsCount,
    linkedKgTotal,
    matchedBatches: Array.from(matchedBatchSet),
    createdDeliveriesCount,
    updatedDeliveriesCount: updatedDeliveryIdSet.size,
  };
}

/**
 * Backwards-compatible wrapper that links newly uploaded ReceiveRecord lots onto matching DeliveryRecords.
 */
export function autoLinkUploadedReceivesToDeliveries(
  uploadedReceives: ReceiveRecord[],
  deliveries: DeliveryRecord[],
  linkedBy: string
): AutoLinkOutcome {
  return syncBulkUploadWithDeliveries({
    uploadedReceives,
    deliveries,
    linkedBy,
    autoLinkMatchedDeliveries: true,
  });
}

