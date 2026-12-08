import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AgingBucketKey,
  DeliveryRecord,
  ReceiveGrade,
  ReceiveRecord,
  StockMovementPoint,
} from '../types';
import {
  allocateDeliveriesToReceives,
  computeGradeMix,
  computeOverdueVsPlan,
  computeReceiveAging,
  computeStockMovement,
  computeStockPosition,
  getAgingBucketKey,
} from '../services/stockService';
import {
  addCalendarDays,
  calendarDayDiff,
  extractLiteralDate,
  formatMonthShort,
  formatSharePct,
  formatWeightDisplay,
  round2,
} from '../services/formatters';
import {
  normalizeReceiveCustomer,
  normalizeReceiveDevelopment,
  RECEIVE_GRADES,
} from '../services/receiveValidation';
import {
  exportOverdueVsPlanReport,
  exportReceiveAgingReport,
  exportStockBucketReport,
  exportStockMovementReport,
  exportStockPositionReport,
} from '../services/exportService';
import { formatDateToYYYYMMDD } from '../services/storage';
import { SvgPieChart, PieChartSliceItem } from './SvgPieChart';
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  Calendar,
  ChevronDown,
  Clock,
  Download,
  Layers,
  Package,
  PieChart as PieChartIcon,
  RotateCcw,
  Scale,
  TrendingUp,
  Users,
  Warehouse,
  X,
} from 'lucide-react';

type StockSubTab = 'overview' | 'aging' | 'movement' | 'grade_mix' | 'overdue';
type AgingDimension = 'grade' | 'development' | 'customer' | 'knittingPo' | 'yarnLot';
type MovementResolution = 'daily' | 'monthly';
type OverdueFilter = 'all' | 'Overdue' | 'Due Today' | 'Due Soon';

interface StockAnalysisProps {
  receives: ReceiveRecord[];
  deliveries: DeliveryRecord[];
  companyName?: string;
  onNavigateToReceiving: () => void;
  onViewDeliveryBatch: (batchCode: string) => void;
}

const GRADE_PILL: Record<ReceiveGrade, string> = {
  A: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  B: 'bg-blue-100 text-blue-800 border-blue-300',
  C: 'bg-amber-100 text-amber-800 border-amber-300',
  D: 'bg-rose-100 text-rose-800 border-rose-300',
  Sample: 'bg-purple-100 text-purple-800 border-purple-300',
};

const GRADE_HEX: Record<ReceiveGrade, string> = {
  A: '#047857',
  B: '#2563eb',
  C: '#d97706',
  D: '#dc2626',
  Sample: '#7c3aed',
};

const DEV_PIE_COLORS = [
  '#04342c',
  '#0d9488',
  '#2563eb',
  '#d97706',
  '#7c3aed',
  '#dc2626',
  '#0891b2',
  '#4f46e5',
  '#64748b',
];

const CUST_PIE_COLORS = [
  '#047857',
  '#1d4ed8',
  '#7c3aed',
  '#c026d3',
  '#ea580c',
  '#0284c7',
  '#65a30d',
  '#b45309',
  '#64748b',
];

const AGING_BUCKET_LABELS: Record<AgingBucketKey, string> = {
  '0-3d': '0 – 3 Days (Fresh)',
  '4-7d': '4 – 7 Days (Normal)',
  '8-15d': '8 – 15 Days (Watch)',
  '16-30d': '16 – 30 Days (Slow)',
  '31-60d': '31 – 60 Days (Aged)',
  '60+d': '60+ Days (Critical)',
};

function ageBadgeClass(ageDays: number): string {
  if (ageDays <= 7) return 'bg-emerald-50 text-emerald-800 border-emerald-200';
  if (ageDays <= 30) return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-rose-50 text-rose-800 border-rose-200';
}

function receiveStatusClass(status: string): string {
  if (status === 'Partial') return 'bg-blue-50 text-blue-700 border-blue-200';
  if (status === 'Delivered') return 'bg-emerald-100 text-emerald-800 border-emerald-200';
  return 'bg-amber-50 text-amber-800 border-amber-200';
}

export const StockAnalysis: React.FC<StockAnalysisProps> = ({
  receives,
  deliveries,
  companyName = 'TPL',
  onNavigateToReceiving,
  onViewDeliveryBatch,
}) => {
  const todayStr = useMemo(() => formatDateToYYYYMMDD(new Date()), []);
  const defaultPeriodStart = useMemo(() => addCalendarDays(todayStr, -29) || todayStr, [todayStr]);

  // Global Stock Filters
  const [asOfDate, setAsOfDate] = useState<string>(todayStr);
  const [periodStart, setPeriodStart] = useState<string>(defaultPeriodStart);
  const [periodEnd, setPeriodEnd] = useState<string>(todayStr);
  const [activeSubTab, setActiveSubTab] = useState<StockSubTab>('overview');
  const [showExportMenu, setShowExportMenu] = useState(false);

  // Overview Pie Controls & Drilldown
  const [devLimit, setDevLimit] = useState<number>(6);
  const [custLimit, setCustLimit] = useState<number>(6);
  const [selectedDevSlice, setSelectedDevSlice] = useState<string>('');
  const [selectedCustSlice, setSelectedCustSlice] = useState<string>('');

  // Aging Sub-tab Controls
  const [selectedAgingBucket, setSelectedAgingBucket] = useState<AgingBucketKey | ''>('');
  const [agingDimension, setAgingDimension] = useState<AgingDimension>('customer');
  const [selectedAgingGroupKey, setSelectedAgingGroupKey] = useState<string>('');
  const [showAllLotsInAging, setShowAllLotsInAging] = useState<boolean>(false);
  const hasUserSetAsOfRef = useRef<boolean>(false);

  // Movement Sub-tab Controls
  const [movementResolution, setMovementResolution] = useState<MovementResolution>('daily');
  const [hoveredMovementIdx, setHoveredMovementIdx] = useState<number | null>(null);

  // Overdue Sub-tab Controls
  const [overdueStatusFilter, setOverdueStatusFilter] = useState<OverdueFilter>('all');
  const [overdueCustomerFilter, setOverdueCustomerFilter] = useState<string>('');
  const [selectedGradeSlice, setSelectedGradeSlice] = useState<string>('');

  const safeAsOfDate = extractLiteralDate(asOfDate) || todayStr;
  const safePeriodStart = extractLiteralDate(periodStart) || defaultPeriodStart;
  const safePeriodEnd = extractLiteralDate(periodEnd) || todayStr;
  const [effectiveStart, effectiveEnd] =
    safePeriodStart <= safePeriodEnd
      ? [safePeriodStart, safePeriodEnd]
      : [safePeriodEnd, safePeriodStart];

  // Detect receive dates later than As-Of Date so uploaded 2026+ or future-dated sheets are never hidden silently
  const receiveDateBounds = useMemo(() => {
    let latestReceiveDate = '';
    let futureReceivesCount = 0;
    for (const r of receives) {
      if (!r || r.isCancelled) continue;
      const rd = extractLiteralDate(r.receiveDate);
      if (!rd) continue;
      if (!latestReceiveDate || rd > latestReceiveDate) latestReceiveDate = rd;
      if (rd > safeAsOfDate) futureReceivesCount++;
    }
    return { latestReceiveDate, futureReceivesCount };
  }, [receives, safeAsOfDate]);

  // Core Computed Stock Engines
  const stockPosition = useMemo(
    () => computeStockPosition(receives, deliveries, safeAsOfDate),
    [receives, deliveries, safeAsOfDate]
  );

  const agingSummary = useMemo(
    () => computeReceiveAging(receives, deliveries, safeAsOfDate),
    [receives, deliveries, safeAsOfDate]
  );

  // Auto-advance As-Of Date once if all active receive lots fall after browser todayStr
  useEffect(() => {
    if (
      !hasUserSetAsOfRef.current &&
      receiveDateBounds.latestReceiveDate &&
      receiveDateBounds.futureReceivesCount > 0 &&
      agingSummary.rows.length === 0 &&
      stockPosition.openingKg === 0 &&
      stockPosition.receivedKg === 0
    ) {
      const target = receiveDateBounds.latestReceiveDate;
      setAsOfDate(target);
      setPeriodEnd(target);
      setPeriodStart(addCalendarDays(target, -29) || target);
    }
  }, [
    receiveDateBounds.latestReceiveDate,
    receiveDateBounds.futureReceivesCount,
    agingSummary.rows.length,
    stockPosition.openingKg,
    stockPosition.receivedKg,
  ]);

  const overdueSummary = useMemo(
    () => computeOverdueVsPlan(receives, safeAsOfDate, deliveries),
    [receives, safeAsOfDate, deliveries]
  );

  const stockMovement = useMemo(
    () => computeStockMovement(receives, deliveries, effectiveStart, effectiveEnd),
    [receives, deliveries, effectiveStart, effectiveEnd]
  );

  const gradeMix = useMemo(
    () => computeGradeMix(receives, effectiveStart, effectiveEnd),
    [receives, effectiveStart, effectiveEnd]
  );

  // Period non-opening Received KG up to As-Of Date (for contextual KPI subtitle)
  const periodReceivedKg = useMemo(() => {
    let total = 0;
    for (const r of receives) {
      if (!r || r.isCancelled || r.isOpeningStock) continue;
      const rd = extractLiteralDate(r.receiveDate);
      if (!rd) continue;
      if (rd >= effectiveStart && rd <= effectiveEnd) {
        total = round2(total + (Number(r.kgQty) || 0));
      }
    }
    return total;
  }, [receives, effectiveStart, effectiveEnd]);

  // Active In-Stock allocated rows as of asOfDate (used for Overview slice drilldown)
  const inStockRows = useMemo(() => {
    const eligible = receives.filter(r => {
      if (!r || r.isCancelled) return false;
      const rd = extractLiteralDate(r.receiveDate);
      return Boolean(rd && rd <= safeAsOfDate);
    });
    return allocateDeliveriesToReceives(eligible, deliveries, safeAsOfDate)
      .filter(r => r.balanceKg > 0.005)
      .sort((a, b) => b.balanceKg - a.balanceKg || a.receiveDate.localeCompare(b.receiveDate));
  }, [receives, deliveries, safeAsOfDate]);

  // Pie Chart Slices: Closing Stock by Development (Sample Consolidated)
  const devStockPie = useMemo(() => {
    const active = stockPosition.byDevelopment.filter(b => b.closingKg > 0.005);
    const totalKg = round2(active.reduce((s, b) => s + b.closingKg, 0));
    const top = active.slice(0, devLimit);
    const rest = active.slice(devLimit);
    const topSet = new Set(top.map(t => t.key));

    const items: PieChartSliceItem[] = top.map((b, idx) => ({
      id: b.key,
      label: b.key,
      value: Math.round(b.closingKg),
      pctOfTotal: formatSharePct(b.closingKg, totalKg),
      sublabel: `${b.batches} ${b.batches === 1 ? 'batch' : 'batches'} · ${b.rolls} rolls`,
      color: DEV_PIE_COLORS[idx % DEV_PIE_COLORS.length],
    }));

    if (rest.length > 0) {
      const restKg = round2(rest.reduce((s, b) => s + b.closingKg, 0));
      const restBatches = rest.reduce((s, b) => s + b.batches, 0);
      items.push({
        id: '__OTHER_DEV__',
        label: 'Other Developments',
        value: Math.round(restKg),
        pctOfTotal: formatSharePct(restKg, totalKg),
        sublabel: `${rest.length} devs · ${restBatches} batches`,
        color: '#64748b',
      });
    }

    return { items, totalKg: Math.round(totalKg), totalCount: active.length, topSet };
  }, [stockPosition.byDevelopment, devLimit]);

  // Pie Chart Slices: Closing Stock by Customer
  const custStockPie = useMemo(() => {
    const active = stockPosition.byCustomer.filter(b => b.closingKg > 0.005);
    const totalKg = round2(active.reduce((s, b) => s + b.closingKg, 0));
    const top = active.slice(0, custLimit);
    const rest = active.slice(custLimit);
    const topSet = new Set(top.map(t => t.key));

    const items: PieChartSliceItem[] = top.map((b, idx) => ({
      id: b.key,
      label: b.key,
      value: Math.round(b.closingKg),
      pctOfTotal: formatSharePct(b.closingKg, totalKg),
      sublabel: `${b.batches} ${b.batches === 1 ? 'batch' : 'batches'} · ${b.rolls} rolls`,
      color: CUST_PIE_COLORS[idx % CUST_PIE_COLORS.length],
    }));

    if (rest.length > 0) {
      const restKg = round2(rest.reduce((s, b) => s + b.closingKg, 0));
      const restBatches = rest.reduce((s, b) => s + b.batches, 0);
      items.push({
        id: '__OTHER_CUST__',
        label: 'Other Customers',
        value: Math.round(restKg),
        pctOfTotal: formatSharePct(restKg, totalKg),
        sublabel: `${rest.length} customers · ${restBatches} batches`,
        color: '#64748b',
      });
    }

    return { items, totalKg: Math.round(totalKg), totalCount: active.length, topSet };
  }, [stockPosition.byCustomer, custLimit]);

  // Filtered Drilldown Rows for Overview Pie Selection
  const overviewDrilldownRows = useMemo(() => {
    if (!selectedDevSlice && !selectedCustSlice) return [];
    return inStockRows.filter(r => {
      if (selectedDevSlice) {
        const devKey = normalizeReceiveDevelopment(r.development, r.grade);
        if (selectedDevSlice === '__OTHER_DEV__') {
          if (devStockPie.topSet.has(devKey)) return false;
        } else if (devKey !== selectedDevSlice) {
          return false;
        }
      }
      if (selectedCustSlice) {
        const custKey = normalizeReceiveCustomer(r.customerName, r.grade) || 'Unspecified';
        if (selectedCustSlice === '__OTHER_CUST__') {
          if (custStockPie.topSet.has(custKey)) return false;
        } else if (custKey !== selectedCustSlice) {
          return false;
        }
      }
      return true;
    });
  }, [inStockRows, selectedDevSlice, selectedCustSlice, devStockPie.topSet, custStockPie.topSet]);

  // Aging Group Rows based on selected dimension
  const agingGroupRows = useMemo(() => {
    switch (agingDimension) {
      case 'grade':
        return agingSummary.byGrade;
      case 'development':
        return agingSummary.byDevelopment;
      case 'customer':
        return agingSummary.byCustomer;
      case 'knittingPo':
        return agingSummary.byKnittingPo;
      case 'yarnLot':
        return agingSummary.byYarnLot;
    }
  }, [agingSummary, agingDimension]);

  // All eligible lots (including Settled / 0 balance lots) so users can inspect fully delivered aging lots
  const allAgingLotsWithSettled = useMemo(() => {
    const eligible = receives.filter(r => {
      if (!r || r.isCancelled) return false;
      const rd = extractLiteralDate(r.receiveDate);
      return Boolean(rd && rd <= safeAsOfDate);
    });
    const allocated = allocateDeliveriesToReceives(eligible, deliveries, safeAsOfDate);
    return allocated
      .map(r => {
        const diff = calendarDayDiff(safeAsOfDate, r.receiveDate);
        const ageDays = Math.max(0, diff ?? 0);
        return {
          ...r,
          ageDays,
          bucket: getAgingBucketKey(ageDays),
        };
      })
      .sort((a, b) => b.ageDays - a.ageDays || b.balanceKg - a.balanceKg);
  }, [receives, deliveries, safeAsOfDate]);

  const settledLotsCount = useMemo(
    () => allAgingLotsWithSettled.filter(r => r.balanceKg <= 0.005).length,
    [allAgingLotsWithSettled]
  );

  const filteredAgingRows = useMemo(() => {
    const sourceRows = showAllLotsInAging ? allAgingLotsWithSettled : agingSummary.rows;
    return sourceRows.filter(r => {
      if (selectedAgingBucket && r.bucket !== selectedAgingBucket) return false;
      if (selectedAgingGroupKey) {
        let key = '';
        if (agingDimension === 'grade') key = r.grade;
        else if (agingDimension === 'development') key = normalizeReceiveDevelopment(r.development, r.grade);
        else if (agingDimension === 'customer') key = normalizeReceiveCustomer(r.customerName, r.grade) || 'Unspecified';
        else if (agingDimension === 'knittingPo') key = (r.knittingPo || '').trim().toUpperCase() || 'Unspecified';
        else if (agingDimension === 'yarnLot') key = (r.yarnLot || '').trim().toUpperCase() || 'Unspecified';
        if (key !== selectedAgingGroupKey) return false;
      }
      return true;
    });
  }, [
    showAllLotsInAging,
    allAgingLotsWithSettled,
    agingSummary.rows,
    selectedAgingBucket,
    selectedAgingGroupKey,
    agingDimension,
  ]);

  // Movement Active Series & SVG Flow Coordinates
  const activeMovementSeries: StockMovementPoint[] = useMemo(() => {
    const raw = movementResolution === 'daily' ? stockMovement.daily : stockMovement.monthly;
    // Keep daily chart legible: if > 24 days, show the latest 21 days in chart while keeping full table below
    if (movementResolution === 'daily' && raw.length > 21) {
      return raw.slice(-21);
    }
    return raw;
  }, [stockMovement, movementResolution]);

  const movementTableRows: StockMovementPoint[] = useMemo(() => {
    const list = movementResolution === 'daily' ? stockMovement.daily : stockMovement.monthly;
    return [...list].reverse();
  }, [stockMovement, movementResolution]);

  const movementMaxVolume = useMemo(() => {
    let maxVal = 1;
    for (const p of activeMovementSeries) {
      maxVal = Math.max(maxVal, p.receivedKg, p.deliveredKg, p.closingKg);
    }
    return maxVal;
  }, [activeMovementSeries]);

  const movementFlowPoints = useMemo(() => {
    if (activeMovementSeries.length === 0) return [];
    return activeMovementSeries.map((p, idx) => {
      const x = ((idx + 0.5) / activeMovementSeries.length) * 100;
      const pctHeight =
        p.closingKg > 0 ? Math.max(10, Math.min(90, (p.closingKg / movementMaxVolume) * 90)) : 2;
      const y = 100 - pctHeight;
      return { x, y, point: p };
    });
  }, [activeMovementSeries, movementMaxVolume]);

  const movementFlowPath = useMemo(() => {
    if (movementFlowPoints.length === 0) return '';
    return movementFlowPoints
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
  }, [movementFlowPoints]);

  // Grade Mix Pie Items
  const gradeMixPieItems: PieChartSliceItem[] = useMemo(() => {
    return gradeMix.byGrade
      .filter(g => g.kg > 0)
      .map(g => ({
        id: g.grade,
        label: g.grade === 'Sample' ? 'Sample' : `Grade ${g.grade}`,
        value: Math.round(g.kg),
        pctOfTotal: g.sharePct,
        sublabel: `${g.batches} ${g.batches === 1 ? 'batch' : 'batches'} · ${g.rolls} rolls`,
        color: GRADE_HEX[g.grade],
      }));
  }, [gradeMix.byGrade]);

  // Overdue Combined Rows
  const overdueCombinedRows = useMemo(() => {
    let base = [
      ...overdueSummary.overdueRows,
      ...overdueSummary.dueTodayRows,
      ...overdueSummary.dueSoonRows,
    ];
    if (overdueStatusFilter !== 'all') {
      base = base.filter(r => r.planStatus === overdueStatusFilter);
    }
    if (overdueCustomerFilter) {
      base = base.filter(
        r => (normalizeReceiveCustomer(r.customerName, r.grade) || 'Unspecified') === overdueCustomerFilter
      );
    }
    return base;
  }, [overdueSummary, overdueStatusFilter, overdueCustomerFilter]);

  const applyPeriodPreset = (preset: '7d' | '14d' | '30d' | 'month') => {
    if (preset === '7d') {
      setPeriodStart(addCalendarDays(todayStr, -6) || todayStr);
      setPeriodEnd(todayStr);
    } else if (preset === '14d') {
      setPeriodStart(addCalendarDays(todayStr, -13) || todayStr);
      setPeriodEnd(todayStr);
    } else if (preset === '30d') {
      setPeriodStart(addCalendarDays(todayStr, -29) || todayStr);
      setPeriodEnd(todayStr);
    } else {
      const [y, m] = todayStr.split('-');
      setPeriodStart(`${y}-${m}-01`);
      setPeriodEnd(todayStr);
    }
  };

  if (receives.length === 0) {
    return (
      <div className="bg-white rounded-lg border border-slate-200 p-10 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-[#04342c]">
          <Warehouse className="w-6 h-6" />
        </div>
        <div className="max-w-md mx-auto space-y-1.5">
          <h2 className="text-base font-black text-[#04342c] uppercase tracking-wide">
            No Greige Stock Records Yet
          </h2>
          <p className="text-xs text-slate-600 leading-relaxed">
            Stock balance, receive aging buckets, grade yield mix, and overdue-vs-plan tracking are derived automatically from your Receiving Ledger and FIFO Delivery records.
          </p>
        </div>
        <button
          type="button"
          onClick={onNavigateToReceiving}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#04342c] hover:bg-[#032620] text-white text-xs font-bold transition-colors cursor-pointer"
        >
          <Package className="w-4 h-4 text-emerald-300" />
          <span>Open Receiving Ledger</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & Global Controls */}
      <div className="bg-white rounded-lg border border-slate-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="text-[11px] font-bold text-slate-500 flex items-center gap-2 mb-1">
            <span className="font-extrabold text-[#04342c] uppercase tracking-wider">{companyName}</span>
            <span aria-hidden="true">·</span>
            <span>Inventory &amp; Aging Analytics</span>
          </div>
          <h1 className="text-base sm:text-lg font-black text-[#04342c] uppercase tracking-wide flex items-center gap-2">
            <Warehouse className="w-5 h-5 text-emerald-700" />
            <span>Stock Analysis &amp; Receive Aging</span>
          </h1>
        </div>

        <div className="flex flex-wrap items-end gap-2.5">
          {/* As-Of Date Selector */}
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              As-Of Date
            </label>
            <div className="flex items-center gap-1">
              <div className="relative">
                <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  value={safeAsOfDate}
                  onChange={e => {
                    hasUserSetAsOfRef.current = true;
                    setAsOfDate(e.target.value || todayStr);
                  }}
                  className="pl-8 pr-2.5 py-1.5 text-xs font-mono font-bold border border-slate-300 rounded-md bg-white text-slate-800 focus:outline-hidden focus:ring-1 focus:ring-[#04342c]"
                />
              </div>
              {safeAsOfDate !== todayStr && (
                <button
                  type="button"
                  onClick={() => {
                    hasUserSetAsOfRef.current = true;
                    setAsOfDate(todayStr);
                  }}
                  className="px-2.5 py-1.5 rounded-md border border-slate-300 bg-slate-50 hover:bg-slate-100 text-[11px] font-bold text-slate-700 cursor-pointer whitespace-nowrap shrink-0"
                  title="Reset As-Of Date to Today"
                >
                  Today
                </button>
              )}
            </div>
          </div>

          {/* Movement / Yield Period Range */}
          <div>
            <label className="block text-[10px] font-bold uppercase text-slate-500 mb-1">
              Period (Movement &amp; Yield)
            </label>
            <div className="flex flex-wrap items-center gap-1">
              <input
                type="date"
                value={effectiveStart}
                onChange={e => setPeriodStart(e.target.value || defaultPeriodStart)}
                className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-800"
              />
              <span className="text-xs text-slate-400 font-bold">to</span>
              <input
                type="date"
                value={effectiveEnd}
                onChange={e => setPeriodEnd(e.target.value || todayStr)}
                className="px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md bg-white text-slate-800"
              />
              <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded-md border border-slate-200">
                {(
                  [
                    { id: '7d', label: '7D' },
                    { id: '14d', label: '14D' },
                    { id: '30d', label: '30D' },
                    { id: 'month', label: 'Month' },
                  ] as const
                ).map(p => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => applyPeriodPreset(p.id)}
                    className="px-2 py-1 rounded text-[10.5px] font-bold text-slate-700 hover:bg-white hover:text-[#04342c] cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Export Stock Reports Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowExportMenu(prev => !prev)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#04342c] hover:bg-[#032620] text-white text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Download className="w-4 h-4 text-emerald-300" />
              <span>Export Reports</span>
              <ChevronDown className="w-3.5 h-3.5 text-emerald-300" />
            </button>

            {showExportMenu && (
              <div
                className="absolute right-0 mt-1.5 w-72 bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-50 text-xs"
                onMouseLeave={() => setShowExportMenu(false)}
              >
                <div className="px-3 py-1.5 bg-slate-50 font-bold text-slate-500 uppercase tracking-wider text-[10px] border-b border-slate-100">
                  Stock &amp; Aging Excel Suite
                </div>
                <button
                  type="button"
                  onClick={() => {
                    exportStockPositionReport(stockPosition);
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-semibold text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Stock Position Summary</span>
                  <span className="text-[10px] text-slate-400">Multi-sheet</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportStockBucketReport(
                      'Stock by Grade',
                      'TPL_Stock_By_Grade',
                      'Grade',
                      stockPosition.byGrade,
                      stockPosition.closingKg,
                      safeAsOfDate
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-700 flex items-center justify-between cursor-pointer"
                >
                  <span>Stock by Grade</span>
                  <span className="text-[10px] text-slate-400">A / B / C / D / Sample</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportStockBucketReport(
                      'Stock by Development',
                      'TPL_Stock_By_Development',
                      'Development',
                      stockPosition.byDevelopment,
                      stockPosition.closingKg,
                      safeAsOfDate
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-700 flex items-center justify-between cursor-pointer"
                >
                  <span>Stock by Development</span>
                  <span className="text-[10px] text-slate-400">Sample Merged</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportStockBucketReport(
                      'Stock by Customer',
                      'TPL_Stock_By_Customer',
                      'Customer',
                      stockPosition.byCustomer,
                      stockPosition.closingKg,
                      safeAsOfDate
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-medium text-slate-700 flex items-center justify-between cursor-pointer"
                >
                  <span>Stock by Customer</span>
                  <span className="text-[10px] text-slate-400">Closing KG</span>
                </button>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  onClick={() => {
                    exportReceiveAgingReport(agingSummary);
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-semibold text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Receive Aging Report</span>
                  <span className="text-[10px] text-slate-400">6 Buckets + Detail</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportOverdueVsPlanReport(overdueSummary);
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-semibold text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Overdue vs Plan Report</span>
                  <span className="text-[10px] text-slate-400">Customer Risk</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    exportStockMovementReport(
                      stockMovement.daily,
                      stockMovement.monthly,
                      effectiveStart,
                      effectiveEnd
                    );
                    setShowExportMenu(false);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 font-semibold text-slate-800 flex items-center justify-between cursor-pointer"
                >
                  <span>Stock Movement Ledger</span>
                  <span className="text-[10px] text-slate-400">Daily + Monthly</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sub-Navigation Bar */}
      <div className="bg-white rounded-lg border border-slate-200 p-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Stock Analysis Views">
          {(
            [
              { id: 'overview', label: 'Overview', icon: Warehouse },
              { id: 'aging', label: 'Receive Aging', icon: Clock },
              { id: 'movement', label: 'Stock Movement', icon: BarChart3 },
              { id: 'grade_mix', label: 'Grade Mix & Yield', icon: Award },
              { id: 'overdue', label: 'Overdue vs Plan', icon: AlertTriangle },
            ] as const
          ).map(tab => {
            const Icon = tab.icon;
            const isActive = activeSubTab === tab.id;
            const overdueCount = tab.id === 'overdue' ? overdueSummary.overdueBatches : 0;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveSubTab(tab.id)}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-md text-xs font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  isActive
                    ? 'bg-[#04342c] text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
                {overdueCount > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-mono font-black tabular-nums ${
                      isActive ? 'bg-rose-500 text-white' : 'bg-rose-100 text-rose-800'
                    }`}
                  >
                    {overdueCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onNavigateToReceiving}
          className="px-3 py-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-bold text-[#04342c] flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
        >
          <span>Receiving Ledger</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Notice when Receives contain dates later than selected As-Of Date */}
      {receiveDateBounds.futureReceivesCount > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
            <span>
              {receiveDateBounds.futureReceivesCount} receive lot(s) have dates after{' '}
              <span className="font-mono font-bold">{safeAsOfDate}</span> (latest receive date:{' '}
              <span className="font-mono font-bold">{receiveDateBounds.latestReceiveDate}</span>).
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              hasUserSetAsOfRef.current = true;
              const target = receiveDateBounds.latestReceiveDate;
              setAsOfDate(target);
              setPeriodEnd(target);
              setPeriodStart(addCalendarDays(target, -29) || target);
            }}
            className="px-3 py-1 rounded bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
          >
            Jump As-Of Date to {receiveDateBounds.latestReceiveDate}
          </button>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 1: OVERVIEW                                                  */}
      {/* ==================================================================== */}
      {activeSubTab === 'overview' && (
        <div className="space-y-4">
          {/* 5 KPI Summary Strip */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-lg border border-slate-200 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-500 mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider">Opening Stock</span>
                <Layers className="w-4 h-4 text-slate-500" />
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tabular-nums">
                {formatWeightDisplay(stockPosition.openingKg, true)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Carry-forward up to {safeAsOfDate}</div>
            </div>

            <div className="bg-white rounded-lg border border-slate-200 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-500 mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider">Total Received</span>
                <Package className="w-4 h-4 text-emerald-700" />
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tabular-nums">
                {formatWeightDisplay(stockPosition.receivedKg, true)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                Period: {formatWeightDisplay(periodReceivedKg, true)}
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-200 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-slate-500 mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider">Delivered (FIFO)</span>
                <TrendingUp className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tabular-nums">
                {formatWeightDisplay(stockPosition.deliveredKg, true)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {stockPosition.deliveredCount} Full · {stockPosition.partialCount} Partial
              </div>
            </div>

            <div className="bg-emerald-50/70 rounded-lg border border-emerald-300 p-4 flex flex-col justify-between">
              <div className="flex items-center justify-between text-emerald-900 mb-1.5">
                <span className="text-[11px] font-bold uppercase tracking-wider">Closing Stock</span>
                <Scale className="w-4 h-4 text-[#04342c]" />
              </div>
              <div className="text-xl font-black text-[#04342c] font-mono tabular-nums">
                {formatWeightDisplay(stockPosition.closingKg, true)}
              </div>
              <div className="text-[11px] text-emerald-800 font-semibold mt-1 font-mono tabular-nums">
                {stockPosition.batches} Batches · {stockPosition.rolls} Rolls
              </div>
            </div>

            <button
              type="button"
              onClick={() => setActiveSubTab('overdue')}
              className={`rounded-lg border p-4 flex flex-col justify-between text-left transition-colors cursor-pointer ${
                overdueSummary.overdueKg > 0
                  ? 'bg-rose-50/60 border-rose-300 hover:border-rose-400'
                  : 'bg-white border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span
                  className={`text-[11px] font-bold uppercase tracking-wider ${
                    overdueSummary.overdueKg > 0 ? 'text-rose-900' : 'text-slate-500'
                  }`}
                >
                  Overdue vs Plan
                </span>
                <AlertTriangle
                  className={`w-4 h-4 ${
                    overdueSummary.overdueKg > 0 ? 'text-rose-600' : 'text-slate-400'
                  }`}
                />
              </div>
              <div
                className={`text-xl font-black font-mono tabular-nums ${
                  overdueSummary.overdueKg > 0 ? 'text-rose-700' : 'text-slate-800'
                }`}
              >
                {formatWeightDisplay(overdueSummary.overdueKg, true)}
              </div>
              <div className="text-[11px] text-slate-600 mt-1 font-mono tabular-nums">
                {overdueSummary.overdueBatches} Overdue · {overdueSummary.dueTodayBatches} Due Today
              </div>
            </button>
          </div>

          {/* Stock by Grade Summary Table */}
          <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Award className="w-4 h-4 text-[#04342c]" />
                <h2 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                  Stock Position by Grade (As of {safeAsOfDate})
                </h2>
              </div>
              <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                Formula: Opening + Received − Delivered = Closing
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-bold text-[10.5px] uppercase tracking-wider border-b border-slate-200">
                    <th className="py-2.5 px-4">Grade</th>
                    <th className="py-2.5 px-4 text-right">Opening KG</th>
                    <th className="py-2.5 px-4 text-right">Received KG</th>
                    <th className="py-2.5 px-4 text-right">Delivered KG</th>
                    <th className="py-2.5 px-4 text-right">Closing Stock</th>
                    <th className="py-2.5 px-4 text-right">Share</th>
                    <th className="py-2.5 px-4 text-right">In-Stock Rolls</th>
                    <th className="py-2.5 px-4 text-right">Batches</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {RECEIVE_GRADES.map(grade => {
                    const row = stockPosition.byGrade.find(g => g.key === grade);
                    const openingKg = row?.openingKg || 0;
                    const receivedKg = row?.receivedKg || 0;
                    const deliveredKg = row?.deliveredKg || 0;
                    const closingKg = row?.closingKg || 0;
                    const rolls = row?.rolls || 0;
                    const batches = row?.batches || 0;
                    const share = formatSharePct(closingKg, stockPosition.closingKg);
                    return (
                      <tr key={grade} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-4 font-sans">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-bold ${GRADE_PILL[grade]}`}
                          >
                            {grade}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-700">
                          {formatWeightDisplay(openingKg, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-700">
                          {formatWeightDisplay(receivedKg, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-700">
                          {formatWeightDisplay(deliveredKg, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-black text-[#04342c]">
                          {formatWeightDisplay(closingKg, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-600">{share}%</td>
                        <td className="py-2.5 px-4 text-right text-slate-700">{rolls.toLocaleString()}</td>
                        <td className="py-2.5 px-4 text-right text-slate-700">{batches}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Two Interactive SvgPieChart Cards: Development (Sample Consolidated) & Customer */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <SvgPieChart
              title={`Closing Stock by Development (Top ${devLimit})`}
              icon={<PieChartIcon className="w-4 h-4 text-[#04342c]" />}
              totalKg={devStockPie.totalKg}
              totalLabel="In Stock"
              centerTopText={`TOP ${devLimit}`}
              items={devStockPie.items}
              selectedId={selectedDevSlice}
              onSelectId={setSelectedDevSlice}
              onClearFilter={() => setSelectedDevSlice('')}
              clearButtonLabel="Clear Dev Filter"
              limitOptions={[5, 6, 8]}
              currentLimit={devLimit}
              onLimitChange={setDevLimit}
              totalAvailableCount={devStockPie.totalCount}
              itemNoun="developments"
              emptyMessage="No active stock balance as of selected date."
            />

            <SvgPieChart
              title={`Closing Stock by Customer (Top ${custLimit})`}
              icon={<Users className="w-4 h-4 text-[#04342c]" />}
              totalKg={custStockPie.totalKg}
              totalLabel="In Stock"
              centerTopText={`TOP ${custLimit}`}
              items={custStockPie.items}
              selectedId={selectedCustSlice}
              onSelectId={setSelectedCustSlice}
              onClearFilter={() => setSelectedCustSlice('')}
              clearButtonLabel="Clear Customer Filter"
              limitOptions={[5, 6, 8]}
              currentLimit={custLimit}
              onLimitChange={setCustLimit}
              totalAvailableCount={custStockPie.totalCount}
              itemNoun="customers"
              emptyMessage="No active customer stock as of selected date."
            />
          </div>

          {/* Inline Slice Drilldown Table */}
          {(selectedDevSlice || selectedCustSlice) && (
            <div className="bg-white rounded-lg border border-emerald-200 overflow-hidden">
              <div className="px-4 py-3 bg-emerald-50/70 border-b border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-bold text-[#04342c] flex flex-wrap items-center gap-2">
                  <span>In-Stock Batch Drilldown</span>
                  {selectedDevSlice && (
                    <span className="text-slate-700 font-semibold">
                      · Dev: {selectedDevSlice === '__OTHER_DEV__' ? 'Other Developments' : selectedDevSlice}
                    </span>
                  )}
                  {selectedCustSlice && (
                    <span className="text-slate-700 font-semibold">
                      · Customer:{' '}
                      {selectedCustSlice === '__OTHER_CUST__' ? 'Other Customers' : selectedCustSlice}
                    </span>
                  )}
                  <span className="font-mono text-slate-600">
                    ({overviewDrilldownRows.length} rows)
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDevSlice('');
                    setSelectedCustSlice('');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Clear Selection</span>
                </button>
              </div>
              <div className="overflow-x-auto max-h-80 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3">Grade</th>
                      <th className="py-2 px-3">Development</th>
                      <th className="py-2 px-3">Customer</th>
                      <th className="py-2 px-3">Knitting PO</th>
                      <th className="py-2 px-3">Receive Date</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Balance KG</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overviewDrilldownRows.map(r => (
                      <tr key={r.id} className="hover:bg-slate-50">
                        <td className="py-2 px-3 font-mono font-bold text-slate-900">
                          {r.batch || (
                            <span className="font-sans font-semibold text-slate-500 italic">
                              In Stock (No Batch)
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[10.5px] font-bold ${GRADE_PILL[r.grade]}`}
                          >
                            {r.grade}
                          </span>
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold text-slate-700">
                          {r.development}
                        </td>
                        <td className="py-2 px-3 text-slate-700">{r.customerName}</td>
                        <td className="py-2 px-3 font-mono text-slate-600">{r.knittingPo}</td>
                        <td className="py-2 px-3 font-mono tabular-nums text-slate-600">
                          {r.receiveDate}
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`px-2 py-0.5 rounded border text-[10.5px] font-bold ${receiveStatusClass(
                              r.status
                            )}`}
                          >
                            {r.status}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#04342c]">
                          {formatWeightDisplay(r.balanceKg, true)}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {r.linkedDeliveryId ? (
                            <button
                              type="button"
                              onClick={() => onViewDeliveryBatch(r.batch)}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[11px] font-bold text-[#04342c] cursor-pointer whitespace-nowrap"
                            >
                              <span>View Delivery</span>
                              <ArrowUpRight className="w-3 h-3" />
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-400">In Stock Only</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 2: RECEIVE AGING                                             */}
      {/* ==================================================================== */}
      {activeSubTab === 'aging' && (
        <div className="space-y-4">
          {/* 4 Aging KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                In-Stock Balance
              </div>
              <div className="text-xl font-black text-[#04342c] font-mono tabular-nums mt-1">
                {formatWeightDisplay(agingSummary.totalBalanceKg, true)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {agingSummary.totalBatches} Batches · {agingSummary.totalRolls} Rolls
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Weighted Avg Age
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tabular-nums mt-1">
                {agingSummary.weightedAvgAgeDays.toFixed(1)} Days
              </div>
              <div className="text-[11px] text-slate-500 mt-1">KG-weighted across active lots</div>
            </div>

            <div className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Oldest Unshipped Stock
              </div>
              <div className="text-xl font-black text-amber-800 font-mono tabular-nums mt-1">
                {agingSummary.oldestAgeDays} Days
              </div>
              <div className="text-[11px] text-slate-600 mt-1 font-mono">
                {agingSummary.oldestBatch ? `Batch: ${agingSummary.oldestBatch}` : 'None'}
              </div>
            </div>

            <div
              className={`rounded-lg border p-4 ${
                agingSummary.olderThan30Kg > 0
                  ? 'bg-rose-50/70 border-rose-300'
                  : 'bg-white border-slate-200'
              }`}
            >
              <div className="text-[11px] font-bold uppercase tracking-wider text-rose-900">
                Aged &gt; 30 Days
              </div>
              <div className="text-xl font-black text-rose-700 font-mono tabular-nums mt-1">
                {formatWeightDisplay(agingSummary.olderThan30Kg, true)}
              </div>
              <div className="text-[11px] text-rose-800 mt-1 font-mono tabular-nums">
                {agingSummary.olderThan30Batches} Batches ·{' '}
                {formatSharePct(agingSummary.olderThan30Kg, agingSummary.totalBalanceKg)}% share
              </div>
            </div>
          </div>

          {/* 6-Bucket Interactive Aging Distribution */}
          <div className="bg-white rounded-lg border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#04342c]" />
                <h2 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                  6-Bucket Receive Aging Distribution (Click Bucket to Filter Detail)
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                {RECEIVE_GRADES.map(g => (
                  <span key={g} className="inline-flex items-center gap-1 font-semibold">
                    <span
                      className="w-2.5 h-2.5 rounded-xs"
                      style={{ backgroundColor: GRADE_HEX[g] }}
                    />
                    {g}
                  </span>
                ))}
                {selectedAgingBucket && (
                  <button
                    type="button"
                    onClick={() => setSelectedAgingBucket('')}
                    className="text-rose-700 font-bold hover:underline cursor-pointer"
                  >
                    Clear Bucket ({selectedAgingBucket})
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {agingSummary.buckets.map(b => {
                const isSelected = selectedAgingBucket === b.bucket;
                const sharePct = formatSharePct(b.kg, agingSummary.totalBalanceKg);
                const isCritical = b.bucket === '31-60d' || b.bucket === '60+d';
                return (
                  <button
                    key={b.bucket}
                    type="button"
                    onClick={() => setSelectedAgingBucket(isSelected ? '' : b.bucket)}
                    className={`text-left p-3 rounded-lg border transition-colors cursor-pointer space-y-2 ${
                      isSelected
                        ? 'border-[#04342c] bg-emerald-50/70 ring-1 ring-[#04342c]'
                        : isCritical && b.kg > 0
                        ? 'border-rose-200 bg-rose-50/30 hover:border-rose-300'
                        : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800">
                        {AGING_BUCKET_LABELS[b.bucket]}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums font-bold text-slate-600">
                        {sharePct}%
                      </span>
                    </div>
                    <div className="flex items-baseline justify-between font-mono tabular-nums">
                      <span className="text-base font-black text-[#04342c]">
                        {formatWeightDisplay(b.kg, true)}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {b.batches} Batches · {b.rolls} Rolls
                      </span>
                    </div>
                    {/* Stacked Grade Distribution Bar */}
                    <div className="w-full h-2 rounded-full bg-slate-200 overflow-hidden flex">
                      {b.kg > 0 &&
                        RECEIVE_GRADES.map(g => {
                          const gKg = b.byGrade[g] || 0;
                          if (gKg <= 0) return null;
                          const wPct = (gKg / b.kg) * 100;
                          return (
                            <div
                              key={g}
                              className="chart-grow-x h-full"
                              style={{ width: `${wPct}%`, backgroundColor: GRADE_HEX[g] }}
                              title={`${g}: ${formatWeightDisplay(gKg, true)}`}
                            />
                          );
                        })}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Group-By Dimension Table + Detail Table */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Left 5 cols: Aggregate by Dimension */}
            <div className="lg:col-span-5 bg-white rounded-lg border border-slate-200 overflow-hidden">
              <div className="p-3 border-b border-slate-200 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    Aging Breakdown
                  </h3>
                  {selectedAgingGroupKey && (
                    <button
                      type="button"
                      onClick={() => setSelectedAgingGroupKey('')}
                      className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                    >
                      Clear Group
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      { id: 'customer', label: 'Customer' },
                      { id: 'development', label: 'Development' },
                      { id: 'grade', label: 'Grade' },
                      { id: 'knittingPo', label: 'Knitting PO' },
                      { id: 'yarnLot', label: 'Yarn Lot' },
                    ] as const
                  ).map(dim => (
                    <button
                      key={dim.id}
                      type="button"
                      onClick={() => {
                        setAgingDimension(dim.id);
                        setSelectedAgingGroupKey('');
                      }}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                        agingDimension === dim.id
                          ? 'bg-[#04342c] text-white'
                          : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {dim.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Group</th>
                      <th className="py-2 px-3 text-right">Balance KG</th>
                      <th className="py-2 px-3 text-right">Avg Age</th>
                      <th className="py-2 px-3 text-right">Max</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {agingGroupRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-400">
                          No in-stock items for aging breakdown.
                        </td>
                      </tr>
                    ) : (
                      agingGroupRows.map(g => {
                        const isSelected = selectedAgingGroupKey === g.key;
                        return (
                          <tr
                            key={g.key}
                            onClick={() => setSelectedAgingGroupKey(isSelected ? '' : g.key)}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-emerald-50 font-bold' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2 px-3 text-slate-800 truncate max-w-[160px]" title={g.key}>
                              {g.key}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#04342c]">
                              {formatWeightDisplay(g.kg, true)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                              {g.weightedAvgAgeDays.toFixed(1)}d
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${ageBadgeClass(
                                  g.maxAgeDays
                                )}`}
                              >
                                {g.maxAgeDays}d
                              </span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Right 7 cols: Aged Receive Detail Rows */}
            <div className="lg:col-span-7 bg-white rounded-lg border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    {showAllLotsInAging ? 'All Receive Lots Aging' : 'In-Stock Aging Detail'} ({filteredAgingRows.length} Lots)
                  </h3>
                  <div className="text-[11px] text-slate-500">
                    Sorted oldest receive date first
                    {selectedAgingBucket ? ` · Bucket ${selectedAgingBucket}` : ''}
                    {selectedAgingGroupKey ? ` · ${selectedAgingGroupKey}` : ''}
                    {!showAllLotsInAging && settledLotsCount > 0 ? ` · ${settledLotsCount} delivered/settled hidden` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {settledLotsCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllLotsInAging(prev => !prev)}
                      className={`px-2.5 py-1 rounded border text-[11px] font-bold cursor-pointer transition-colors ${
                        showAllLotsInAging
                          ? 'bg-[#04342c] text-white border-[#04342c]'
                          : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {showAllLotsInAging ? 'In-Stock Only' : `Show Settled / All Lots (${allAgingLotsWithSettled.length})`}
                    </button>
                  )}
                  {(selectedAgingBucket || selectedAgingGroupKey) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedAgingBucket('');
                        setSelectedAgingGroupKey('');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset Filter</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3">Grade</th>
                      <th className="py-2 px-3">Dev / Customer</th>
                      <th className="py-2 px-3">PO / Lot</th>
                      <th className="py-2 px-3">Receive Date</th>
                      <th className="py-2 px-3 text-right">Age</th>
                      <th className="py-2 px-3 text-right">Balance KG</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredAgingRows.length === 0 ? (
                      <tr>
                        <td colSpan={8} className="py-8 px-4 text-center text-slate-500 space-y-2">
                          <div className="font-semibold">
                            {receiveDateBounds.futureReceivesCount > 0 && allAgingLotsWithSettled.length === 0
                              ? `All ${receiveDateBounds.futureReceivesCount} receive lot(s) are dated after As-Of Date (${safeAsOfDate}).`
                              : settledLotsCount > 0 && !showAllLotsInAging && !selectedAgingBucket && !selectedAgingGroupKey
                                ? `All ${settledLotsCount} receive lot(s) as of ${safeAsOfDate} are 100% delivered (0 KG remaining).`
                                : 'No unshipped receive lots match the selected aging filter.'}
                          </div>
                          <div className="flex flex-wrap items-center justify-center gap-2">
                            {receiveDateBounds.futureReceivesCount > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  hasUserSetAsOfRef.current = true;
                                  setAsOfDate(receiveDateBounds.latestReceiveDate);
                                }}
                                className="px-3 py-1 rounded bg-[#04342c] text-white text-[11px] font-bold cursor-pointer"
                              >
                                Set As-Of Date to {receiveDateBounds.latestReceiveDate}
                              </button>
                            )}
                            {settledLotsCount > 0 && !showAllLotsInAging && (
                              <button
                                type="button"
                                onClick={() => setShowAllLotsInAging(true)}
                                className="px-3 py-1 rounded border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 text-[11px] font-bold cursor-pointer"
                              >
                                Show Settled / Delivered Lots ({settledLotsCount})
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ) : (
                      filteredAgingRows.map(r => (
                        <tr key={r.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div>
                              {r.batch || (
                                <span className="font-sans font-semibold text-slate-500 italic">
                                  In Stock (No Batch)
                                </span>
                              )}
                            </div>
                            {r.status === 'Partial' && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded border text-[9.5px] font-sans font-bold bg-blue-50 text-blue-700 border-blue-200">
                                Partial
                              </span>
                            )}
                            {r.balanceKg <= 0.005 && (
                              <span className="inline-block mt-0.5 px-1.5 py-0.2 rounded border text-[9.5px] font-sans font-bold bg-emerald-50 text-emerald-700 border-emerald-200">
                                Delivered / Settled
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3">
                            <span
                              className={`px-1.5 py-0.5 rounded border text-[10.5px] font-bold ${GRADE_PILL[r.grade]}`}
                            >
                              {r.grade}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <div className="font-mono font-semibold text-slate-800">{r.development}</div>
                            <div className="text-[11px] text-slate-500 truncate max-w-[160px]">
                              {r.customerName}
                            </div>
                          </td>
                          <td className="py-2 px-3 font-mono text-[11px] text-slate-600">
                            <div>{r.knittingPo}</div>
                            <div className="text-slate-400">{r.yarnLot || '-'}</div>
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {r.receiveDate}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-bold ${ageBadgeClass(
                                r.ageDays
                              )}`}
                            >
                              {r.ageDays}d
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#04342c] whitespace-nowrap">
                            {formatWeightDisplay(r.balanceKg, true)}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {r.linkedDeliveryId ? (
                              <button
                                type="button"
                                onClick={() => onViewDeliveryBatch(r.batch)}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[10.5px] font-bold text-[#04342c] cursor-pointer"
                              >
                                <span>Delivery</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="text-[10.5px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 3: STOCK MOVEMENT (DAILY & MONTHLY)                          */}
      {/* ==================================================================== */}
      {activeSubTab === 'movement' && (
        <div className="space-y-4">
          {/* Chart Container in Matching #D9D9D9 Canvas */}
          <div
            className="rounded-lg border border-slate-300 p-4 space-y-3"
            style={{ backgroundColor: '#D9D9D9' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2 border-b border-black/10">
              <div className="flex items-center gap-3">
                <h2 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                  {movementResolution === 'daily' ? 'Daily' : 'Monthly'} Stock Movement ({effectiveStart}{' '}
                  to {effectiveEnd})
                </h2>
                <div className="flex items-center gap-0.5 bg-white/80 p-0.5 rounded-md border border-black/10">
                  {(['daily', 'monthly'] as const).map(res => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setMovementResolution(res)}
                      className={`px-2.5 py-1 rounded text-[11px] font-bold capitalize cursor-pointer transition-colors ${
                        movementResolution === res
                          ? 'bg-[#04342c] text-white'
                          : 'text-slate-700 hover:bg-white'
                      }`}
                    >
                      {res}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-[11px]">
                <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#04342c]" /> Received KG
                </span>
                <span className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <span className="w-2.5 h-2.5 rounded-xs bg-[#f59e0b]" /> Delivered KG
                </span>
                <span className="flex items-center gap-1.5 font-bold text-red-700">
                  <span className="w-3.5 h-0.5 bg-[#dc2626] rounded-full" /> Closing Stock Flow
                </span>
              </div>
            </div>

            {activeMovementSeries.length === 0 ? (
              <div className="h-64 flex items-center justify-center text-xs text-slate-600">
                No movement intervals available for the selected date range.
              </div>
            ) : (
              <div className="relative h-64 sm:h-72 w-full flex items-end justify-between pt-6 px-2 pb-8 border-b border-black/10">
                {/* Closing Stock Flow Line SVG */}
                {activeMovementSeries.length > 1 && (
                  <div className="absolute inset-x-2 top-6 bottom-8 pointer-events-none z-10 overflow-hidden">
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="w-full h-full overflow-hidden"
                    >
                      <path
                        d={movementFlowPath}
                        fill="none"
                        stroke="#dc2626"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    {movementFlowPoints.map((pt, idx) => (
                      <div
                        key={pt.point.period}
                        className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10"
                        style={{ left: `${pt.x}%`, top: `${pt.y}%` }}
                      >
                        <div
                          className={`rounded-full bg-[#dc2626] ring-2 ring-white transition-transform ${
                            hoveredMovementIdx === idx ? 'w-2.5 h-2.5 scale-125' : 'w-2 h-2'
                          }`}
                        />
                      </div>
                    ))}
                  </div>
                )}

                {/* Paired Received + Delivered Bars */}
                {activeMovementSeries.map((pt, idx) => {
                  const recH =
                    pt.receivedKg > 0
                      ? Math.max(8, Math.min(88, Math.round((pt.receivedKg / movementMaxVolume) * 88)))
                      : 0;
                  const delH =
                    pt.deliveredKg > 0
                      ? Math.max(8, Math.min(88, Math.round((pt.deliveredKg / movementMaxVolume) * 88)))
                      : 0;
                  const isHovered = hoveredMovementIdx === idx;

                  return (
                    <div
                      key={pt.period}
                      onMouseEnter={() => setHoveredMovementIdx(idx)}
                      onMouseLeave={() => setHoveredMovementIdx(null)}
                      className="flex-1 flex flex-col items-center h-full justify-end relative mx-0.5 rounded-t hover:bg-black/5 transition-colors"
                    >
                      {isHovered && (
                        <div className="absolute -top-20 z-40 pointer-events-none bg-slate-900 text-white text-[10px] rounded-lg px-3 py-2 shadow-xl whitespace-nowrap border border-slate-700">
                          <div className="font-bold text-slate-200 border-b border-slate-700 pb-1 mb-1">
                            {pt.period} · Closing: {formatWeightDisplay(pt.closingKg, true)}
                          </div>
                          <div className="grid grid-cols-3 gap-2 font-mono tabular-nums">
                            <span className="text-slate-300">
                              Open: {formatWeightDisplay(pt.openingKg, false)}
                            </span>
                            <span className="text-emerald-300">
                              Rcv: {formatWeightDisplay(pt.receivedKg, false)}
                            </span>
                            <span className="text-amber-300">
                              Del: {formatWeightDisplay(pt.deliveredKg, false)}
                            </span>
                          </div>
                        </div>
                      )}

                      <div className="flex items-end justify-center gap-0.5 w-full h-full relative z-20 px-0.5">
                        {recH > 0 ? (
                          <div
                            className="chart-grow-y w-2.5 sm:w-3.5 rounded-t-xs bg-[#04342c] transition-all"
                            style={{ height: `${recH}%` }}
                            title={`Received: ${formatWeightDisplay(pt.receivedKg, true)}`}
                          />
                        ) : (
                          <div className="w-2.5 sm:w-3.5 h-1 bg-slate-400/50 rounded-full" />
                        )}
                        {delH > 0 ? (
                          <div
                            className="chart-grow-y w-2.5 sm:w-3.5 rounded-t-xs bg-[#f59e0b] transition-all"
                            style={{ height: `${delH}%` }}
                            title={`Delivered: ${formatWeightDisplay(pt.deliveredKg, true)}`}
                          />
                        ) : (
                          <div className="w-2.5 sm:w-3.5 h-1 bg-slate-400/50 rounded-full" />
                        )}
                      </div>

                      <span className="absolute -bottom-6 text-[9.5px] font-bold text-slate-800 whitespace-nowrap">
                        {pt.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Opening | Received | Delivered | Closing Reconciliation Table */}
          <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
              <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                {movementResolution === 'daily' ? 'Daily' : 'Monthly'} Stock Movement Ledger
              </h3>
              <span className="text-[11px] text-slate-500 font-mono">
                {movementTableRows.length} intervals
              </span>
            </div>
            <div className="overflow-x-auto max-h-96 overflow-y-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Period</th>
                    <th className="py-2.5 px-4 text-right">Opening KG</th>
                    <th className="py-2.5 px-4 text-right">Received KG</th>
                    <th className="py-2.5 px-4 text-right">Rcv Batches</th>
                    <th className="py-2.5 px-4 text-right">Delivered KG</th>
                    <th className="py-2.5 px-4 text-right">Del Batches</th>
                    <th className="py-2.5 px-4 text-right">Closing Stock</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {movementTableRows.map(pt => (
                    <tr key={pt.period} className="hover:bg-slate-50">
                      <td className="py-2 px-4 font-bold text-slate-800">
                        {pt.period}{' '}
                        <span className="text-slate-400 font-sans font-normal">({pt.label})</span>
                      </td>
                      <td className="py-2 px-4 text-right text-slate-700">
                        {formatWeightDisplay(pt.openingKg, true)}
                      </td>
                      <td className="py-2 px-4 text-right font-semibold text-emerald-700">
                        {pt.receivedKg > 0 ? `+${formatWeightDisplay(pt.receivedKg, true)}` : '0 KG'}
                      </td>
                      <td className="py-2 px-4 text-right text-slate-500">{pt.receivedBatches}</td>
                      <td className="py-2 px-4 text-right font-semibold text-amber-800">
                        {pt.deliveredKg > 0 ? `-${formatWeightDisplay(pt.deliveredKg, true)}` : '0 KG'}
                      </td>
                      <td className="py-2 px-4 text-right text-slate-500">{pt.deliveredBatches}</td>
                      <td className="py-2 px-4 text-right font-black text-[#04342c]">
                        {formatWeightDisplay(pt.closingKg, true)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 4: GRADE MIX & YIELD                                         */}
      {/* ==================================================================== */}
      {activeSubTab === 'grade_mix' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Received in Period
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tabular-nums mt-1">
                {formatWeightDisplay(gradeMix.totalKg, true)}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">Excludes opening carry-forward</div>
            </div>

            <div className="bg-emerald-50/70 rounded-lg border border-emerald-300 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-900">
                A-Grade Yield %
              </div>
              <div className="text-xl font-black text-[#04342c] font-mono tabular-nums mt-1">
                {gradeMix.aGradeYieldPct.toFixed(1)}%
              </div>
              <div className="text-[11px] text-emerald-800 mt-1 font-mono tabular-nums">
                {formatWeightDisplay(gradeMix.aGradeKg, true)} Grade A
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Batches Received
              </div>
              <div className="text-xl font-black text-slate-900 font-mono tabular-nums mt-1">
                {gradeMix.totalBatches.toLocaleString()}
              </div>
              <div className="text-[11px] text-slate-500 mt-1 font-mono tabular-nums">
                {gradeMix.totalRolls.toLocaleString()} Rolls
              </div>
            </div>

            <div className="bg-white rounded-lg border border-slate-200 p-4">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Period Span
              </div>
              <div className="text-sm font-black text-slate-800 font-mono tabular-nums mt-2">
                {effectiveStart} &rarr; {effectiveEnd}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                {gradeMix.monthlyYieldTrend.length} active month(s)
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <SvgPieChart
              title="Received Volume by Grade"
              icon={<Award className="w-4 h-4 text-[#04342c]" />}
              totalKg={Math.round(gradeMix.totalKg)}
              totalLabel="Received"
              centerTopText="YIELD"
              items={gradeMixPieItems}
              selectedId={selectedGradeSlice}
              onSelectId={setSelectedGradeSlice}
              onClearFilter={() => setSelectedGradeSlice('')}
              clearButtonLabel="Clear Grade"
              emptyMessage="No non-opening receives in this date range."
            />

            <div className="bg-white rounded-lg border border-slate-200 overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                  Grade Breakdown ({effectiveStart} to {effectiveEnd})
                </h3>
                {selectedGradeSlice && (
                  <button
                    type="button"
                    onClick={() => setSelectedGradeSlice('')}
                    className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>
              <div className="overflow-x-auto flex-1">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2.5 px-4">Grade</th>
                      <th className="py-2.5 px-4 text-right">Batches</th>
                      <th className="py-2.5 px-4 text-right">Rolls</th>
                      <th className="py-2.5 px-4 text-right">Received KG</th>
                      <th className="py-2.5 px-4 text-right">Share</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {gradeMix.byGrade.map(g => {
                      const isSelected = selectedGradeSlice === g.grade;
                      return (
                        <tr
                          key={g.grade}
                          onClick={() => setSelectedGradeSlice(isSelected ? '' : g.grade)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-emerald-50 font-bold' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 px-4 font-sans">
                            <span
                              className={`px-2 py-0.5 rounded border text-[11px] font-bold ${GRADE_PILL[g.grade]}`}
                            >
                              {g.grade}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 text-right text-slate-700">{g.batches}</td>
                          <td className="py-2.5 px-4 text-right text-slate-700">
                            {g.rolls.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-slate-900">
                            {formatWeightDisplay(g.kg, true)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-bold text-[#04342c]">
                            {g.sharePct}%
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Monthly A-Grade Yield Trend */}
          <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70">
              <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                Monthly A-Grade Yield Trend
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                  <tr>
                    <th className="py-2.5 px-4">Month</th>
                    <th className="py-2.5 px-4 text-right">Total Received KG</th>
                    <th className="py-2.5 px-4 text-right">Grade A KG</th>
                    <th className="py-2.5 px-4 text-right">A-Grade Yield %</th>
                    <th className="py-2.5 px-4 w-56">Yield Bar</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {gradeMix.monthlyYieldTrend.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-400 font-sans">
                        No non-opening receives in this date range.
                      </td>
                    </tr>
                  ) : (
                    gradeMix.monthlyYieldTrend.map(m => (
                      <tr key={m.month} className="hover:bg-slate-50">
                        <td className="py-2.5 px-4 font-bold text-slate-800">
                          {formatMonthShort(m.month)}{' '}
                          <span className="text-slate-400 font-normal">({m.month})</span>
                        </td>
                        <td className="py-2.5 px-4 text-right text-slate-700">
                          {formatWeightDisplay(m.totalKg, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-bold text-emerald-700">
                          {formatWeightDisplay(m.aGradeKg, true)}
                        </td>
                        <td className="py-2.5 px-4 text-right font-black text-[#04342c]">
                          {m.aGradeYieldPct.toFixed(1)}%
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="w-full h-2.5 rounded-full bg-slate-100 border border-slate-200 overflow-hidden">
                            <div
                              className="h-full bg-emerald-600 rounded-full"
                              style={{ width: `${Math.min(100, Math.max(0, m.aGradeYieldPct))}%` }}
                            />
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* SUB-TAB 5: OVERDUE VS PLAN                                           */}
      {/* ==================================================================== */}
      {activeSubTab === 'overdue' && (
        <div className="space-y-4">
          {/* 3 Clickable Risk Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() =>
                setOverdueStatusFilter(prev => (prev === 'Overdue' ? 'all' : 'Overdue'))
              }
              className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                overdueStatusFilter === 'Overdue'
                  ? 'border-rose-500 bg-rose-50 ring-1 ring-rose-500'
                  : 'border-rose-200 bg-rose-50/50 hover:border-rose-300'
              }`}
            >
              <div className="flex items-center justify-between text-rose-900">
                <span className="text-[11px] font-bold uppercase tracking-wider">Overdue</span>
                <AlertTriangle className="w-4 h-4 text-rose-600" />
              </div>
              <div className="text-xl font-black text-rose-700 font-mono tabular-nums mt-1">
                {formatWeightDisplay(overdueSummary.overdueKg, true)}
              </div>
              <div className="text-[11px] text-rose-800 mt-1 font-mono tabular-nums">
                {overdueSummary.overdueBatches} Batches past planned delivery date
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                setOverdueStatusFilter(prev => (prev === 'Due Today' ? 'all' : 'Due Today'))
              }
              className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                overdueStatusFilter === 'Due Today'
                  ? 'border-amber-500 bg-amber-50 ring-1 ring-amber-500'
                  : 'border-amber-200 bg-amber-50/50 hover:border-amber-300'
              }`}
            >
              <div className="flex items-center justify-between text-amber-900">
                <span className="text-[11px] font-bold uppercase tracking-wider">Due Today</span>
                <Clock className="w-4 h-4 text-amber-600" />
              </div>
              <div className="text-xl font-black text-amber-800 font-mono tabular-nums mt-1">
                {formatWeightDisplay(overdueSummary.dueTodayKg, true)}
              </div>
              <div className="text-[11px] text-amber-900 mt-1 font-mono tabular-nums">
                {overdueSummary.dueTodayBatches} Batches due on {safeAsOfDate}
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                setOverdueStatusFilter(prev => (prev === 'Due Soon' ? 'all' : 'Due Soon'))
              }
              className={`p-4 rounded-lg border text-left transition-colors cursor-pointer ${
                overdueStatusFilter === 'Due Soon'
                  ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500'
                  : 'border-blue-200 bg-blue-50/50 hover:border-blue-300'
              }`}
            >
              <div className="flex items-center justify-between text-blue-900">
                <span className="text-[11px] font-bold uppercase tracking-wider">
                  Due Soon (&le; 3 Days)
                </span>
                <Calendar className="w-4 h-4 text-blue-600" />
              </div>
              <div className="text-xl font-black text-blue-800 font-mono tabular-nums mt-1">
                {formatWeightDisplay(overdueSummary.dueSoonKg, true)}
              </div>
              <div className="text-[11px] text-blue-900 mt-1 font-mono tabular-nums">
                {overdueSummary.dueSoonBatches} Batches approaching deadline
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Customer Risk Summary */}
            <div className="lg:col-span-5 bg-white rounded-lg border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex items-center justify-between">
                <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                  Customer Risk Summary
                </h3>
                {overdueCustomerFilter && (
                  <button
                    type="button"
                    onClick={() => setOverdueCustomerFilter('')}
                    className="text-[11px] font-bold text-rose-700 hover:underline cursor-pointer"
                  >
                    Clear Customer
                  </button>
                )}
              </div>
              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Customer</th>
                      <th className="py-2 px-3 text-right">Overdue KG</th>
                      <th className="py-2 px-3 text-right">Due Today/Soon</th>
                      <th className="py-2 px-3 text-right">Max Late</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overdueSummary.byCustomer.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-400">
                          All in-stock batches are currently on track.
                        </td>
                      </tr>
                    ) : (
                      overdueSummary.byCustomer.map(c => {
                        const isSelected = overdueCustomerFilter === c.customer;
                        return (
                          <tr
                            key={c.customer}
                            onClick={() =>
                              setOverdueCustomerFilter(isSelected ? '' : c.customer)
                            }
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-rose-50 font-bold' : 'hover:bg-slate-50'
                            }`}
                          >
                            <td className="py-2 px-3 text-slate-800 truncate max-w-[160px]" title={c.customer}>
                              {c.customer}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-rose-700">
                              {formatWeightDisplay(c.overdueKg, true)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-600">
                              {formatWeightDisplay(c.dueTodayKg + c.dueSoonKg, true)}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums">
                              {c.maxDaysOverdue > 0 ? (
                                <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-bold">
                                  {c.maxDaysOverdue}d
                                </span>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Batch Risk Detail Table */}
            <div className="lg:col-span-7 bg-white rounded-lg border border-slate-200 overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    At-Risk Batches ({overdueCombinedRows.length})
                  </h3>
                  <div className="text-[11px] text-slate-500">
                    Filter: {overdueStatusFilter === 'all' ? 'All At Risk' : overdueStatusFilter}
                    {overdueCustomerFilter ? ` · ${overdueCustomerFilter}` : ''}
                  </div>
                </div>
                {(overdueStatusFilter !== 'all' || overdueCustomerFilter) && (
                  <button
                    type="button"
                    onClick={() => {
                      setOverdueStatusFilter('all');
                      setOverdueCustomerFilter('');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-300 bg-white text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Show All</span>
                  </button>
                )}
              </div>

              <div className="overflow-x-auto max-h-96 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-[10.5px] font-bold uppercase text-slate-600">
                    <tr>
                      <th className="py-2 px-3">Batch</th>
                      <th className="py-2 px-3">Customer / Dev</th>
                      <th className="py-2 px-3">Plan Delivery</th>
                      <th className="py-2 px-3">Plan Status</th>
                      <th className="py-2 px-3 text-right">Balance KG</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {overdueCombinedRows.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400">
                          No batches match this overdue filter.
                        </td>
                      </tr>
                    ) : (
                      overdueCombinedRows.map(r => (
                        <tr key={r.id} className="hover:bg-slate-50">
                          <td className="py-2 px-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <div>{r.batch}</div>
                            <span
                              className={`inline-block mt-0.5 px-1.5 py-0.2 rounded border text-[9.5px] font-sans font-bold ${GRADE_PILL[r.grade]}`}
                            >
                              {r.grade}
                            </span>
                          </td>
                          <td className="py-2 px-3">
                            <div className="text-slate-800 font-medium truncate max-w-[160px]">
                              {r.customerName}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">{r.development}</div>
                          </td>
                          <td className="py-2 px-3 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {r.batchDeliveryDate}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            {r.planStatus === 'Overdue' ? (
                              <span className="px-2 py-0.5 rounded border text-[10.5px] font-bold bg-rose-50 text-rose-800 border-rose-200">
                                {r.daysOverdue}d Overdue
                              </span>
                            ) : r.planStatus === 'Due Today' ? (
                              <span className="px-2 py-0.5 rounded border text-[10.5px] font-bold bg-amber-50 text-amber-800 border-amber-200">
                                Due Today
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded border text-[10.5px] font-bold bg-blue-50 text-blue-700 border-blue-200">
                                Due in {Math.abs(r.daysOverdue)}d
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#04342c] whitespace-nowrap">
                            {formatWeightDisplay(r.balanceKg, true)}
                          </td>
                          <td className="py-2 px-3 text-right whitespace-nowrap">
                            {r.linkedDeliveryId ? (
                              <button
                                type="button"
                                onClick={() => onViewDeliveryBatch(r.batch)}
                                className="inline-flex items-center gap-0.5 px-2 py-1 rounded border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-[10.5px] font-bold text-[#04342c] cursor-pointer"
                              >
                                <span>Delivery</span>
                                <ArrowUpRight className="w-3 h-3" />
                              </button>
                            ) : (
                              <span className="text-[10.5px] text-slate-400">In Stock</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
