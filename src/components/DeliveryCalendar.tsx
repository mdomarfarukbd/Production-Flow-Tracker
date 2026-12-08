import React, { useState, useMemo } from 'react';
import { DeliveryRecord } from '../types';
import { extractRecordDate } from '../services/storage';
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  XCircle,
  CheckCircle2,
  Package,
  Scale,
  Layers,
  Edit3,
  Plus,
  Trash2,
  CalendarCheck2,
  X,
  Tag,
} from 'lucide-react';

interface DeliveryCalendarProps {
  records: DeliveryRecord[];
  selectedDate: string | null;
  onSelectDate: (date: string | null) => void;
  holidays?: Record<string, string>;
  onUpdateHoliday?: (date: string, comment: string | null) => void;
  isAdmin?: boolean;
}

const HOLIDAY_PRESETS = [
  'Weekly Holiday',
  'Eid-ul-Fitr',
  'Eid-ul-Adha',
  'Victory Day',
  'Independence Day',
  'May Day',
  'Durga Puja',
  'Factory Maintenance',
  'Govt Holiday',
];

export const DeliveryCalendar: React.FC<DeliveryCalendarProps> = ({
  records,
  selectedDate,
  onSelectDate,
  holidays = {},
  onUpdateHoliday,
  isAdmin = false,
}) => {
  // Current displayed month & year
  const [currentMonthDate, setCurrentMonthDate] = useState<Date>(() => {
    return new Date();
  });

  // Quick holiday modal state for admin
  const [isHolidayModalOpen, setIsHolidayModalOpen] = useState(false);
  const [modalHolidayDate, setModalHolidayDate] = useState('');
  const [modalHolidayComment, setModalHolidayComment] = useState('');

  const handleOpenHolidayModal = (targetDate: string, initialComment: string = '') => {
    setModalHolidayDate(targetDate);
    setModalHolidayComment(initialComment || holidays?.[targetDate] || '');
    setIsHolidayModalOpen(true);
  };

  const handleSaveModalHoliday = () => {
    if (!modalHolidayDate) return;
    if (onUpdateHoliday) {
      onUpdateHoliday(modalHolidayDate, modalHolidayComment.trim() || null);
    }
    setIsHolidayModalOpen(false);
  };

  const handleDeleteModalHoliday = () => {
    if (!modalHolidayDate) return;
    if (onUpdateHoliday) {
      onUpdateHoliday(modalHolidayDate, null);
    }
    setIsHolidayModalOpen(false);
  };

  const year = currentMonthDate.getFullYear();
  const month = currentMonthDate.getMonth();

  // Aggregate daily delivery metrics (KG and Batches only - rolls intentionally excluded)
  const dailyMetrics = useMemo(() => {
    const map: Record<string, { kg: number; batches: number; developments: Record<string, number> }> = {};

    records
      .filter(r => r.status === 'Delivered')
      .forEach(r => {
        const d = extractRecordDate(r.deliveredAt || r.receivedAt || r.createdAt);
        if (d) {
          if (!map[d]) {
            map[d] = { kg: 0, batches: 0, developments: {} };
          }
          map[d].kg += r.kgQty || 0;
          map[d].batches += 1;
          const dev = (r.development || 'UNKNOWN').trim().toUpperCase();
          map[d].developments[dev] = (map[d].developments[dev] || 0) + (r.kgQty || 0);
        }
      });

    return map;
  }, [records]);

  // Max delivery volume for intensity scaling
  const maxDayKg = useMemo(() => {
    const values = Object.values(dailyMetrics).map(v => v.kg);
    return values.length > 0 ? Math.max(...values, 100) : 500;
  }, [dailyMetrics]);

  // Navigation
  const handlePrevMonth = () => {
    setCurrentMonthDate(new Date(year, month - 1, 1));
  };

  const handleNextMonth = () => {
    setCurrentMonthDate(new Date(year, month + 1, 1));
  };

  const handleCurrentMonth = () => {
    setCurrentMonthDate(new Date());
  };

  // Month grid calculation
  const monthName = currentMonthDate.toLocaleString('default', { month: 'long', year: 'numeric' });
  const firstDayOfWeek = new Date(year, month, 1).getDay(); // 0 is Sunday
  const daysInMonth = new Date(year, month + 1, 0).getDate();

  // Helper for formatting integer weight with thousand separator comma (no 'k' notation)
  const formatIntegerWeight = (kg: number): string => {
    if (!kg || kg <= 0) return '0 KG';
    return `${Math.round(kg).toLocaleString('en-US')} KG`;
  };

  // Aggregated metrics for current selected/displayed month
  const thisMonthStats = useMemo(() => {
    let totalKg = 0;
    let totalBatches = 0;
    let activeDays = 0;
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${prefix}-${String(d).padStart(2, '0')}`;
      const metric = dailyMetrics[dateStr];
      if (metric && metric.kg > 0) {
        totalKg += metric.kg;
        totalBatches += metric.batches;
        activeDays++;
      }
    }

    const avgKg = activeDays > 0 ? Math.round(totalKg / activeDays) : 0;
    return {
      totalKg,
      totalBatches,
      activeDays,
      avgKg,
    };
  }, [dailyMetrics, year, month, daysInMonth]);

  // Build calendar matrix
  const daysArray: (number | null)[] = [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    daysArray.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    daysArray.push(d);
  }

  // Holidays in currently displayed month
  const thisMonthHolidays = useMemo(() => {
    if (!holidays) return [];
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    return Object.entries(holidays)
      .filter(([date, comment]) => date.startsWith(prefix) && Boolean(comment && comment.trim()))
      .map(([date, comment]) => ({ date, comment }));
  }, [holidays, year, month]);

  // Get intensity color based on delivery volume
  const getIntensityClass = (kg: number, isHoliday?: boolean) => {
    if (kg <= 0) {
      if (isHoliday) {
        return 'bg-gradient-to-b from-amber-50 to-orange-50/50 text-amber-950 border-amber-300 hover:bg-amber-100/70 hover:border-amber-400 shadow-2xs';
      }
      return 'bg-slate-50 text-slate-400 hover:bg-slate-100';
    }
    const ratio = kg / maxDayKg;
    const holidayRing = isHoliday ? ' ring-2 ring-amber-400 ring-offset-1' : '';
    if (ratio < 0.25) return `bg-[#04342c]/15 text-[#04342c] font-semibold hover:bg-[#04342c]/25${holidayRing}`;
    if (ratio < 0.55) return `bg-[#04342c]/40 text-white font-semibold hover:bg-[#04342c]/50${holidayRing}`;
    if (ratio < 0.8) return `bg-[#04342c]/75 text-white font-bold hover:bg-[#04342c]/85${holidayRing}`;
    return `bg-[#04342c] text-white font-bold hover:bg-[#032620] ring-1 ring-[#04342c]${holidayRing}`;
  };

  const todayStr = new Date().toISOString().split('T')[0];

  // Full date formatter helper: dd-mmmm-yyyy (e.g. 02-November-2026)
  const formatFullDate = (dateStr: string): string => {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const y = parts[0];
    const m = parseInt(parts[1], 10) - 1;
    const d = parts[2].padStart(2, '0');
    const monthNames = [
      'January', 'February', 'March', 'April', 'May', 'June',
      'July', 'August', 'September', 'October', 'November', 'December',
    ];
    return `${d}-${monthNames[m] || parts[1]}-${y}`;
  };

  // Detailed day summary grouping Development & Customer
  const daySummaryData = useMemo(() => {
    if (!selectedDate) return null;

    const map: Record<
      string,
      {
        development: string;
        customer: string;
        prevPendingKg: number;
        receivedKg: number;
        deliveredKg: number;
      }
    > = {};

    records.forEach(r => {
      // Ignore batches cancelled before selectedDate
      if (r.isCancelled) {
        const cancelDate = extractRecordDate(r.cancelledAt);
        if (cancelDate && cancelDate < selectedDate) return;
      }

      const dev = (r.development || 'UNKNOWN').trim().toUpperCase();
      const cust = (r.customerName || 'Other customer').trim();
      const key = `${dev}|||${cust}`;
      const kg = r.kgQty || 0;

      const recDate = extractRecordDate(r.receivedAt || r.createdAt);
      const delDate = extractRecordDate(r.deliveredAt || '');

      if (!map[key]) {
        map[key] = {
          development: dev,
          customer: cust,
          prevPendingKg: 0,
          receivedKg: 0,
          deliveredKg: 0,
        };
      }

      // 1. Previous days pending: received prior to selectedDate and was not delivered before selectedDate
      if (recDate && recDate < selectedDate) {
        const wasDeliveredBefore = r.status === 'Delivered' && delDate && delDate < selectedDate;
        if (!wasDeliveredBefore) {
          map[key].prevPendingKg += kg;
        }
      }

      // 2. That day received: received on selectedDate
      if (recDate === selectedDate) {
        map[key].receivedKg += kg;
      }

      // 3. That day delivered: status Delivered on selectedDate
      if (r.status === 'Delivered' && delDate === selectedDate) {
        map[key].deliveredKg += kg;
      }
    });

    const rows = Object.values(map)
      .filter(item => item.prevPendingKg > 0 || item.receivedKg > 0 || item.deliveredKg > 0)
      .map(item => {
        const availableKg = item.prevPendingKg + item.receivedKg;
        let completionPct = 0;
        if (availableKg > 0) {
          completionPct = Math.min(100, Math.round((item.deliveredKg / availableKg) * 100));
        } else if (item.deliveredKg > 0) {
          completionPct = 100;
        }
        return {
          ...item,
          prevPendingKg: Math.round(item.prevPendingKg),
          receivedKg: Math.round(item.receivedKg),
          deliveredKg: Math.round(item.deliveredKg),
          availableKg: Math.round(availableKg),
          completionPct,
        };
      })
      .sort((a, b) => b.deliveredKg - a.deliveredKg || b.receivedKg - a.receivedKg);

    const totalPrevPendingKg = rows.reduce((sum, r) => sum + r.prevPendingKg, 0);
    const totalReceivedKg = rows.reduce((sum, r) => sum + r.receivedKg, 0);
    const totalDeliveredKg = rows.reduce((sum, r) => sum + r.deliveredKg, 0);
    const totalAvailableKg = totalPrevPendingKg + totalReceivedKg;
    const overallCompletionPct =
      totalAvailableKg > 0
        ? Math.min(100, Math.round((totalDeliveredKg / totalAvailableKg) * 100))
        : totalDeliveredKg > 0
        ? 100
        : 0;

    return {
      rows,
      totalPrevPendingKg,
      totalReceivedKg,
      totalDeliveredKg,
      totalAvailableKg,
      overallCompletionPct,
    };
  }, [records, selectedDate]);

  // Selected date statistics
  const selectedDayMetric = selectedDate ? dailyMetrics[selectedDate] : null;

  return (
    <div className="bg-white rounded-lg border border-slate-200 p-4 shadow-2xs space-y-3.5">
      {/* Calendar Header with prominent Date Filter indication */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-200 gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <CalendarIcon className="w-4 h-4 text-[#04342c]" />
            <h2 className="text-xs sm:text-sm font-bold text-[#04342c] uppercase tracking-wider">
              Delivery Activity Calendar
            </h2>
          </div>

          {/* Date Filter Indication in the Heading Section */}
          {selectedDate ? (
            <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-600 text-white text-xs font-bold shadow-xs animate-in fade-in duration-150">
              <span className="w-2 h-2 rounded-full bg-white animate-ping" />
              <span>Filtered Date: {selectedDate}</span>
              <button
                type="button"
                onClick={() => onSelectDate(null)}
                className="ml-1 text-white hover:text-emerald-200 font-extrabold cursor-pointer"
                title="Clear date filter"
              >
                ✕ Clear
              </button>
            </div>
          ) : (
            <span className="text-[11px] font-semibold text-slate-500 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
              Click any day to filter & inspect statistics
            </span>
          )}
        </div>

        {/* Month Navigation, Holidays & Stats */}
        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          {/* This Month Average Badge */}
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 text-[#04342c] border border-emerald-200/80 rounded-md text-xs font-semibold shadow-2xs">
            <span className="text-slate-500 font-medium text-[11px]">Month Avg:</span>
            <span className="font-bold text-[#04342c]">
              {formatIntegerWeight(thisMonthStats.avgKg)}
              <span className="text-[10px] font-medium text-slate-500 ml-0.5">/ day</span>
            </span>
          </div>

          {/* This Month Holidays Badge */}
          {thisMonthHolidays.length > 0 && (
            <div
              className="flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 text-amber-900 border border-amber-300 rounded-md text-xs font-bold shadow-2xs"
              title={thisMonthHolidays.map(h => `${h.date}: ${h.comment}`).join('\n')}
            >
              <span className="text-sm">🏖️</span>
              <span>
                {thisMonthHolidays.length} {thisMonthHolidays.length === 1 ? 'Holiday' : 'Holidays'}
              </span>
            </div>
          )}

          {/* Admin Add Holiday Comment Button */}
          {isAdmin && onUpdateHoliday && (
            <button
              type="button"
              onClick={() => handleOpenHolidayModal(selectedDate || todayStr, holidays?.[selectedDate || todayStr] || '')}
              className="flex items-center gap-1 text-xs bg-amber-500 hover:bg-amber-600 text-white font-bold px-2.5 py-1 rounded transition-colors shadow-2xs cursor-pointer"
              title="Add or update a short comment on holiday"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Holiday Note</span>
            </button>
          )}

          {selectedDate && (
            <button
              onClick={() => onSelectDate(null)}
              className="flex items-center gap-1 text-xs bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300 px-2 py-1 rounded font-bold transition-colors cursor-pointer"
            >
              <span>Reset Filter</span>
              <XCircle className="w-3.5 h-3.5 text-slate-500" />
            </button>
          )}

          <div className="flex items-center border border-slate-200 rounded-md bg-slate-50 overflow-hidden text-xs">
            <button
              onClick={handlePrevMonth}
              className="p-1.5 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
              title="Previous Month"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              onClick={handleCurrentMonth}
              className="px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
            >
              {monthName}
            </button>
            <button
              onClick={handleNextMonth}
              className="p-1.5 hover:bg-slate-200 text-slate-600 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Days of Week Header */}
      <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold text-slate-400 uppercase tracking-wider">
        <div>Sun</div>
        <div>Mon</div>
        <div>Tue</div>
        <div>Wed</div>
        <div>Thu</div>
        <div>Fri</div>
        <div>Sat</div>
      </div>

      {/* Calendar Days Matrix */}
      <div className="grid grid-cols-7 gap-1.5">
        {daysArray.map((dayNum, idx) => {
          if (dayNum === null) {
            return <div key={`empty-${idx}`} className="h-16 sm:h-20 rounded-md bg-transparent" />;
          }

          const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;
          const metric = dailyMetrics[dateStr] || { kg: 0, batches: 0, developments: {} };
          const isSelected = selectedDate === dateStr;
          const isToday = dateStr === todayStr;
          const holidayComment = holidays?.[dateStr];
          const isHoliday = Boolean(holidayComment && holidayComment.trim());

          return (
            <div
              key={dateStr}
              onClick={() => onSelectDate(isSelected ? null : dateStr)}
              className={`h-16 sm:h-20 p-1 sm:p-1.5 rounded-md border flex flex-col justify-between transition-all cursor-pointer relative group ${
                isSelected
                  ? 'border-2 border-[#04342c] ring-3 ring-emerald-400 shadow-md scale-[1.02] z-10'
                  : isToday
                  ? 'border-emerald-500'
                  : isHoliday && metric.kg <= 0
                  ? 'border-amber-300'
                  : 'border-slate-200'
              } ${getIntensityClass(metric.kg, isHoliday)}`}
            >
              {/* Day Number and Today/Holiday indicator */}
              <div className="flex items-center justify-between text-[10px] sm:text-xs leading-none">
                <span className={`font-bold flex items-center gap-0.5 ${isToday ? 'underline decoration-2 font-black' : ''}`}>
                  {dayNum}
                  {isHoliday && (
                    <span className="text-[10px] leading-none text-amber-700" title={`Holiday: ${holidayComment}`}>
                      🏖️
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-1">
                  {isHoliday && !isSelected && (
                    <span className="text-[7.5px] font-black uppercase tracking-tight text-amber-900 bg-amber-200/90 px-1 py-0.2 rounded leading-none shadow-2xs">
                      OFF
                    </span>
                  )}
                  {isSelected && (
                    <span className="w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-white" />
                  )}
                  {isAdmin && onUpdateHoliday && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleOpenHolidayModal(dateStr, holidayComment || '');
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 hover:bg-black/10 rounded transition-opacity text-slate-600 hover:text-slate-900"
                      title={isHoliday ? `Edit holiday: "${holidayComment}"` : `Add holiday comment for ${dateStr}`}
                    >
                      <Edit3 className="w-2.5 h-2.5 text-amber-800" />
                    </button>
                  )}
                </div>
              </div>

              {/* CENTER: Full KG or Holiday Short Comment */}
              <div className="flex-1 flex flex-col items-center justify-center my-0.5 px-0.5 w-full overflow-hidden">
                {isHoliday && metric.kg <= 0 ? (
                  <div className="flex flex-col items-center justify-center text-center w-full px-0.5">
                    <span
                      className="text-[9px] sm:text-[10px] font-black text-amber-900 bg-amber-200/90 border border-amber-300 rounded px-1.5 py-0.5 leading-tight truncate max-w-full shadow-2xs"
                      title={holidayComment}
                    >
                      {holidayComment}
                    </span>
                    <span className="text-[7.5px] sm:text-[8px] font-bold text-amber-700/80 uppercase tracking-wider mt-0.5 leading-none">
                      Holiday
                    </span>
                  </div>
                ) : (
                  <>
                    {metric.kg > 0 ? (
                      <div className="text-[11px] sm:text-xs font-black font-mono tracking-tight text-center leading-tight">
                        {Math.round(metric.kg).toLocaleString('en-US')} KG
                      </div>
                    ) : (
                      <div className="text-[10px] text-slate-300 font-mono text-center">-</div>
                    )}

                    {isHoliday && (
                      <span
                        className="mt-0.5 inline-block text-[8px] sm:text-[8.5px] font-black text-amber-900 bg-amber-200/95 border border-amber-300 rounded px-1 py-0.2 leading-tight truncate max-w-full shadow-2xs"
                        title={holidayComment}
                      >
                        🏖️ {holidayComment}
                      </span>
                    )}

                    {metric.batches > 0 && !isHoliday && (
                      <div className="text-[8.5px] sm:text-[9.5px] font-semibold text-center opacity-85 mt-0.5 leading-none">
                        {metric.batches} {metric.batches === 1 ? 'batch' : 'batches'}
                      </div>
                    )}
                  </>
                )}
              </div>

              {/* Hover Tooltip */}
              <div className="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 hidden group-hover:flex flex-col items-center z-40 pointer-events-none">
                <div className="bg-slate-900 text-white text-[11px] rounded px-2.5 py-1.5 shadow-xl whitespace-nowrap">
                  <div className="font-bold text-emerald-300">{dateStr}</div>
                  {isHoliday && (
                    <div className="text-amber-300 font-extrabold flex items-center gap-1 my-0.5 text-xs">
                      <span>🏖️ Holiday:</span>
                      <span className="text-white underline">{holidayComment}</span>
                    </div>
                  )}
                  {metric.kg > 0 ? (
                    <div>
                      {Math.round(metric.kg).toLocaleString('en-US')} KG · {metric.batches} Batches
                    </div>
                  ) : (
                    <div className="text-slate-300 italic">{isHoliday ? 'Holiday (No deliveries)' : 'No delivery recorded on this date'}</div>
                  )}
                </div>
                <div className="w-2 h-2 bg-slate-900 transform rotate-45 -mt-1" />
              </div>
            </div>
          );
        })}
      </div>

      {/* Optimized Selected Day Delivery Summary Panel */}
      {selectedDate && daySummaryData && (
        <div className="p-4 rounded-xl border-2 border-emerald-300 bg-emerald-50/70 text-slate-800 shadow-xs animate-in fade-in slide-in-from-top-1 duration-200 space-y-3.5">
          {/* Header with full date formatted as dd-mmmm-yyyy */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2.5 border-b border-emerald-200/90 gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="font-black text-xs sm:text-sm uppercase tracking-wider text-emerald-950">
                Daily Delivery Summary · {formatFullDate(selectedDate)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => onSelectDate(null)}
              className="text-xs font-bold text-emerald-800 hover:text-emerald-950 underline self-start sm:self-auto cursor-pointer flex items-center gap-1"
            >
              ✕ Clear Date Filter
            </button>
          </div>

          {/* Holiday Banner if selected date is holiday, or Admin Add Holiday Note button */}
          {(() => {
            const selectedDateHoliday = holidays?.[selectedDate];
            if (selectedDateHoliday) {
              return (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between p-3 rounded-lg bg-gradient-to-r from-amber-100 to-amber-50 border border-amber-300 text-amber-950 shadow-2xs gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="text-2xl">🏖️</span>
                    <div>
                      <div className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                        Official Holiday Note
                      </div>
                      <div className="text-sm sm:text-base font-black text-amber-950">
                        {selectedDateHoliday}
                      </div>
                    </div>
                  </div>
                  {isAdmin && onUpdateHoliday && (
                    <button
                      type="button"
                      onClick={() => handleOpenHolidayModal(selectedDate, selectedDateHoliday)}
                      className="self-start sm:self-auto px-3 py-1.5 text-xs font-bold bg-amber-200 hover:bg-amber-300 text-amber-950 border border-amber-400 rounded-md transition-colors cursor-pointer flex items-center gap-1 shadow-2xs"
                    >
                      <Edit3 className="w-3.5 h-3.5 text-amber-800" />
                      <span>Edit Holiday Note</span>
                    </button>
                  )}
                </div>
              );
            }
            if (isAdmin && onUpdateHoliday) {
              return (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => handleOpenHolidayModal(selectedDate, '')}
                    className="text-xs font-bold text-amber-900 hover:text-amber-950 bg-amber-100/80 hover:bg-amber-200 border border-amber-300 rounded px-3 py-1 transition-colors cursor-pointer flex items-center gap-1.5 shadow-2xs"
                  >
                    <span>🏖️ Mark {selectedDate} as Holiday</span>
                  </button>
                </div>
              );
            }
            return null;
          })()}

          {/* Prominent Total Metric Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            {/* Total Delivered KG */}
            <div className="bg-white p-3 rounded-lg border border-emerald-200 shadow-2xs">
              <div className="text-[10.5px] font-bold text-emerald-900 uppercase tracking-wider">
                Total Delivered KG Qty
              </div>
              <div className="text-xl sm:text-2xl font-black text-[#04342c] font-mono mt-1">
                {formatIntegerWeight(daySummaryData.totalDeliveredKg)}
              </div>
            </div>

            {/* That Day Receive KG */}
            <div className="bg-white p-3 rounded-lg border border-blue-200 shadow-2xs">
              <div className="text-[10.5px] font-bold text-blue-900 uppercase tracking-wider">
                That Day Receive KG Qty
              </div>
              <div className="text-xl sm:text-2xl font-black text-blue-900 font-mono mt-1">
                {formatIntegerWeight(daySummaryData.totalReceivedKg)}
              </div>
            </div>

            {/* Previous Days Pending KG */}
            <div className="bg-white p-3 rounded-lg border border-amber-200 shadow-2xs">
              <div className="text-[10.5px] font-bold text-amber-900 uppercase tracking-wider">
                Previous Days Pending KG
              </div>
              <div className="text-xl sm:text-2xl font-black text-amber-900 font-mono mt-1">
                {formatIntegerWeight(daySummaryData.totalPrevPendingKg)}
              </div>
            </div>

            {/* Overall Completion Rate with Progress Line */}
            <div className="bg-white p-3 rounded-lg border border-teal-200 shadow-2xs flex flex-col justify-between">
              <div className="flex items-center justify-between text-[10.5px] font-bold text-teal-900 uppercase tracking-wider">
                <span>Completion Rate</span>
                <span className="font-mono text-xs font-black text-teal-950">
                  {daySummaryData.overallCompletionPct}%
                </span>
              </div>
              <div className="mt-2 w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200">
                <div
                  className="bg-emerald-600 h-full rounded-full transition-all duration-500"
                  style={{ width: `${daySummaryData.overallCompletionPct}%` }}
                />
              </div>
            </div>
          </div>

          {/* Summary Table: Development, Customer, Prev Pending, Received, Delivered, Completion Rate with Line */}
          <div className="bg-white rounded-lg border border-emerald-200/90 shadow-2xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-emerald-100/60 border-b border-emerald-200 text-slate-700 font-bold text-[11px] uppercase tracking-wider">
                    <th className="py-2.5 px-3">Development</th>
                    <th className="py-2.5 px-3">Customer</th>
                    <th className="py-2.5 px-3 text-right">Previous Days Pending</th>
                    <th className="py-2.5 px-3 text-right">That Day Receive</th>
                    <th className="py-2.5 px-3 text-right">That Day Delivered</th>
                    <th className="py-2.5 px-3 text-center min-w-[140px]">Completion Percentage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {daySummaryData.rows.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-400 text-xs italic">
                        No activity records found for {formatFullDate(selectedDate)}.
                      </td>
                    </tr>
                  ) : (
                    daySummaryData.rows.map((row, idx) => (
                      <tr
                        key={`${row.development}-${row.customer}-${idx}`}
                        className="hover:bg-slate-50 transition-colors"
                      >
                        {/* Development */}
                        <td className="py-2 px-3 font-mono font-bold text-[#04342c]">
                          {row.development}
                        </td>

                        {/* Customer */}
                        <td className="py-2 px-3 font-medium text-slate-800">
                          {row.customer}
                        </td>

                        {/* Previous Days Pending KG Qty */}
                        <td className="py-2 px-3 text-right font-mono font-semibold text-amber-800">
                          {formatIntegerWeight(row.prevPendingKg)}
                        </td>

                        {/* That Day Receive KG Qty */}
                        <td className="py-2 px-3 text-right font-mono font-semibold text-blue-800">
                          {formatIntegerWeight(row.receivedKg)}
                        </td>

                        {/* That Day Delivered KG Qty */}
                        <td className="py-2 px-3 text-right font-mono font-black text-emerald-900">
                          {formatIntegerWeight(row.deliveredKg)}
                        </td>

                        {/* Completion Percentage with a Line */}
                        <td className="py-2 px-3 text-center">
                          <div className="flex items-center justify-end gap-2 max-w-[130px] ml-auto">
                            <span className="font-mono font-bold text-[11px] text-slate-800 shrink-0 w-9 text-right">
                              {row.completionPct}%
                            </span>
                            <div className="flex-1 bg-slate-100 rounded-full h-1.5 overflow-hidden border border-slate-200">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${
                                  row.completionPct >= 100
                                    ? 'bg-emerald-600'
                                    : row.completionPct > 0
                                    ? 'bg-teal-600'
                                    : 'bg-slate-300'
                                }`}
                                style={{ width: `${row.completionPct}%` }}
                              />
                            </div>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {daySummaryData.rows.length > 0 && (
                  <tfoot>
                    <tr className="bg-emerald-50/80 border-t-2 border-emerald-300 font-bold text-slate-900">
                      <td colSpan={2} className="py-2.5 px-3 uppercase tracking-wider text-[11px] font-black text-[#04342c]">
                        Total Summary
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-amber-950 font-black">
                        {formatIntegerWeight(daySummaryData.totalPrevPendingKg)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-blue-950 font-black">
                        {formatIntegerWeight(daySummaryData.totalReceivedKg)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-[#04342c] font-black">
                        {formatIntegerWeight(daySummaryData.totalDeliveredKg)}
                      </td>
                      <td className="py-2.5 px-3 text-center">
                        <div className="flex items-center justify-end gap-2 max-w-[130px] ml-auto">
                          <span className="font-mono font-black text-[11.5px] text-[#04342c] shrink-0 w-9 text-right">
                            {daySummaryData.overallCompletionPct}%
                          </span>
                          <div className="flex-1 bg-slate-200 rounded-full h-2 overflow-hidden">
                            <div
                              className="bg-[#04342c] h-full rounded-full"
                              style={{ width: `${daySummaryData.overallCompletionPct}%` }}
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Heatmap Legend */}
      <div className="flex items-center justify-end pt-3 border-t border-slate-100 text-xs text-slate-500">
        <div className="flex items-center gap-2 text-[11px]">
          <span className="text-slate-400">Activity Intensity:</span>
          <div className="flex items-center gap-1">
            <span className="w-3.5 h-3.5 rounded bg-slate-50 border border-slate-200" title="0 KG" />
            <span className="w-3.5 h-3.5 rounded bg-[#04342c]/15" title="Low Volume" />
            <span className="w-3.5 h-3.5 rounded bg-[#04342c]/40" title="Medium Volume" />
            <span className="w-3.5 h-3.5 rounded bg-[#04342c]/75" title="High Volume" />
            <span className="w-3.5 h-3.5 rounded bg-[#04342c]" title="Peak Volume" />
          </div>
          <span className="text-slate-400 font-medium">Peak</span>
        </div>
      </div>

      {/* Admin Quick Holiday Comment Modal */}
      {isHolidayModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <span className="text-xl">🏖️</span>
                <div>
                  <h3 className="text-sm font-black text-slate-800 uppercase tracking-wide">
                    Holiday Short Comment
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    This note will appear directly inside the calendar on this holiday
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsHolidayModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Holiday Date (YYYY-MM-DD)
                </label>
                <input
                  type="date"
                  value={modalHolidayDate}
                  onChange={(e) => setModalHolidayDate(e.target.value)}
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-medium focus:ring-2 focus:ring-[#04342c] focus:outline-hidden"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Short Comment / Reason
                </label>
                <input
                  type="text"
                  maxLength={40}
                  value={modalHolidayComment}
                  onChange={(e) => setModalHolidayComment(e.target.value)}
                  placeholder="e.g. Eid-ul-Fitr, Weekly Holiday, Factory Off"
                  className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg font-bold text-slate-800 focus:ring-2 focus:ring-[#04342c] focus:outline-hidden"
                  autoFocus
                />
                <span className="text-[10px] text-slate-400 block text-right mt-0.5">
                  {modalHolidayComment.length}/40 characters
                </span>
              </div>

              {/* Quick Preset Chips */}
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                  Quick Preset Suggestions
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {HOLIDAY_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setModalHolidayComment(preset)}
                      className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-all cursor-pointer ${
                        modalHolidayComment === preset
                          ? 'bg-amber-100 text-amber-900 border-amber-400 font-bold'
                          : 'bg-slate-50 hover:bg-amber-50 text-slate-700 hover:text-amber-900 border-slate-200'
                      }`}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between pt-3 border-t border-slate-100 gap-2">
              {holidays?.[modalHolidayDate] ? (
                <button
                  type="button"
                  onClick={handleDeleteModalHoliday}
                  className="px-3 py-1.5 text-xs font-bold text-red-600 hover:text-red-700 hover:bg-red-50 border border-red-200 rounded-lg transition-colors cursor-pointer flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove Holiday</span>
                </button>
              ) : (
                <div />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsHolidayModalOpen(false)}
                  className="px-3 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveModalHoliday}
                  disabled={!modalHolidayDate || !modalHolidayComment.trim()}
                  className="px-4 py-1.5 text-xs font-bold bg-[#04342c] hover:bg-[#032620] disabled:opacity-50 text-white rounded-lg transition-colors cursor-pointer shadow-xs"
                >
                  Save Holiday
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
