import React, { useEffect, useMemo, useState } from 'react';
import { DeliveryRecord, DateFilter } from '../types';
import {
  computeDeliverySummary,
  extractRecordDate,
  formatDateToYYYYMMDD,
  PublicStockSummary,
} from '../services/storage';
import { formatSharePct, formatWeightDisplay } from '../services/formatters';
import { isSampleDelivery, resolveDeliveryGrade } from '../services/receiveValidation';
import { LiveChangeDiff } from '../services/liveUpdateTracker';
import {
  Monitor,
  Maximize2,
  Minimize2,
  RefreshCw,
  X,
  Scale,
  Clock,
  PauseCircle,
  TrendingUp,
  Warehouse,
  CheckCircle2,
  Layers,
  Users,
} from 'lucide-react';

interface LiveBillboardViewProps {
  records: DeliveryRecord[];
  dateFilter: DateFilter;
  companyName: string;
  customLogoSrc?: string;
  publicStockSummary?: PublicStockSummary | null;
  lastSyncedAt: string;
  isRefreshing?: boolean;
  liveDiff: LiveChangeDiff | null;
  onManualRefresh: () => void;
  onExit: () => void;
}

const PIE_COLORS_DEV = ['#10b981', '#0ea5e9', '#f59e0b', '#8b5cf6', '#ec4899', '#14b8a6'];
const PIE_COLORS_CUST = ['#14b8a6', '#3b82f6', '#8b5cf6', '#f97316', '#10b981', '#06b6d4'];

function polarToCartesian(cx: number, cy: number, radius: number, angleRad: number) {
  return {
    x: cx + radius * Math.cos(angleRad),
    y: cy + radius * Math.sin(angleRad),
  };
}

export const LiveBillboardView: React.FC<LiveBillboardViewProps> = ({
  records,
  dateFilter,
  companyName,
  customLogoSrc,
  publicStockSummary = null,
  lastSyncedAt,
  isRefreshing = false,
  liveDiff,
  onManualRefresh,
  onExit,
}) => {
  const [clockText, setClockText] = useState(() =>
    new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => {
      setClockText(
        new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.fullscreenElement) {
        onExit();
      }
    };
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener('keydown', handleKey);
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, [onExit]);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Ignore fullscreen permissions inside sandboxed frames
    }
  };

  const periodRecords = useMemo(() => {
    return records.filter(r => {
      const recDate = extractRecordDate(r.receivedAt || r.createdAt);
      const delDate = extractRecordDate(r.deliveredAt || (r.status === 'Delivered' ? r.receivedAt : ''));
      if (dateFilter.isFiltered) {
        if (r.status === 'Delivered') {
          if (dateFilter.startDate && delDate < dateFilter.startDate) return false;
          if (dateFilter.endDate && delDate > dateFilter.endDate) return false;
        } else {
          if (dateFilter.endDate && recDate > dateFilter.endDate) return false;
        }
      }
      return true;
    });
  }, [records, dateFilter]);

  const summary = useMemo(() => computeDeliverySummary(periodRecords), [periodRecords]);

  const holdStats = useMemo(() => {
    let holdKg = 0;
    let holdBatches = 0;
    periodRecords.forEach(r => {
      if (r.priority === 'Hold' && !r.isCancelled) {
        holdBatches += 1;
        holdKg += r.kgQty || 0;
      }
    });
    return { holdBatches, holdKg: Math.round(holdKg) };
  }, [periodRecords]);

  const avgDailyKg = useMemo(() => {
    let daysCount = 7;
    if (dateFilter.isFiltered && dateFilter.startDate && dateFilter.endDate) {
      const s = new Date(dateFilter.startDate + 'T00:00:00');
      const e = new Date(dateFilter.endDate + 'T00:00:00');
      daysCount = Math.max(1, Math.round((e.getTime() - s.getTime()) / (1000 * 3600 * 24)) + 1);
    }
    return Math.round(summary.deliveredKg / Math.max(1, daysCount));
  }, [dateFilter, summary.deliveredKg]);

  const dailySeries = useMemo(() => {
    const todayStr = formatDateToYYYYMMDD(new Date());
    const endStr = dateFilter.endDate || todayStr;
    const endDate = new Date(endStr + 'T12:00:00');
    const days: string[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(endDate);
      d.setDate(endDate.getDate() - i);
      days.push(formatDateToYYYYMMDD(d));
    }

    const rows = days.map(dayStr => {
      let delKg = 0;
      let pendKg = 0;
      let delBatches = 0;
      let pendBatches = 0;
      records.forEach(r => {
        const recDate = extractRecordDate(r.receivedAt || r.createdAt);
        const delDate = extractRecordDate(r.deliveredAt || '');
        if (r.status === 'Delivered') {
          if ((delDate || recDate) === dayStr) {
            delKg += r.kgQty || 0;
            delBatches += 1;
          }
        } else if (!r.isCancelled && recDate === dayStr) {
          pendKg += r.kgQty || 0;
          pendBatches += 1;
        }
      });
      const parts = dayStr.split('-');
      const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const label = `${parts[2]} ${months[(parseInt(parts[1] || '1', 10) || 1) - 1] || ''}`;
      return {
        date: dayStr,
        label,
        delKg: Math.round(delKg),
        pendKg: Math.round(pendKg),
        totalKg: Math.round(delKg + pendKg),
        delBatches,
        pendBatches,
      };
    });
    const maxKg = Math.max(...rows.map(r => r.totalKg), 1);
    return { rows, maxKg };
  }, [records, dateFilter]);

  const topDevelopments = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    periodRecords.forEach(r => {
      if (r.status !== 'Delivered') return;
      const key = isSampleDelivery(r) ? 'Sample' : (r.development || 'UNKNOWN').trim().toUpperCase();
      map.set(key, (map.get(key) || 0) + (r.kgQty || 0));
      total += r.kgQty || 0;
    });
    const items = Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, value], idx) => ({
        label,
        value: Math.round(value),
        pct: formatSharePct(value, total),
        color: PIE_COLORS_DEV[idx % PIE_COLORS_DEV.length],
      }));
    return { items, total: Math.round(total) };
  }, [periodRecords]);

  const topCustomers = useMemo(() => {
    const map = new Map<string, number>();
    let total = 0;
    periodRecords.forEach(r => {
      if (r.status !== 'Delivered') return;
      const key = (r.customerName || '').trim() || 'Other customer';
      map.set(key, (map.get(key) || 0) + (r.kgQty || 0));
      total += r.kgQty || 0;
    });
    const items = Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([label, value], idx) => ({
        label,
        value: Math.round(value),
        pct: formatSharePct(value, total),
        color: PIE_COLORS_CUST[idx % PIE_COLORS_CUST.length],
      }));
    return { items, total: Math.round(total) };
  }, [periodRecords]);

  const pendingQueue = useMemo(() => {
    const priorityRank: Record<string, number> = { High: 0, Regular: 1, Hold: 2 };
    return periodRecords
      .filter(r => r.status === 'Pending' && !r.isCancelled)
      .sort((a, b) => {
        const diff = (priorityRank[a.priority || 'Regular'] ?? 1) - (priorityRank[b.priority || 'Regular'] ?? 1);
        if (diff !== 0) return diff;
        return (b.receivedAt || b.createdAt || '').localeCompare(a.receivedAt || a.createdAt || '');
      })
      .slice(0, 8);
  }, [periodRecords]);

  const recentDeliveredQueue = useMemo(() => {
    return periodRecords
      .filter(r => r.status === 'Delivered')
      .sort((a, b) => (b.deliveredAt || b.receivedAt || '').localeCompare(a.deliveredAt || a.receivedAt || ''))
      .slice(0, 8);
  }, [periodRecords]);

  const showStockCard = Boolean(publicStockSummary?.enabled && typeof publicStockSummary.closingKg === 'number');

  const renderMiniDonut = (
    items: { label: string; value: number; pct: number; color: string }[],
    total: number,
    centerLabel: string
  ) => {
    if (items.length === 0 || total <= 0) {
      return (
        <div className="w-28 h-28 rounded-full border border-slate-700 flex items-center justify-center text-[10px] text-slate-500">
          No Data
        </div>
      );
    }
    const cx = 60;
    const cy = 60;
    const R = 50;
    const r = 28;
    const sum = items.reduce((s, it) => s + it.value, 0) || total;
    let angle = -Math.PI / 2;

    return (
      <svg viewBox="0 0 120 120" className="w-28 h-28 shrink-0">
        <g
          key={`${centerLabel}-${total}-${items.length}`}
          className="pie-grow-in"
          style={{ transformOrigin: '60px 60px' }}
        >
          {items.length === 1 ? (
            <>
              <circle cx={cx} cy={cy} r={R} fill={items[0].color} />
              <circle cx={cx} cy={cy} r={r} fill="#0f172a" />
            </>
          ) : (
            items.map((item, idx) => {
              const span = (item.value / sum) * 2 * Math.PI;
              const start = angle;
              const end = angle + span;
              angle = end;
              const p1 = polarToCartesian(cx, cy, R, start);
              const p2 = polarToCartesian(cx, cy, R, end);
              const p3 = polarToCartesian(cx, cy, r, end);
              const p4 = polarToCartesian(cx, cy, r, start);
              const largeArc = span > Math.PI ? 1 : 0;
              const d = `M ${p1.x} ${p1.y} A ${R} ${R} 0 ${largeArc} 1 ${p2.x} ${p2.y} L ${p3.x} ${p3.y} A ${r} ${r} 0 ${largeArc} 0 ${p4.x} ${p4.y} Z`;
              return <path key={idx} d={d} fill={item.color} stroke="#0f172a" strokeWidth="1.5" />;
            })
          )}
        </g>
        <text
          x={cx}
          y={cy - 2}
          textAnchor="middle"
          className="text-[8px] font-bold fill-slate-400 uppercase"
        >
          {centerLabel}
        </text>
        <text
          x={cx}
          y={cy + 9}
          textAnchor="middle"
          className="text-[9.5px] font-black fill-white font-mono"
        >
          {formatWeightDisplay(total, false)}
        </text>
      </svg>
    );
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950 text-slate-100 flex flex-col overflow-y-auto">
      {/* Top Billboard Command Strip */}
      <header className="bg-slate-900 border-b border-slate-800 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          {customLogoSrc ? (
            <img src={customLogoSrc} alt={companyName} className="h-8 w-auto object-contain rounded bg-white/95 px-2 py-0.5" />
          ) : (
            <div className="h-8 px-2.5 rounded bg-[#04342c] border border-emerald-700 text-emerald-100 font-black text-xs flex items-center tracking-wider">
              {companyName}
            </div>
          )}
          <div>
            <div className="flex items-center gap-2">
              <Monitor className="w-4 h-4 text-emerald-400 shrink-0" />
              <h1 className="text-sm sm:text-base font-black tracking-wide uppercase text-white">
                {companyName} Live Production Billboard
              </h1>
              {liveDiff?.hasAnyChange && (
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-[10.5px] font-mono font-bold">
                  +{liveDiff.changeCount} Live Update
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400 font-mono tabular-nums">
              {dateFilter.isFiltered && dateFilter.startDate && dateFilter.endDate
                ? `Window: ${dateFilter.startDate} to ${dateFilter.endDate}`
                : 'All Active Periods'}{' '}
              • Last Synced: {lastSyncedAt || clockText}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="px-3 py-1.5 rounded-md bg-slate-950 border border-slate-800 font-mono tabular-nums text-sm font-black text-emerald-300">
            {clockText}
          </div>

          <button
            type="button"
            onClick={onManualRefresh}
            className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>Refresh Now</span>
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="px-3 py-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-100 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-slate-300" />
                <span>Windowed</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-slate-300" />
                <span>Fullscreen</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onExit}
            className="px-3.5 py-1.5 rounded-md bg-[#04342c] hover:bg-emerald-900 border border-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <X className="w-3.5 h-3.5" />
            <span>Exit Billboard</span>
          </button>
        </div>
      </header>

      {/* Main Billboard Grid */}
      <div className="flex-1 p-4 sm:p-6 space-y-4 max-w-[1680px] w-full mx-auto">
        {/* KPI Strip */}
        <div className={`grid grid-cols-2 ${showStockCard ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3`}>
          <div
            className={`rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
              liveDiff?.changedSummaryKeys.has('delivered') ? 'live-shine-dark border-emerald-500/70' : ''
            }`}
          >
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase tracking-wider">
              <span>Delivered KG Qty</span>
              <Scale className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-black font-mono tabular-nums text-emerald-400">
              {formatWeightDisplay(Math.round(summary.deliveredKg), true)}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
              {summary.deliveredBatches} Batches • {summary.deliveredRolls} Rolls
            </div>
          </div>

          <div
            className={`rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
              liveDiff?.changedSummaryKeys.has('pending') ? 'live-shine-dark border-amber-400/70' : ''
            }`}
          >
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase tracking-wider">
              <span>Pending KG Qty</span>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-black font-mono tabular-nums text-amber-300">
              {formatWeightDisplay(Math.round(summary.pendingKg), true)}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
              {summary.pendingBatches} Batches • {summary.pendingRolls} Rolls
            </div>
          </div>

          <div
            className={`rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
              liveDiff?.changedSummaryKeys.has('hold') ? 'live-shine-dark border-orange-400/70' : ''
            }`}
          >
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase tracking-wider">
              <span>Hold KG Qty</span>
              <PauseCircle className="w-4 h-4 text-orange-400" />
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-black font-mono tabular-nums text-orange-300">
              {formatWeightDisplay(holdStats.holdKg, true)}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
              {holdStats.holdBatches} On Hold
            </div>
          </div>

          <div
            className={`rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
              liveDiff?.changedSummaryKeys.has('average') ? 'live-shine-dark border-teal-400/70' : ''
            }`}
          >
            <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase tracking-wider">
              <span>Avg Daily Delivered</span>
              <TrendingUp className="w-4 h-4 text-teal-400" />
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-black font-mono tabular-nums text-teal-300">
              {formatWeightDisplay(avgDailyKg, true)}
            </div>
            <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
              Throughput / Day
            </div>
          </div>

          {showStockCard && (
            <div
              className={`col-span-2 lg:col-span-1 rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
                liveDiff?.changedSummaryKeys.has('stock') ? 'live-shine-dark border-emerald-400/70' : ''
              }`}
            >
              <div className="flex items-center justify-between text-slate-400 text-[11px] font-bold uppercase tracking-wider">
                <span>Current Stock KG</span>
                <Warehouse className="w-4 h-4 text-emerald-400" />
              </div>
              <div className="mt-2 text-2xl sm:text-3xl font-black font-mono tabular-nums text-white">
                {formatWeightDisplay(publicStockSummary?.closingKg ?? 0, true)}
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
                {publicStockSummary?.rolls ?? 0} Rolls • {publicStockSummary?.batches ?? 0} Lots
              </div>
            </div>
          )}
        </div>

        {/* Middle Analytics Row */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* 7-Day Live Stacked Output Chart */}
          <div
            className={`xl:col-span-6 rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
              liveDiff?.changedDates.size ? 'live-shine-dark' : ''
            }`}
          >
            <div className="flex items-center justify-between pb-2.5 border-b border-slate-800 mb-3">
              <h2 className="text-xs font-bold uppercase tracking-wider text-white">
                7-Day Dispatch Velocity (Delivered vs Pending)
              </h2>
              <div className="flex items-center gap-3 text-[11px] text-slate-300">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" /> Delivered
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" /> Pending
                </span>
              </div>
            </div>

            <div className="h-60 w-full flex items-end justify-between gap-2 pt-4 pb-6 px-1">
              {dailySeries.rows.map(day => {
                const heightPct =
                  day.totalKg > 0 ? Math.max(18, Math.min(92, Math.round((day.totalKg / dailySeries.maxKg) * 92))) : 0;
                const isDayChanged = liveDiff?.changedDates.has(day.date);

                return (
                  <div
                    key={day.date}
                    className="flex-1 flex flex-col items-center justify-end h-full relative"
                  >
                    <div className="text-[10px] font-mono tabular-nums text-slate-300 mb-1">
                      {day.totalKg > 0 ? formatWeightDisplay(day.totalKg, false) : ''}
                    </div>
                    <div className="w-full flex items-end justify-center flex-1">
                      {day.totalKg > 0 ? (
                        <div
                          className={`chart-grow-y w-full max-w-[52px] rounded-t-md overflow-hidden flex flex-col border border-white/10 ${
                            isDayChanged ? 'live-shine-dark ring-1 ring-emerald-400' : ''
                          }`}
                          style={{ height: `${heightPct}%`, minHeight: '26px' }}
                        >
                          {day.pendKg > 0 && (
                            <div
                              className="w-full bg-amber-500 flex items-center justify-center text-[9.5px] font-black text-amber-950 font-mono"
                              style={{
                                flex: day.delKg > 0 ? `${Math.max(day.pendKg, day.totalKg * 0.3)} 1 0` : '1 1 0',
                              }}
                            >
                              {formatWeightDisplay(day.pendKg, false)}
                            </div>
                          )}
                          {day.delKg > 0 && (
                            <div
                              className="w-full bg-emerald-600 flex items-center justify-center text-[9.5px] font-bold text-white font-mono"
                              style={{
                                flex: day.pendKg > 0 ? `${Math.max(day.delKg, day.totalKg * 0.3)} 1 0` : '1 1 0',
                              }}
                            >
                              {formatWeightDisplay(day.delKg, false)}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="w-full max-w-[44px] h-1 bg-slate-800 rounded-full" />
                      )}
                    </div>
                    <span className="mt-2 text-[10.5px] font-mono text-slate-400 whitespace-nowrap">
                      {day.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Right 6 cols: Development & Customer Breakdown Donuts + Animated Bars */}
          <div className="xl:col-span-6 grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Developments */}
            <div
              className={`rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
                liveDiff?.chartsUpdated ? 'live-shine-dark' : ''
              }`}
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-800 mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Top Developments</span>
                </span>
                <span className="text-[10.5px] font-mono text-emerald-300">
                  {formatWeightDisplay(topDevelopments.total, true)}
                </span>
              </div>

              <div className="flex items-center gap-3 flex-1">
                {renderMiniDonut(topDevelopments.items, topDevelopments.total, 'DEV')}
                <div className="flex-1 min-w-0 space-y-2">
                  {topDevelopments.items.length === 0 ? (
                    <p className="text-xs text-slate-500">No delivered batches yet.</p>
                  ) : (
                    topDevelopments.items.map(it => (
                      <div key={it.label} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-mono font-bold text-slate-200 truncate pr-2">
                            {it.label}
                          </span>
                          <span className="font-mono tabular-nums text-slate-400 shrink-0">
                            {it.pct}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="chart-grow-x h-full rounded-full"
                            style={{ width: `${Math.max(4, it.pct)}%`, backgroundColor: it.color }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Customers */}
            <div
              className={`rounded-lg border border-slate-800 bg-slate-900 p-4 flex flex-col justify-between ${
                liveDiff?.chartsUpdated ? 'live-shine-dark' : ''
              }`}
            >
              <div className="flex items-center justify-between pb-2.5 border-b border-slate-800 mb-3">
                <span className="text-xs font-bold uppercase tracking-wider text-white flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-teal-400" />
                  <span>Top Customers</span>
                </span>
                <span className="text-[10.5px] font-mono text-teal-300">
                  {formatWeightDisplay(topCustomers.total, true)}
                </span>
              </div>

              <div className="flex items-center gap-3 flex-1">
                {renderMiniDonut(topCustomers.items, topCustomers.total, 'BUYERS')}
                <div className="flex-1 min-w-0 space-y-2">
                  {topCustomers.items.length === 0 ? (
                    <p className="text-xs text-slate-500">No customer deliveries yet.</p>
                  ) : (
                    topCustomers.items.map(it => (
                      <div key={it.label} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-semibold text-slate-200 truncate pr-2">
                            {it.label}
                          </span>
                          <span className="font-mono tabular-nums text-slate-400 shrink-0">
                            {it.pct}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="chart-grow-x h-full rounded-full"
                            style={{ width: `${Math.max(4, it.pct)}%`, backgroundColor: it.color }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Split Live Activity Ticker */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
          {/* Active Pending Queue */}
          <div className="xl:col-span-6 rounded-lg border border-slate-800 bg-slate-900 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Live Pending Dispatch Queue</span>
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                Showing {pendingQueue.length} of {summary.pendingBatches}
              </span>
            </div>
            <div className="divide-y divide-slate-800/80">
              {pendingQueue.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">No pending batches.</div>
              ) : (
                pendingQueue.map(rec => {
                  const isUpdated = liveDiff?.changedRecordIds.has(rec.id);
                  const g = resolveDeliveryGrade(rec);
                  return (
                    <div
                      key={rec.id}
                      className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                        isUpdated ? 'live-shine-dark bg-emerald-950/40' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-white">{rec.batch}</span>
                          <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-800 text-slate-300">
                            {g === 'Sample' ? 'Sample' : `Gr ${g}`}
                          </span>
                          <span className="font-mono text-emerald-300 truncate">{rec.development}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {rec.customerName || 'Other customer'}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span
                          className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                            rec.priority === 'High'
                              ? 'bg-rose-950 text-rose-300 border border-rose-800'
                              : rec.priority === 'Hold'
                              ? 'bg-orange-950 text-orange-300 border border-orange-800'
                              : 'bg-amber-950 text-amber-300 border border-amber-800'
                          }`}
                        >
                          {rec.priority || 'Regular'}
                        </span>
                        <span className="font-mono font-black tabular-nums text-white w-20 text-right">
                          {formatWeightDisplay(rec.kgQty, true)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Latest Completed Deliveries */}
          <div className="xl:col-span-6 rounded-lg border border-slate-800 bg-slate-900 overflow-hidden">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <span className="text-xs font-bold uppercase tracking-wider text-emerald-300 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Latest Completed Deliveries</span>
              </span>
              <span className="text-[11px] font-mono tabular-nums text-slate-400">
                Showing {recentDeliveredQueue.length} of {summary.deliveredBatches}
              </span>
            </div>
            <div className="divide-y divide-slate-800/80">
              {recentDeliveredQueue.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">No delivered batches in window.</div>
              ) : (
                recentDeliveredQueue.map(rec => {
                  const isUpdated = liveDiff?.changedRecordIds.has(rec.id);
                  return (
                    <div
                      key={rec.id}
                      className={`px-4 py-2.5 flex items-center justify-between gap-3 text-xs ${
                        isUpdated ? 'live-shine-dark bg-emerald-950/50' : ''
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-white">{rec.batch}</span>
                          <span className="font-mono text-emerald-300 truncate">{rec.development}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {rec.customerName || 'Other customer'}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="font-mono text-[10.5px] text-slate-400">
                          {(rec.deliveredAt || rec.receivedAt || '').slice(0, 16)}
                        </span>
                        <span className="font-mono font-black tabular-nums text-emerald-300 w-20 text-right">
                          {formatWeightDisplay(rec.kgQty, true)}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
