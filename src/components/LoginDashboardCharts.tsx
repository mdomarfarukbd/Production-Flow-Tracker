import React, { useState, useMemo } from 'react';
import { DeliveryRecord, DateFilter } from '../types';
import { extractRecordDate } from '../services/storage';
import { formatWeightDisplay } from './PublicDashboard';
import { isSampleDelivery } from '../services/receiveValidation';
import {
  Clock,
  TrendingUp,
  Layers,
  Building2,
  Activity,
  CheckCircle2,
  AlertCircle,
  PauseCircle,
  Package,
  Scale,
  Sparkles,
  BarChart2,
  Zap,
} from 'lucide-react';

interface LoginDashboardChartsProps {
  records: DeliveryRecord[];
  filteredRecords: DeliveryRecord[];
  dateFilter: DateFilter;
}

export const LoginDashboardCharts: React.FC<LoginDashboardChartsProps> = ({
  records,
  filteredRecords,
  dateFilter,
}) => {
  const [activeTab, setActiveTab] = useState<'all' | 'shifts' | 'developments' | 'customers' | 'speed'>('all');

  // 1. Operational Shifts / Hourly Dispatch Distribution
  const shiftAnalytics = useMemo(() => {
    let morningKg = 0, morningBatches = 0, morningRolls = 0;
    let afternoonKg = 0, afternoonBatches = 0, afternoonRolls = 0;
    let eveningKg = 0, eveningBatches = 0, eveningRolls = 0;
    let nightKg = 0, nightBatches = 0, nightRolls = 0;
    let unspecifiedKg = 0, unspecifiedBatches = 0;

    let totalDeliveredKg = 0;
    let totalDeliveredBatches = 0;

    filteredRecords.forEach(r => {
      if (r.status === 'Delivered') {
        const kg = r.kgQty || 0;
        const rolls = r.rollQty || 0;
        totalDeliveredKg += kg;
        totalDeliveredBatches += 1;

        const timeStr = (r.deliveredAt || '').split(' ')[1] || (r.deliveredAt || '').split('T')[1];
        if (timeStr) {
          const hour = parseInt(timeStr.split(':')[0], 10);
          if (!isNaN(hour)) {
            if (hour >= 6 && hour < 12) {
              morningKg += kg;
              morningBatches += 1;
              morningRolls += rolls;
            } else if (hour >= 12 && hour < 17) {
              afternoonKg += kg;
              afternoonBatches += 1;
              afternoonRolls += rolls;
            } else if (hour >= 17 && hour < 22) {
              eveningKg += kg;
              eveningBatches += 1;
              eveningRolls += rolls;
            } else {
              nightKg += kg;
              nightBatches += 1;
              nightRolls += rolls;
            }
            return;
          }
        }
        unspecifiedKg += kg;
        unspecifiedBatches += 1;
      }
    });

    const shifts = [
      {
        id: 'morning',
        label: 'Morning Shift',
        timeWindow: '06:00 – 12:00',
        kg: morningKg,
        batches: morningBatches,
        rolls: morningRolls,
        pct: totalDeliveredKg > 0 ? Math.round((morningKg / totalDeliveredKg) * 100) : 0,
        color: 'bg-emerald-600',
        border: 'border-emerald-200',
        lightBg: 'bg-emerald-50',
        textColor: 'text-emerald-900',
      },
      {
        id: 'afternoon',
        label: 'Afternoon Shift',
        timeWindow: '12:00 – 17:00',
        kg: afternoonKg,
        batches: afternoonBatches,
        rolls: afternoonRolls,
        pct: totalDeliveredKg > 0 ? Math.round((afternoonKg / totalDeliveredKg) * 100) : 0,
        color: 'bg-[#04342c]',
        border: 'border-slate-200',
        lightBg: 'bg-slate-50',
        textColor: 'text-[#04342c]',
      },
      {
        id: 'evening',
        label: 'Evening / OT Shift',
        timeWindow: '17:00 – 22:00',
        kg: eveningKg,
        batches: eveningBatches,
        rolls: eveningRolls,
        pct: totalDeliveredKg > 0 ? Math.round((eveningKg / totalDeliveredKg) * 100) : 0,
        color: 'bg-amber-600',
        border: 'border-amber-200',
        lightBg: 'bg-amber-50',
        textColor: 'text-amber-900',
      },
      {
        id: 'night',
        label: 'Night Shift',
        timeWindow: '22:00 – 06:00',
        kg: nightKg,
        batches: nightBatches,
        rolls: nightRolls,
        pct: totalDeliveredKg > 0 ? Math.round((nightKg / totalDeliveredKg) * 100) : 0,
        color: 'bg-indigo-600',
        border: 'border-indigo-200',
        lightBg: 'bg-indigo-50',
        textColor: 'text-indigo-900',
      },
    ];

    // Find peak shift
    const peakShift = [...shifts].sort((a, b) => b.kg - a.kg)[0];

    return {
      shifts,
      peakShift: peakShift && peakShift.kg > 0 ? peakShift : null,
      totalDeliveredKg,
      totalDeliveredBatches,
      unspecifiedKg,
    };
  }, [filteredRecords]);

  // 2. Development Fulfillment Matrix (Top 5 Developments: Delivered vs Pending)
  const developmentMatrix = useMemo(() => {
    const map = new Map<string, { dev: string; delKg: number; pendKg: number; delBatches: number; pendBatches: number; rolls: number }>();

    filteredRecords.forEach(r => {
      const dev = isSampleDelivery(r) ? 'Sample' : (r.development || 'UNKNOWN').trim().toUpperCase();
      if (!map.has(dev)) {
        map.set(dev, { dev, delKg: 0, pendKg: 0, delBatches: 0, pendBatches: 0, rolls: 0 });
      }
      const entry = map.get(dev)!;
      const kg = r.kgQty || 0;
      entry.rolls += r.rollQty || 0;

      if (r.status === 'Delivered') {
        entry.delKg += kg;
        entry.delBatches += 1;
      } else if (!r.isCancelled) {
        entry.pendKg += kg;
        entry.pendBatches += 1;
      }
    });

    const list = Array.from(map.values())
      .map(item => {
        const totalKg = item.delKg + item.pendKg;
        const completionPct = totalKg > 0 ? Math.round((item.delKg / totalKg) * 100) : 0;
        return {
          ...item,
          totalKg,
          completionPct,
        };
      })
      .sort((a, b) => b.totalKg - a.totalKg)
      .slice(0, 6);

    const maxKg = Math.max(...list.map(d => d.totalKg), 1);

    return { list, maxKg };
  }, [filteredRecords]);

  // 3. Customer Delivery & Pending Backlog Pipeline (Top 5 Customers)
  const customerPipeline = useMemo(() => {
    const map = new Map<string, { name: string; delKg: number; pendKg: number; delBatches: number; pendBatches: number }>();

    filteredRecords.forEach(r => {
      const name = (r.customerName || 'Other Customer').trim();
      const lower = name.toLowerCase();
      const cleanName = !name || lower === 'unknown' || lower === 'n/a' ? 'Other Customer' : name;

      if (!map.has(cleanName)) {
        map.set(cleanName, { name: cleanName, delKg: 0, pendKg: 0, delBatches: 0, pendBatches: 0 });
      }
      const entry = map.get(cleanName)!;
      const kg = r.kgQty || 0;

      if (r.status === 'Delivered') {
        entry.delKg += kg;
        entry.delBatches += 1;
      } else if (!r.isCancelled) {
        entry.pendKg += kg;
        entry.pendBatches += 1;
      }
    });

    const list = Array.from(map.values())
      .map(item => {
        const totalKg = item.delKg + item.pendKg;
        const fulfillmentPct = totalKg > 0 ? Math.round((item.delKg / totalKg) * 100) : 0;
        return {
          ...item,
          totalKg,
          fulfillmentPct,
        };
      })
      .sort((a, b) => b.totalKg - a.totalKg)
      .slice(0, 6);

    const maxKg = Math.max(...list.map(c => c.totalKg), 1);

    return { list, maxKg };
  }, [filteredRecords]);

  // 4. Fulfillment Velocity & Turnaround Speed (Same-day dispatch, 1-day, 2+ days)
  const turnaroundSpeed = useMemo(() => {
    let sameDayCount = 0;
    let sameDayKg = 0;
    let oneDayCount = 0;
    let oneDayKg = 0;
    let olderCount = 0;
    let olderKg = 0;
    let totalDelivered = 0;

    filteredRecords.forEach(r => {
      if (r.status === 'Delivered') {
        totalDelivered++;
        const recDate = extractRecordDate(r.receivedAt || r.createdAt);
        const delDate = extractRecordDate(r.deliveredAt || '');
        const kg = r.kgQty || 0;

        if (recDate && delDate) {
          if (recDate === delDate) {
            sameDayCount++;
            sameDayKg += kg;
          } else {
            const d1 = new Date(recDate).getTime();
            const d2 = new Date(delDate).getTime();
            const diffDays = Math.round((d2 - d1) / (1000 * 60 * 60 * 24));
            if (diffDays <= 1) {
              oneDayCount++;
              oneDayKg += kg;
            } else {
              olderCount++;
              olderKg += kg;
            }
          }
        } else {
          sameDayCount++;
          sameDayKg += kg;
        }
      }
    });

    const sameDayPct = totalDelivered > 0 ? Math.round((sameDayCount / totalDelivered) * 100) : 0;
    const oneDayPct = totalDelivered > 0 ? Math.round((oneDayCount / totalDelivered) * 100) : 0;
    const olderPct = totalDelivered > 0 ? Math.round((olderCount / totalDelivered) * 100) : 0;

    return {
      sameDayCount,
      sameDayKg,
      sameDayPct,
      oneDayCount,
      oneDayKg,
      oneDayPct,
      olderCount,
      olderKg,
      olderPct,
      totalDelivered,
    };
  }, [filteredRecords]);

  // 5. Roll & Batch Weight Metrics
  const rollAndWeightMetrics = useMemo(() => {
    let totalKg = 0;
    let totalRolls = 0;
    let totalBatches = filteredRecords.length;

    filteredRecords.forEach(r => {
      totalKg += r.kgQty || 0;
      totalRolls += r.rollQty || 0;
    });

    const avgBatchKg = totalBatches > 0 ? Math.round(totalKg / totalBatches) : 0;
    const avgRollKg = totalRolls > 0 ? (totalKg / totalRolls).toFixed(1) : '0';
    const avgRollsPerBatch = totalBatches > 0 ? (totalRolls / totalBatches).toFixed(1) : '0';

    return { totalKg, totalRolls, totalBatches, avgBatchKg, avgRollKg, avgRollsPerBatch };
  }, [filteredRecords]);

  return (
    <div className="space-y-4">
      {/* Category Navigation Pills */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-1 border-b border-slate-200">
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-0.5">
          <span className="text-[11px] font-bold text-[#04342c] uppercase tracking-wider mr-1 flex items-center gap-1">
            <BarChart2 className="w-3.5 h-3.5 text-[#04342c]" />
            <span>Executive Analytics:</span>
          </span>
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
              activeTab === 'all'
                ? 'bg-[#04342c] text-white shadow-2xs'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
            }`}
          >
            All Charts
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('shifts')}
            className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
              activeTab === 'shifts'
                ? 'bg-[#04342c] text-white shadow-2xs'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
            }`}
          >
            Dispatch Shifts
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('developments')}
            className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
              activeTab === 'developments'
                ? 'bg-[#04342c] text-white shadow-2xs'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
            }`}
          >
            Development Matrix
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('customers')}
            className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
              activeTab === 'customers'
                ? 'bg-[#04342c] text-white shadow-2xs'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
            }`}
          >
            Customer Pipeline
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('speed')}
            className={`px-2.5 py-1 rounded text-[11px] font-bold cursor-pointer transition-colors ${
              activeTab === 'speed'
                ? 'bg-[#04342c] text-white shadow-2xs'
                : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
            }`}
          >
            Turnaround Speed
          </button>
        </div>

        {/* Quick Batch Efficiency KPI Pills */}
        <div className="flex items-center gap-2 text-[11px] font-mono shrink-0">
          <span className="bg-white border border-slate-200 px-2.5 py-0.5 rounded text-slate-700 shadow-2xs">
            Avg Batch: <strong className="text-[#04342c]">{formatWeightDisplay(rollAndWeightMetrics.avgBatchKg, true)}</strong>
          </span>
          <span className="bg-white border border-slate-200 px-2.5 py-0.5 rounded text-slate-700 shadow-2xs">
            Avg Roll: <strong className="text-[#04342c]">{rollAndWeightMetrics.avgRollKg} KG</strong>
          </span>
        </div>
      </div>

      {/* Grid of New Advanced Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* CHART 1: Operational Shift & Dispatch Windows */}
        {(activeTab === 'all' || activeTab === 'shifts') && (
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#04342c]" />
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    Hourly Dispatch Velocity (Shift Windows)
                  </h3>
                </div>
                {shiftAnalytics.peakShift && (
                  <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 flex items-center gap-1">
                    <Zap className="w-3 h-3 text-amber-500 fill-amber-500" />
                    <span>Peak: {shiftAnalytics.peakShift.label}</span>
                  </span>
                )}
              </div>

              <div className="space-y-3">
                {shiftAnalytics.shifts.map(shift => (
                  <div key={shift.id} className="group">
                    <div className="flex items-center justify-between text-xs mb-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className={`w-2 h-2 rounded-full ${shift.color}`} />
                        <span className="font-bold text-slate-800 truncate">{shift.label}</span>
                        <span className="text-[10px] text-slate-400 font-mono">({shift.timeWindow})</span>
                      </div>
                      <div className="flex items-center gap-2 font-mono font-bold text-xs shrink-0">
                        <span className="text-slate-500 text-[11px]">{shift.batches} {shift.batches === 1 ? 'batch' : 'batches'}</span>
                        <span className="text-slate-900">{formatWeightDisplay(shift.kg, true)}</span>
                        <span className="text-[#04342c] bg-emerald-50 px-1.5 py-0.2 rounded text-[10.5px]">
                          {shift.pct}%
                        </span>
                      </div>
                    </div>
                    {/* Progress Bar */}
                    <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                      <div
                        className={`chart-grow-x ${shift.color} h-full rounded-full transition-all duration-300`}
                        style={{ width: `${Math.max(shift.pct > 0 ? 3 : 0, shift.pct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Total shift deliveries: <strong>{shiftAnalytics.totalDeliveredBatches} {shiftAnalytics.totalDeliveredBatches === 1 ? 'batch' : 'batches'}</strong></span>
              <span className="font-mono font-bold text-[#04342c]">
                {formatWeightDisplay(shiftAnalytics.totalDeliveredKg, true)} Dispatched
              </span>
            </div>
          </div>
        )}

        {/* CHART 2: Development Fulfillment & Backlog Matrix */}
        {(activeTab === 'all' || activeTab === 'developments') && (
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <Layers className="w-4 h-4 text-[#04342c]" />
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    Top Developments (Delivered vs Pending)
                  </h3>
                </div>
                <div className="flex items-center gap-2 text-[10px] font-semibold text-slate-600">
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-[#04342c]" /> Delivered
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2 h-2 rounded-xs bg-amber-500" /> Pending
                  </span>
                </div>
              </div>

              <div className="space-y-3">
                {developmentMatrix.list.map(item => {
                  const delWidthPct = item.totalKg > 0 ? Math.round((item.delKg / developmentMatrix.maxKg) * 100) : 0;
                  const pendWidthPct = item.totalKg > 0 ? Math.round((item.pendKg / developmentMatrix.maxKg) * 100) : 0;

                  return (
                    <div key={item.dev} className="group">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-mono font-bold text-slate-900 truncate">{item.dev}</span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            ({item.delBatches + item.pendBatches} {item.delBatches + item.pendBatches === 1 ? 'batch' : 'batches'} · {item.rolls} rolls)
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs shrink-0">
                          <span className="font-bold text-[#04342c]">
                            {formatWeightDisplay(item.delKg, true)}
                          </span>
                          {item.pendKg > 0 && (
                            <span className="font-semibold text-amber-700 text-[10.5px]">
                              +{formatWeightDisplay(item.pendKg, true)} pend
                            </span>
                          )}
                          <span className="font-bold text-[10.5px] px-1.5 py-0.2 rounded bg-slate-100 text-slate-700 border border-slate-200">
                            {item.completionPct}%
                          </span>
                        </div>
                      </div>

                      {/* Stacked Comparative Bar */}
                      <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden flex border border-slate-200">
                        <div
                          className="chart-grow-x bg-[#04342c] h-full transition-all duration-300"
                          style={{ width: `${delWidthPct}%` }}
                          title={`Delivered: ${formatWeightDisplay(item.delKg, true)}`}
                        />
                        <div
                          className="chart-grow-x bg-amber-500 h-full transition-all duration-300"
                          style={{ width: `${pendWidthPct}%` }}
                          title={`Pending: ${formatWeightDisplay(item.pendKg, true)}`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Top {developmentMatrix.list.length} fabric styles</span>
              <span className="text-slate-600">Normalized to peak development capacity</span>
            </div>
          </div>
        )}

        {/* CHART 3: Customer Delivery & Backlog Pipeline */}
        {(activeTab === 'all' || activeTab === 'customers') && (
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#04342c]" />
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    Customer Delivery & Backlog Pipeline
                  </h3>
                </div>
                <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                  Top Buyers
                </span>
              </div>

              <div className="space-y-3">
                {customerPipeline.list.map(cust => {
                  const delPct = cust.totalKg > 0 ? Math.round((cust.delKg / cust.totalKg) * 100) : 0;

                  return (
                    <div key={cust.name} className="group">
                      <div className="flex items-center justify-between text-xs mb-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-bold text-slate-800 truncate">{cust.name}</span>
                          <span className="text-[10px] text-slate-400 font-mono">
                            ({cust.delBatches} del · {cust.pendBatches} pend)
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 font-mono text-xs shrink-0">
                          <span className="font-bold text-[#04342c]">
                            {formatWeightDisplay(cust.delKg, true)}
                          </span>
                          <span className="text-slate-400">/</span>
                          <span className="text-slate-600">
                            {formatWeightDisplay(cust.totalKg, true)}
                          </span>
                          <span
                            className={`font-bold text-[10.5px] px-1.5 py-0.2 rounded border ${
                              delPct >= 80
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : delPct >= 40
                                ? 'bg-amber-50 text-amber-800 border-amber-200'
                                : 'bg-rose-50 text-rose-800 border-rose-200'
                            }`}
                          >
                            {delPct}%
                          </span>
                        </div>
                      </div>

                      {/* Progress Bar */}
                      <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden flex border border-slate-200">
                        <div
                          className="chart-grow-x bg-[#04342c] h-full transition-all duration-300"
                          style={{ width: `${delPct}%` }}
                        />
                        {cust.pendKg > 0 && (
                          <div
                            className="chart-grow-x bg-amber-400 h-full transition-all duration-300"
                            style={{ width: `${100 - delPct}%` }}
                          />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Backlog monitoring for key client accounts</span>
              <span className="font-mono font-bold text-slate-700">
                {customerPipeline.list.reduce((acc, c) => acc + c.delKg, 0).toLocaleString()} KG Fulfilled
              </span>
            </div>
          </div>
        )}

        {/* CHART 4: Fulfillment Speed & Turnaround Health */}
        {(activeTab === 'all' || activeTab === 'speed') && (
          <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-3">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-[#04342c]" />
                  <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                    Turnaround Speed & Fulfillment Health
                  </h3>
                </div>
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  {turnaroundSpeed.sameDayPct}% Same-Day Rate
                </span>
              </div>

              <div className="space-y-3.5">
                {/* Same Day Delivery */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-bold text-emerald-800 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      Same-Day Fast Dispatch ({turnaroundSpeed.sameDayCount} Batches)
                    </span>
                    <span className="font-mono font-bold text-slate-800">
                      {formatWeightDisplay(turnaroundSpeed.sameDayKg, true)} ({turnaroundSpeed.sameDayPct}%)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                    <div
                      className="chart-grow-x bg-emerald-600 h-full rounded-full transition-all duration-300"
                      style={{ width: `${turnaroundSpeed.sameDayPct}%` }}
                    />
                  </div>
                </div>

                {/* 1-Day Turnaround */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-bold text-blue-900 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-blue-600" />
                      Next-Day Fulfillment ({turnaroundSpeed.oneDayCount} Batches)
                    </span>
                    <span className="font-mono font-bold text-slate-800">
                      {formatWeightDisplay(turnaroundSpeed.oneDayKg, true)} ({turnaroundSpeed.oneDayPct}%)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                    <div
                      className="chart-grow-x bg-blue-600 h-full rounded-full transition-all duration-300"
                      style={{ width: `${turnaroundSpeed.oneDayPct}%` }}
                    />
                  </div>
                </div>

                {/* 2+ Days Aging Backlog */}
                <div>
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-bold text-amber-900 flex items-center gap-1.5">
                      <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                      Extended Turnaround / 2+ Days ({turnaroundSpeed.olderCount} Batches)
                    </span>
                    <span className="font-mono font-bold text-slate-800">
                      {formatWeightDisplay(turnaroundSpeed.olderKg, true)} ({turnaroundSpeed.olderPct}%)
                    </span>
                  </div>
                  <div className="w-full bg-slate-100 rounded-full h-2.5 overflow-hidden border border-slate-200">
                    <div
                      className="chart-grow-x bg-amber-500 h-full rounded-full transition-all duration-300"
                      style={{ width: `${turnaroundSpeed.olderPct}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
              <span>Operational throughput benchmark</span>
              <span className="font-mono font-bold text-[#04342c]">
                {turnaroundSpeed.totalDelivered} Total Batches Delivered
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
