import React, { useState, useMemo } from 'react';
import { DeliveryRecord, DateFilter, DashboardSectionId } from '../types';
import { DateFilterRow } from './DateFilterRow';
import { DeliveryCalendar } from './DeliveryCalendar';
import { computeDeliverySummary, formatDateToYYYYMMDD, extractRecordDate, getDefault7DayRange, PublicStockSummary } from '../services/storage';
import {
  getDeliveryGradeLabel,
  isSampleDelivery,
  matchesDeliverySearch,
  resolveDeliveryGrade,
} from '../services/receiveValidation';
import {
  Search,
  X,
  Database,
  CheckCircle2,
  Clock,
  TrendingUp,
  Package,
  Layers,
  Scale,
  Award,
  ChevronRight,
  PieChart as PieChartIcon,
  PauseCircle,
  Building2,
  Users,
  Calendar,
  CalendarDays,
  FilterX,
  Warehouse,
  Monitor,
  RefreshCw,
} from 'lucide-react';
import { SvgPieChart, PieChartSliceItem } from './SvgPieChart';
import { detectLiveRecordChanges, LiveChangeDiff } from '../services/liveUpdateTracker';

interface PublicDashboardProps {
  records: DeliveryRecord[];
  dateFilter: DateFilter;
  onFilterChange: (filter: DateFilter) => void;
  sectionOrder?: DashboardSectionId[];
  hideFilterRow?: boolean;
  hideDataTable?: boolean;
  extraCharts?: React.ReactNode;
  holidays?: Record<string, string>;
  onUpdateHoliday?: (date: string, comment: string | null) => void;
  isAdmin?: boolean;
  publicStockSummary?: PublicStockSummary | null;
  onOpenBillboard?: () => void;
  lastSyncedAt?: string;
  isRefreshing?: boolean;
  onManualRefresh?: () => void;
  externalLiveDiff?: LiveChangeDiff | null;
}

import { formatWeightDisplay, formatSharePct } from '../services/formatters';
export { formatWeightDisplay };

/**
 * Format delivered timestamp into appropriate date and time format
 * e.g. "04 Nov 2026" and "12:39 PM"
 */
export function formatDeliveredDateTime(raw: string | null | undefined): { dateStr: string; timeStr: string } | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (!cleaned || cleaned.startsWith('0000') || cleaned.toLowerCase() === 'null') return null;

  const parts = cleaned.includes('T') ? cleaned.split('T') : cleaned.split(' ');
  const datePart = parts[0];
  const timePart = parts[1] || '';

  const dateObj = new Date(datePart + 'T00:00:00');
  let dateFormatted = datePart;
  if (!isNaN(dateObj.getTime())) {
    dateFormatted = dateObj.toLocaleDateString('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }

  let timeFormatted = '';
  if (timePart) {
    const tParts = timePart.split(':');
    if (tParts.length >= 2) {
      const h = parseInt(tParts[0], 10);
      const m = tParts[1];
      const s = tParts[2];
      if (!isNaN(h)) {
        const ampm = h >= 12 ? 'PM' : 'AM';
        const h12 = h % 12 || 12;
        timeFormatted = s ? `${h12}:${m}:${s} ${ampm}` : `${h12}:${m} ${ampm}`;
      } else {
        timeFormatted = timePart;
      }
    } else {
      timeFormatted = timePart;
    }
  }

  return {
    dateStr: dateFormatted,
    timeStr: timeFormatted,
  };
}

/**
 * Direct point-to-point line connecting each column top directly with vertex dots,
 * exactly matching the reference chart (image_4be041fb.png).
 */
function getDirectPointToPointLinePath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  return points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
}

export const PublicDashboard: React.FC<PublicDashboardProps> = ({
  records,
  dateFilter,
  onFilterChange,
  sectionOrder,
  hideFilterRow = false,
  hideDataTable = false,
  extraCharts,
  holidays = {},
  onUpdateHoliday,
  isAdmin = false,
  publicStockSummary = null,
  onOpenBillboard,
  lastSyncedAt,
  isRefreshing = false,
  onManualRefresh,
  externalLiveDiff = null,
}) => {
  const [internalLiveDiff, setInternalLiveDiff] = useState<LiveChangeDiff | null>(null);
  const prevRecordsRef = React.useRef<DeliveryRecord[] | null>(null);
  const prevStockRef = React.useRef<PublicStockSummary | null>(null);
  const shineClearTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    if (!prevRecordsRef.current) {
      if (records.length > 0) {
        prevRecordsRef.current = records;
        prevStockRef.current = publicStockSummary;
      }
      return;
    }

    const diff = detectLiveRecordChanges(
      prevRecordsRef.current,
      records,
      prevStockRef.current,
      publicStockSummary
    );
    prevRecordsRef.current = records;
    prevStockRef.current = publicStockSummary;

    if (diff.hasAnyChange) {
      setInternalLiveDiff(diff);
      if (shineClearTimerRef.current) clearTimeout(shineClearTimerRef.current);
      shineClearTimerRef.current = setTimeout(() => {
        setInternalLiveDiff(null);
      }, 1800);
    }
  }, [records, publicStockSummary]);

  React.useEffect(() => {
    return () => {
      if (shineClearTimerRef.current) clearTimeout(shineClearTimerRef.current);
    };
  }, []);

  const liveDiff = externalLiveDiff || internalLiveDiff;
  const [hoveredBarIndex, setHoveredBarIndex] = useState<number | null>(null);
  const [hoveredMonthIndex, setHoveredMonthIndex] = useState<number | null>(null);
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);

  // Development & Customer Filter states (Pie chart clicks)
  const [developmentFilter, setDevelopmentFilter] = useState('');
  const [customerFilter, setCustomerFilter] = useState('');

  // Top items limit presets (Top 5 / Top 6 / Top 8) for both Development and Customer pie charts
  const [devLimit, setDevLimit] = useState<number>(6);
  const [customerLimit, setCustomerLimit] = useState<number>(6);

  // Public database search and filter states
  const [searchQuery, setSearchQuery] = useState('');
  const [tableStatusTab, setTableStatusTab] = useState<'All' | 'Delivered' | 'Pending'>('All');

  // Extract all unique developments for the dropdown filter (treating all sample type developments as 'Sample')
  const availableDevelopments = useMemo(() => {
    const devSet = new Set<string>();
    records.forEach(r => {
      const dev = isSampleDelivery(r) ? 'Sample' : (r.development && r.development.trim() ? r.development.trim().toUpperCase() : '');
      if (dev) {
        devSet.add(dev);
      }
    });
    return Array.from(devSet).sort();
  }, [records]);

  // Synchronize calendar selection with date filter
  React.useEffect(() => {
    if (selectedCalendarDate && dateFilter.isFiltered) {
      if (dateFilter.startDate && selectedCalendarDate < dateFilter.startDate) {
        setSelectedCalendarDate(null);
      } else if (dateFilter.endDate && selectedCalendarDate > dateFilter.endDate) {
        setSelectedCalendarDate(null);
      }
    }
  }, [dateFilter, selectedCalendarDate]);

  // Synchronize month selection with date filter
  React.useEffect(() => {
    if (selectedMonth && dateFilter.isFiltered) {
      if (
        (dateFilter.startDate && !dateFilter.startDate.startsWith(selectedMonth)) ||
        (dateFilter.endDate && !dateFilter.endDate.startsWith(selectedMonth))
      ) {
        setSelectedMonth(null);
      }
    }
  }, [dateFilter, selectedMonth]);

  // Period records: filtered strictly by date range, clicked day, or clicked month (baseline for all synced charts)
  const periodRecords = useMemo(() => {
    return records.filter(r => {
      const recDate = extractRecordDate(r.receivedAt || r.createdAt);
      const delDate = extractRecordDate(r.deliveredAt || (r.status === 'Delivered' ? r.receivedAt : ''));

      // If user clicked a specific day in the Day wise Delivery chart or Calendar
      if (selectedCalendarDate) {
        if (r.status === 'Delivered') {
          if (delDate !== selectedCalendarDate) return false;
        } else {
          if (recDate !== selectedCalendarDate) return false;
        }
      }

      // If user clicked a specific month in the Monthly Delivery chart
      if (selectedMonth) {
        const targetDate = r.status === 'Delivered' ? (delDate || recDate) : recDate;
        if (!targetDate || !targetDate.startsWith(selectedMonth)) return false;
      }

      // If date range filter is active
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
  }, [records, dateFilter, selectedCalendarDate, selectedMonth]);

// Global Search matcher covering all relevant fields (including Grade, without private admin stock links)
function matchesSearch(r: DeliveryRecord, q: string): boolean {
  return matchesDeliverySearch(r, q, false);
}

// Helper: Checks if a record matches the development filter, treating all sample-type records as 'Sample' in charts & filtering
function matchesDevelopmentFilter(r: DeliveryRecord, filter: string): boolean {
  if (!filter) return true;
  const upperFilter = filter.trim().toUpperCase();
  if (upperFilter === 'SAMPLE') {
    return isSampleDelivery(r) || (r.development || '').trim().toUpperCase() === 'SAMPLE';
  }
  return !isSampleDelivery(r) && (r.development || '').trim().toUpperCase() === upperFilter;
}

// Color palettes for pie charts
const PIE_COLORS_DEV = ['#04342c', '#059669', '#0284c7', '#d97706', '#8b5cf6', '#e11d48', '#0f766e', '#475569'];
const PIE_COLORS_CUST = ['#0f766e', '#2563eb', '#7c3aed', '#c026d3', '#ea580c', '#0284c7', '#059669', '#475569'];

function isUnassignedCustomerName(rawCust: string): boolean {
  const lower = rawCust.trim().toLowerCase();
  return (
    !lower ||
    lower === 'other customer' ||
    lower === 'other customers' ||
    lower === 'general buyer' ||
    lower === 'unknown' ||
    lower === 'n/a'
  );
}

  // Greige Delivered for customers (with dynamic customerLimit & synchronized cross-filtering)
  const greigeDeliveredCustomers = useMemo(() => {
    const namedCustMap: Record<string, { customer: string; deliveredKg: number; batches: number }> = {};
    let otherDeliveredKg = 0;
    let otherBatches = 0;
    let totalDeliveredKg = 0;

    periodRecords.forEach(r => {
      // Reflect active development and search filters on Customer breakdown
      if (developmentFilter && !matchesDevelopmentFilter(r, developmentFilter)) return;
      if (searchQuery && !matchesSearch(r, searchQuery)) return;

      if (r.status === 'Delivered') {
        const rawCust = (r.customerName || '').trim();
        const kg = r.kgQty || 0;
        totalDeliveredKg += kg;

        if (isUnassignedCustomerName(rawCust)) {
          otherDeliveredKg += kg;
          otherBatches += 1;
        } else {
          const lower = rawCust.toLowerCase();
          if (!namedCustMap[lower]) {
            namedCustMap[lower] = { customer: rawCust, deliveredKg: 0, batches: 0 };
          }
          namedCustMap[lower].deliveredKg += kg;
          namedCustMap[lower].batches += 1;
        }
      }
    });

    const sortedNamed = Object.values(namedCustMap).sort((a, b) => b.deliveredKg - a.deliveredKg);

    // Only reserve 1 slot for "Other customer" if there are unassigned deliveries or more named customers than the selected Top N limit
    const needsOtherBucket = otherDeliveredKg > 0 || sortedNamed.length > customerLimit;
    const maxNamed = needsOtherBucket ? Math.max(1, customerLimit - 1) : customerLimit;
    const topNamed = sortedNamed.slice(0, maxNamed);
    const topNamedLowerSet = new Set(topNamed.map(c => c.customer.trim().toLowerCase()));
    const displayList: { customer: string; deliveredKg: number; batches: number }[] = [...topNamed];

    const overflowNamed = sortedNamed.slice(maxNamed);
    const overflowKg = overflowNamed.reduce((sum, c) => sum + c.deliveredKg, 0);
    const overflowBatches = overflowNamed.reduce((sum, c) => sum + c.batches, 0);

    const consolidatedOtherKg = otherDeliveredKg + overflowKg;
    const consolidatedOtherBatches = otherBatches + overflowBatches;

    if (consolidatedOtherKg > 0) {
      displayList.push({
        customer: 'Other customer',
        deliveredKg: consolidatedOtherKg,
        batches: consolidatedOtherBatches,
      });
    }

    const items: PieChartSliceItem[] = displayList.map((item, idx) => ({
      id: item.customer,
      label: item.customer,
      value: Math.round(item.deliveredKg),
      pctOfTotal: formatSharePct(item.deliveredKg, totalDeliveredKg),
      sublabel: `${item.batches} ${item.batches === 1 ? 'batch' : 'batches'}`,
      color: PIE_COLORS_CUST[idx % PIE_COLORS_CUST.length],
    }));

    return {
      items,
      totalDeliveredKg: Math.round(totalDeliveredKg),
      totalCustomers: sortedNamed.length + (consolidatedOtherKg > 0 ? 1 : 0),
      topNamedLowerSet,
    };
  }, [periodRecords, customerLimit, developmentFilter, searchQuery]);

  const matchesCustomerFilter = (r: DeliveryRecord, filter: string): boolean => {
    if (!filter) return true;
    const lowerFilter = filter.trim().toLowerCase();
    const rawCust = (r.customerName || '').trim();
    const lowerCust = rawCust.toLowerCase();
    if (lowerFilter === 'other customer') {
      return isUnassignedCustomerName(rawCust) || !greigeDeliveredCustomers.topNamedLowerSet.has(lowerCust);
    }
    return lowerCust === lowerFilter;
  };

  // Filtered records: period records with interactive developmentFilter, customerFilter, and search applied
  const filteredRecords = useMemo(() => {
    return periodRecords.filter(r => {
      if (developmentFilter && !matchesDevelopmentFilter(r, developmentFilter)) {
        return false;
      }
      if (customerFilter && !matchesCustomerFilter(r, customerFilter)) {
        return false;
      }
      if (searchQuery && !matchesSearch(r, searchQuery)) return false;
      return true;
    });
  }, [periodRecords, developmentFilter, customerFilter, searchQuery, greigeDeliveredCustomers.topNamedLowerSet]);

  // Delivery summary metrics (Delivered, Pending, Total)
  const summary = useMemo(() => {
    const raw = computeDeliverySummary(filteredRecords);
    return {
      deliveredBatches: Math.round(raw.deliveredBatches),
      deliveredRolls: Math.round(raw.deliveredRolls),
      deliveredKg: Math.round(raw.deliveredKg),
      pendingBatches: Math.round(raw.pendingBatches),
      pendingRolls: Math.round(raw.pendingRolls),
      pendingKg: Math.round(raw.pendingKg),
      totalBatches: Math.round(raw.totalBatches),
      totalRolls: Math.round(raw.totalRolls),
      totalKg: Math.round(raw.totalKg),
      deliveryRate: raw.totalKg > 0 ? Math.round((raw.deliveredKg / raw.totalKg) * 100) : 0,
      pendingRate: raw.totalKg > 0 ? Math.round((raw.pendingKg / raw.totalKg) * 100) : 0,
    };
  }, [filteredRecords]);

  // Hold summary stats
  const holdStats = useMemo(() => {
    let holdBatches = 0;
    let holdKg = 0;
    filteredRecords.forEach(r => {
      if (r.priority === 'Hold') {
        holdBatches += 1;
        holdKg += r.kgQty || 0;
      }
    });
    return {
      holdBatches,
      holdKg: Math.round(holdKg),
    };
  }, [filteredRecords]);

  // Aging & Average KG calculation based on selected filter aging span
  const agingStats = useMemo(() => {
    let daysCount = 7;
    if (selectedCalendarDate) {
      daysCount = 1;
    } else if (dateFilter.isFiltered && dateFilter.startDate && dateFilter.endDate) {
      const s = new Date(dateFilter.startDate + 'T00:00:00');
      const e = new Date(dateFilter.endDate + 'T00:00:00');
      const diffDays = Math.round((e.getTime() - s.getTime()) / (1000 * 3600 * 24)) + 1;
      daysCount = Math.max(1, diffDays);
    } else {
      const dates = records
        .map(r => extractRecordDate(r.deliveredAt || r.receivedAt || r.createdAt))
        .filter(Boolean) as string[];
      if (dates.length > 0) {
        dates.sort();
        const first = new Date(dates[0] + 'T00:00:00');
        const last = new Date(dates[dates.length - 1] + 'T00:00:00');
        const diffDays = Math.round((last.getTime() - first.getTime()) / (1000 * 3600 * 24)) + 1;
        daysCount = Math.max(1, Math.min(diffDays, 60));
      }
    }

    const avgDailyKg = Math.round(summary.deliveredKg / Math.max(1, daysCount));
    return {
      daysCount,
      avgDailyKg,
    };
  }, [dateFilter, selectedCalendarDate, records, summary.deliveredKg]);

  // 1. Day wise Delivery Data: Stacked Column & Coordinates for Flow Line (Synchronized with search & filters)
  const dailyTrendData = useMemo(() => {
    const todayStr = formatDateToYYYYMMDD(new Date());
    const endStr = dateFilter.endDate || todayStr;
    const startStr = dateFilter.startDate;
    let days: string[] = [];

    if (dateFilter.isFiltered && startStr && endStr) {
      const startDateObj = new Date(startStr + 'T12:00:00');
      const endDateObj = new Date(endStr + 'T12:00:00');
      const diffTime = endDateObj.getTime() - startDateObj.getTime();
      const diffDays = Math.round(diffTime / (1000 * 3600 * 24));

      if (diffDays >= 0 && diffDays <= 14) {
        for (let i = 0; i <= diffDays; i++) {
          const d = new Date(startDateObj);
          d.setDate(startDateObj.getDate() + i);
          days.push(formatDateToYYYYMMDD(d));
        }
      } else {
        // Range spans more than 14 days (e.g. Month Nov '26 or full 30-day range):
        // Collect dates that actually have transactions within [startStr, endStr]
        const activeDatesSet = new Set<string>();
        records.forEach(r => {
          if (searchQuery && !matchesSearch(r, searchQuery)) return;
          if (developmentFilter && !matchesDevelopmentFilter(r, developmentFilter)) return;
          if (customerFilter && !matchesCustomerFilter(r, customerFilter)) return;
          const rd = extractRecordDate(r.receivedAt || r.createdAt);
          const dd = extractRecordDate(r.deliveredAt || '');
          if (dd && dd >= startStr && dd <= endStr) activeDatesSet.add(dd);
          if (rd && rd >= startStr && rd <= endStr) activeDatesSet.add(rd);
        });

        const sortedActiveDates = Array.from(activeDatesSet).sort();

        if (sortedActiveDates.length > 0) {
          const minDateStr = sortedActiveDates[0];
          const maxDateStr = sortedActiveDates[sortedActiveDates.length - 1];
          const minDate = new Date(minDateStr + 'T12:00:00');
          const maxDate = new Date(maxDateStr + 'T12:00:00');
          const activeSpanDays = Math.round((maxDate.getTime() - minDate.getTime()) / (1000 * 3600 * 24));

          if (activeSpanDays <= 14) {
            // Fill days starting from minDate (or month start) to cover the active period, padded to 7 days
            const targetCount = Math.max(7, activeSpanDays + 1);
            let curr = new Date(minDate);
            for (let i = 0; i < targetCount; i++) {
              const dStr = formatDateToYYYYMMDD(curr);
              if (dStr <= endStr) {
                days.push(dStr);
              }
              curr.setDate(curr.getDate() + 1);
            }
          } else {
            // Span > 14 days: display the most recent 7 to 10 days up to the latest active day
            for (let i = 6; i >= 0; i--) {
              const d = new Date(maxDate);
              d.setDate(maxDate.getDate() - i);
              days.push(formatDateToYYYYMMDD(d));
            }
          }
        } else {
          // If no specific active dates found, start from start of range (e.g. 01 Nov - 07 Nov)
          const startAnchor = new Date(startDateObj);
          for (let i = 0; i < 7; i++) {
            const d = new Date(startAnchor);
            d.setDate(startAnchor.getDate() + i);
            if (formatDateToYYYYMMDD(d) <= endStr) {
              days.push(formatDateToYYYYMMDD(d));
            }
          }
        }
      }
    } else {
      // Default: Last 7 calendar days ending today
      const today = new Date();
      for (let i = 6; i >= 0; i--) {
        const d = new Date(today);
        d.setDate(today.getDate() - i);
        days.push(formatDateToYYYYMMDD(d));
      }
    }

    return days.map(dayStr => {
      let delKg = 0;
      let delBatches = 0;
      let pendKg = 0;
      let pendBatches = 0;

      records.forEach(r => {
        // Reflect search and interactive customer/development filters on day wise chart
        if (searchQuery && !matchesSearch(r, searchQuery)) return;
        if (developmentFilter && !matchesDevelopmentFilter(r, developmentFilter)) return;
        if (customerFilter && !matchesCustomerFilter(r, customerFilter)) return;

        const recDate = extractRecordDate(r.receivedAt || r.createdAt);
        const delDate = extractRecordDate(r.deliveredAt || '');

        if (r.status === 'Delivered') {
          const effectiveDate = delDate || recDate;
          if (effectiveDate === dayStr) {
            delKg += r.kgQty || 0;
            delBatches += 1;
          }
        } else {
          // Pending batches strictly belong to the specific day they were received (never duplicated)
          if (recDate === dayStr && !r.isCancelled) {
            pendKg += r.kgQty || 0;
            pendBatches += 1;
          }
        }
      });

      const totalKg = delKg + pendKg;
      return {
        date: dayStr,
        delKg: Math.round(delKg),
        delBatches,
        pendKg: Math.round(pendKg),
        pendBatches,
        totalKg: Math.round(totalKg),
        totalBatches: delBatches + pendBatches,
      };
    });
  }, [records, dateFilter, developmentFilter, customerFilter, searchQuery]);

  const maxDailyVolume = useMemo(() => {
    return Math.max(...dailyTrendData.map(d => d.totalKg), 1);
  }, [dailyTrendData]);

  // 2. Monthly Delivery Trend Data (Only available months with data, up to max 12 months with current month)
  const monthlyTrendData = useMemo(() => {
    const months: { key: string; label: string; year: number; month: number }[] = [];
    const now = new Date();
    // Up to 12 calendar months ending with current month
    for (let i = 11; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear();
      const m = d.getMonth() + 1;
      const key = `${y}-${String(m).padStart(2, '0')}`;
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      months.push({ key, label: `${monthNames[m - 1]} '${String(y).slice(-2)}`, year: y, month: m });
    }

    const computedMonths = months.map(m => {
      let delKg = 0;
      let delBatches = 0;
      let pendKg = 0;
      let pendBatches = 0;

      records.forEach(r => {
        // Reflect search, customer, and development filters on monthly chart
        if (searchQuery && !matchesSearch(r, searchQuery)) return;
        if (developmentFilter && !matchesDevelopmentFilter(r, developmentFilter)) return;
        if (customerFilter && !matchesCustomerFilter(r, customerFilter)) return;

        const recDate = extractRecordDate(r.receivedAt || r.createdAt);
        const delDate = extractRecordDate(r.deliveredAt || '');
        const targetDate = r.status === 'Delivered' ? (delDate || recDate) : recDate;

        if (targetDate && targetDate.startsWith(m.key)) {
          if (r.status === 'Delivered') {
            delKg += r.kgQty || 0;
            delBatches += 1;
          } else if (!r.isCancelled) {
            pendKg += r.kgQty || 0;
            pendBatches += 1;
          }
        }
      });

      const totalKg = delKg + pendKg;
      return {
        key: m.key,
        label: m.label,
        delKg: Math.round(delKg),
        delBatches,
        pendKg: Math.round(pendKg),
        pendBatches,
        totalKg: Math.round(totalKg),
        totalBatches: delBatches + pendBatches,
      };
    });

    // "in mynth delivery column. if any month in middle has no transaction then keep blank."
    const firstActiveIdx = computedMonths.findIndex(m => m.totalKg > 0);
    if (firstActiveIdx === -1) {
      return computedMonths.slice(-1);
    }
    // Preserves all calendar months between the first active month and current month
    return computedMonths.slice(firstActiveIdx);
  }, [records, developmentFilter, customerFilter, searchQuery]);

  const maxMonthlyVolume = useMemo(() => {
    return Math.max(...monthlyTrendData.map(m => m.totalKg), 1);
  }, [monthlyTrendData]);

  // 3. Top Development Delivery (with dynamic devLimit & synchronized cross-filtering)
  const topDevelopments = useMemo(() => {
    const devMap: Record<string, { dev: string; deliveredKg: number; batches: number }> = {};
    let totalPeriodDeliveredKg = 0;

    periodRecords.forEach(r => {
      // Reflect active customer and search filters on Development breakdown
      if (customerFilter && !matchesCustomerFilter(r, customerFilter)) return;
      if (searchQuery && !matchesSearch(r, searchQuery)) return;

      if (r.status === 'Delivered') {
        // Count all sample grade/type developments as single development "Sample" in charts & reports
        const dev = isSampleDelivery(r) ? 'Sample' : (r.development || 'UNKNOWN').trim().toUpperCase();
        if (!devMap[dev]) {
          devMap[dev] = { dev, deliveredKg: 0, batches: 0 };
        }
        devMap[dev].deliveredKg += r.kgQty || 0;
        devMap[dev].batches += 1;
        totalPeriodDeliveredKg += r.kgQty || 0;
      }
    });

    const sorted = Object.values(devMap).sort((a, b) => b.deliveredKg - a.deliveredKg);
    const topDevs = sorted.slice(0, devLimit);

    const items: PieChartSliceItem[] = topDevs.map((item, idx) => ({
      id: item.dev,
      label: item.dev,
      value: Math.round(item.deliveredKg),
      pctOfTotal: formatSharePct(item.deliveredKg, totalPeriodDeliveredKg),
      sublabel: `${item.batches} ${item.batches === 1 ? 'batch' : 'batches'}`,
      color: PIE_COLORS_DEV[idx % PIE_COLORS_DEV.length],
    }));

    return {
      items,
      totalPeriodDeliveredKg: Math.round(totalPeriodDeliveredKg),
      totalActiveDevs: sorted.length,
    };
  }, [periodRecords, devLimit, customerFilter, searchQuery, greigeDeliveredCustomers.topNamedLowerSet]);

  // Public database records (Pending on top, then Delivered descending timing)
  const publicDatabaseRecords = useMemo(() => {
    const list = filteredRecords.filter(r => {
      if (tableStatusTab === 'Delivered' && r.status !== 'Delivered') return false;
      if (tableStatusTab === 'Pending' && r.status !== 'Pending') return false;
      return true;
    });

    return list.sort((a, b) => {
      const aIsPending = a.status === 'Pending';
      const bIsPending = b.status === 'Pending';

      if (aIsPending && !bIsPending) return -1;
      if (!aIsPending && bIsPending) return 1;

      if (aIsPending && bIsPending) {
        const timeA = a.receivedAt || a.createdAt || '';
        const timeB = b.receivedAt || b.createdAt || '';
        if (timeA !== timeB) return timeB.localeCompare(timeA);
        return (b.sl || 0) - (a.sl || 0);
      }

      const delA = a.deliveredAt || a.receivedAt || a.createdAt || '';
      const delB = b.deliveredAt || b.receivedAt || b.createdAt || '';
      if (delA !== delB) return delB.localeCompare(delA);
      return (b.sl || 0) - (a.sl || 0);
    });
  }, [filteredRecords, tableStatusTab]);

  // Clear all filters handler
  const handleClearAllFilters = () => {
    setSelectedCalendarDate(null);
    setSelectedMonth(null);
    setDevelopmentFilter('');
    setCustomerFilter('');
    setSearchQuery('');
    onFilterChange({
      startDate: '',
      endDate: '',
      isFiltered: false,
    });
  };

  // Toggle day selection when clicking stacked column
  const handleToggleDay = (dateStr: string) => {
    if (selectedCalendarDate === dateStr) {
      setSelectedCalendarDate(null);
    } else {
      setSelectedCalendarDate(dateStr);
    }
  };

  // Toggle month selection when clicking monthly stacked column
  const handleToggleMonth = (monthKey: string) => {
    if (selectedMonth === monthKey) {
      setSelectedMonth(null);
      const defaultRange = getDefault7DayRange();
      onFilterChange({
        startDate: defaultRange.startDate,
        endDate: defaultRange.endDate,
        isFiltered: true,
      });
    } else {
      setSelectedMonth(monthKey);
      setSelectedCalendarDate(null); // Clear single day if active
      const [yStr, mStr] = monthKey.split('-');
      const y = parseInt(yStr, 10);
      const m = parseInt(mStr, 10);
      const startDay = `${monthKey}-01`;
      const lastDayNum = new Date(y, m, 0).getDate();
      const endDay = `${monthKey}-${String(lastDayNum).padStart(2, '0')}`;
      onFilterChange({
        startDate: startDay,
        endDate: endDay,
        isFiltered: true,
      });
    }
  };

  // 1. Render Summary KPI Cards (4 clean boxes by default; optional 5th read-only Current Stock KG box when Admin enables showStockOnPublic)
  const showPublicStockCard = Boolean(publicStockSummary?.enabled && typeof publicStockSummary.closingKg === 'number');
  const renderSummaryCards = () => (
    <div className={`grid grid-cols-2 ${showPublicStockCard ? 'lg:grid-cols-5' : 'lg:grid-cols-4'} gap-3 animate-in fade-in duration-200`}>
      {/* Box 1: Delivered KG qty */}
      <div
        className={`bg-white rounded-lg border border-emerald-200 p-4 shadow-2xs flex flex-col justify-between transition-all hover:border-emerald-400 ${
          liveDiff?.changedSummaryKeys.has('delivered') ? 'live-shine-active border-emerald-500' : ''
        }`}
      >
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-950">
            Delivered KG Qty
          </span>
          <Scale className="w-4 h-4 text-emerald-700" />
        </div>
        <div className="text-xl sm:text-2xl font-black text-[#04342c] font-mono leading-tight">
          {formatWeightDisplay(summary.deliveredKg, true)}
        </div>
      </div>

      {/* Box 2: Pending KG Qty */}
      <div
        className={`bg-white rounded-lg border border-amber-200 p-4 shadow-2xs flex flex-col justify-between transition-all hover:border-amber-400 ${
          liveDiff?.changedSummaryKeys.has('pending') ? 'live-shine-active border-amber-500' : ''
        }`}
      >
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-amber-950">
            Pending KG Qty
          </span>
          <Clock className="w-4 h-4 text-amber-600" />
        </div>
        <div className="text-xl sm:text-2xl font-black text-amber-800 font-mono leading-tight">
          {formatWeightDisplay(summary.pendingKg, true)}
        </div>
      </div>

      {/* Box 3: Hold KG Qty */}
      <div
        className={`bg-white rounded-lg border border-orange-200 p-4 shadow-2xs flex flex-col justify-between transition-all hover:border-orange-400 ${
          liveDiff?.changedSummaryKeys.has('hold') ? 'live-shine-active border-orange-500' : ''
        }`}
      >
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-orange-950">
            Hold KG Qty
          </span>
          <PauseCircle className="w-4 h-4 text-orange-600" />
        </div>
        <div className="text-xl sm:text-2xl font-black text-orange-900 font-mono leading-tight">
          {formatWeightDisplay(holdStats.holdKg, true)}
        </div>
      </div>

      {/* Box 4: Average KG qty on selected filter aging [Average KG QTy] */}
      <div
        className={`bg-white rounded-lg border border-teal-200 p-4 shadow-2xs flex flex-col justify-between transition-all hover:border-teal-400 ${
          liveDiff?.changedSummaryKeys.has('average') ? 'live-shine-active border-teal-500' : ''
        }`}
      >
        <div className="flex items-center justify-between text-slate-500 mb-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-teal-950">
            Average KG Qty
          </span>
          <TrendingUp className="w-4 h-4 text-teal-700" />
        </div>
        <div className="text-xl sm:text-2xl font-black text-teal-900 font-mono leading-tight">
          {formatWeightDisplay(agingStats.avgDailyKg, true)}
        </div>
      </div>

      {/* Optional Box 5: Read-only Current Stock KG (only when showStockOnPublic === true) */}
      {showPublicStockCard && (
        <div
          className={`col-span-2 lg:col-span-1 bg-white rounded-lg border border-slate-200 p-4 shadow-2xs flex flex-col justify-between transition-all hover:border-[#04342c] ${
            liveDiff?.changedSummaryKeys.has('stock') ? 'live-shine-active border-emerald-500' : ''
          }`}
        >
          <div className="flex items-center justify-between text-slate-500 mb-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-[#04342c]">
              Current Stock KG
            </span>
            <Warehouse className="w-4 h-4 text-[#04342c]" />
          </div>
          <div className="text-xl sm:text-2xl font-black text-[#04342c] font-mono tabular-nums leading-tight">
            {formatWeightDisplay(publicStockSummary?.closingKg ?? 0, true)}
          </div>
          <div className="text-[10.5px] text-slate-500 mt-1 font-mono tabular-nums">
            {publicStockSummary?.rolls ?? 0} Rolls · {publicStockSummary?.batches ?? 0} Batches
          </div>
        </div>
      )}
    </div>
  );

  // 2. Render Trend Charts: Day wise Delivery (Left) + Monthly Delivery (Right)
  const renderTrendChart = () => {
    // Compute flow line SVG coordinates for Daily stacked column (strictly touching column tops)
    const dailyPoints = dailyTrendData.map((d, idx) => {
      const xPct = ((idx + 0.5) / dailyTrendData.length) * 100;
      const hasBoth = d.delKg > 0 && d.pendKg > 0;
      const totalHeightPercent =
        d.totalKg > 0
          ? Math.max(hasBoth ? 25 : 12, Math.min(88, Math.round((d.totalKg / maxDailyVolume) * 88)))
          : 0;
      // yPct directly matches the top edge of the column (100 - totalHeightPercent)
      const yPct = d.totalKg > 0 ? 100 - totalHeightPercent : 98;
      return { x: xPct, y: yPct, hasData: d.totalKg > 0, totalKg: d.totalKg };
    });
    // Flow line directly connects all active columns touching their exact top edges
    const activeDailyPoints = dailyPoints.filter(p => p.hasData);
    const dailyFlowPath = getDirectPointToPointLinePath(
      activeDailyPoints.length > 0 ? activeDailyPoints : dailyPoints
    );

    // Compute flow line SVG coordinates for Monthly stacked column (strictly touching column tops)
    const monthlyPoints = monthlyTrendData.map((m, idx) => {
      const xPct = ((idx + 0.5) / monthlyTrendData.length) * 100;
      const hasBoth = m.delKg > 0 && m.pendKg > 0;
      const totalHeightPercent =
        m.totalKg > 0
          ? Math.max(hasBoth ? 25 : 12, Math.min(88, Math.round((m.totalKg / maxMonthlyVolume) * 88)))
          : 0;
      // yPct directly matches the top edge of the column (100 - totalHeightPercent)
      const yPct = m.totalKg > 0 ? 100 - totalHeightPercent : 98;
      return { x: xPct, y: yPct, hasData: m.totalKg > 0, totalKg: m.totalKg };
    });
    const activeMonthlyPoints = monthlyPoints.filter(p => p.hasData);
    const monthlyFlowPath = getDirectPointToPointLinePath(
      activeMonthlyPoints.length > 0 ? activeMonthlyPoints : monthlyPoints
    );

    return (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
        {/* Left Side: Day wise Delivery with Flow Line & Interactive Click */}
        <div
          className={`rounded-lg border border-slate-300 shadow-2xs p-3.5 sm:p-4 flex flex-col justify-between transition-all ${
            liveDiff?.changedDates.size ? 'live-shine-active' : ''
          }`}
          style={{ backgroundColor: '#D9D9D9' }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-black/10 mb-3 gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                Day wise Delivery
              </h2>
              {selectedCalendarDate && (
                <span className="bg-emerald-100 text-[#04342c] text-[10.5px] font-bold px-2 py-0.5 rounded border border-emerald-300 flex items-center gap-1">
                  <span>Day: {selectedCalendarDate}</span>
                  <button
                    type="button"
                    onClick={() => setSelectedCalendarDate(null)}
                    className="hover:text-red-700 cursor-pointer font-black"
                  >
                    ✕
                  </button>
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[10.5px]">
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#04342c]"></span> Delivered
              </span>
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#f59e0b]"></span> Pending
              </span>
              <span className="flex items-center gap-1.5 font-bold text-red-700">
                <span className="w-3.5 h-0.5 bg-[#dc2626] rounded-full"></span> Flow Line
              </span>
            </div>
          </div>

          {/* Daily Stacked Column Chart with Flow Line */}
          <div className="relative h-64 sm:h-72 w-full flex items-end justify-between pt-5 px-2 pb-7 border-b border-black/10">
            {/* SVG Flow Line Overlay (1 layer below column bars: z-10 vs columns relative z-20) */}
            {dailyTrendData.length > 1 && (
              <div className="absolute inset-x-2 top-5 bottom-7 pointer-events-none z-10 overflow-hidden">
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="w-full h-full overflow-hidden"
                >
                  <path
                    d={dailyFlowPath}
                    fill="none"
                    stroke="#dc2626"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    className="transition-all duration-200"
                  />
                </svg>
                {/* HTML Round Vertex Dots: z-10, 1 layer below column bars */}
                {activeDailyPoints.map((p, pIdx) => (
                  <div
                    key={pIdx}
                    className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10 flex items-center justify-center transition-all"
                    style={{ left: `${p.x}%`, top: `${p.y}%` }}
                  >
                    <div
                      className={`rounded-full bg-[#dc2626] ring-2 ring-white shadow-2xs transition-all ${
                        hoveredBarIndex === pIdx ? 'w-2.5 h-2.5 scale-125' : 'w-2 h-2'
                      }`}
                    />
                  </div>
                ))}
              </div>
            )}

            {dailyTrendData.length === 0 ? (
              <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                No activity records in this period.
              </div>
            ) : (
              dailyTrendData.map((day, idx) => {
                const hasBoth = day.delKg > 0 && day.pendKg > 0;
                const totalHeightPercent =
                  day.totalKg > 0
                    ? Math.max(hasBoth ? 25 : 12, Math.min(88, Math.round((day.totalKg / maxDailyVolume) * 88)))
                    : 0;
                const isHovered = hoveredBarIndex === idx;
                const isSelected = selectedCalendarDate === day.date;

                const dayParts = day.date.split('-');
                const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
                const monthIdx = parseInt(dayParts[1] || '1', 10) - 1;
                const formattedDayLabel = `${dayParts[2]} ${monthNames[monthIdx] || ''}`;

                return (
                  <div
                    key={day.date}
                    onClick={() => handleToggleDay(day.date)}
                    className={`flex-1 flex flex-col items-center h-full justify-end relative cursor-pointer mx-1 group rounded-t transition-all ${
                      isSelected ? 'ring-2 ring-[#04342c] bg-white/40' : 'hover:bg-black/5'
                    }`}
                    onMouseEnter={() => setHoveredBarIndex(idx)}
                    onMouseLeave={() => setHoveredBarIndex(null)}
                    title={`Click to filter whole dashboard by ${day.date}`}
                  >
                    {isHovered && (
                      <div className="absolute -top-16 z-40 pointer-events-none bg-slate-900 text-white text-[10px] rounded-lg px-3 py-1.5 shadow-xl whitespace-nowrap flex flex-col items-center font-sans border border-slate-700 animate-in fade-in zoom-in-95 duration-100">
                        <span className="font-bold text-slate-200 border-b border-slate-700/80 pb-0.5 mb-1 w-full text-center">
                          {day.date} · {formatWeightDisplay(day.totalKg, true)} ({day.totalBatches} {day.totalBatches === 1 ? 'Batch' : 'Batches'})
                        </span>
                        <div className="flex items-center gap-3 text-[10px]">
                          <span className="font-bold text-emerald-300 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                            Del: {formatWeightDisplay(day.delKg, true)} ({day.delBatches})
                          </span>
                          <span className="font-bold text-amber-300 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                            Pend: {formatWeightDisplay(day.pendKg, true)} ({day.pendBatches})
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Single Stacked Column (without top notch KG badge, weights are inside segments) */}
                    <div className="flex items-end justify-center w-full h-full relative z-20">
                      {day.totalKg > 0 ? (
                        <div
                          className={`chart-grow-y w-full max-w-[42px] sm:max-w-[48px] rounded-t-md overflow-hidden flex flex-col shadow-xs transition-all duration-300 group-hover:brightness-105 ring-1 ring-black/10 ${
                            liveDiff?.changedDates.has(day.date) ? 'live-shine-active ring-2 ring-emerald-500' : ''
                          }`}
                          style={{
                            height: `${totalHeightPercent}%`,
                            minHeight: hasBoth ? '48px' : '22px',
                          }}
                        >
                          {/* Pending Segment (Amber) */}
                          {day.pendKg > 0 && (
                            <div
                              className="w-full flex items-center justify-center py-1 px-0.5 select-none relative shrink-0 overflow-hidden"
                              style={{
                                flex: day.delKg > 0 ? `${Math.max(day.pendKg, day.totalKg * 0.35)} 1 0` : '1 1 0',
                                backgroundColor: '#f59e0b',
                                minHeight: '22px',
                              }}
                            >
                              <span className="text-[9px] sm:text-[10px] font-black text-amber-950 leading-none text-center drop-shadow-xs px-0.5 whitespace-nowrap">
                                {formatWeightDisplay(day.pendKg, false)}
                              </span>
                            </div>
                          )}

                          {/* Delivered Segment (Deep Green #04342c) */}
                          {day.delKg > 0 && (
                            <div
                              className="w-full flex-1 flex items-center justify-center py-1 px-0.5 select-none relative shrink-0 overflow-hidden"
                              style={{
                                flex: day.pendKg > 0 ? `${Math.max(day.delKg, day.totalKg * 0.35)} 1 0` : '1 1 0',
                                backgroundColor: '#04342c',
                                minHeight: '22px',
                              }}
                            >
                              <span className="text-[9px] sm:text-[10px] font-bold text-emerald-100 leading-none text-center drop-shadow-xs px-0.5 whitespace-nowrap">
                                {formatWeightDisplay(day.delKg, false)}
                              </span>
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="w-full max-w-[42px] sm:max-w-[48px] h-1.5 bg-slate-400/70 rounded-full" />
                      )}
                    </div>

                    <span className="absolute -bottom-5 text-[9.5px] font-bold text-slate-800 whitespace-nowrap">
                      {formattedDayLabel}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Side: Monthly Delivery with Contrast Flow Line (Available Months) */}
        <div
          className={`rounded-lg border border-slate-300 shadow-2xs p-3.5 sm:p-4 flex flex-col justify-between transition-all ${
            liveDiff?.changedMonths.size ? 'live-shine-active' : ''
          }`}
          style={{ backgroundColor: '#D9D9D9' }}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-black/10 mb-3 gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
                Monthly Delivery
              </h2>
              {selectedMonth ? (
                <span className="bg-emerald-100 text-[#04342c] text-[10.5px] font-bold px-2 py-0.5 rounded border border-emerald-300 flex items-center gap-1">
                  <span>Month: {monthlyTrendData.find(m => m.key === selectedMonth)?.label || selectedMonth}</span>
                  <button
                    type="button"
                    onClick={() => handleToggleMonth(selectedMonth)}
                    className="hover:text-red-700 cursor-pointer font-black"
                    title="Deselect month"
                  >
                    ✕
                  </button>
                </span>
              ) : (
                <span className="text-[10px] font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                  Available Months ({monthlyTrendData.length})
                </span>
              )}
            </div>

            <div className="flex items-center gap-3 text-[10.5px]">
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#04342c]"></span> Delivered
              </span>
              <span className="flex items-center gap-1 font-semibold text-slate-800">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#f59e0b]"></span> Pending
              </span>
              <span className="flex items-center gap-1.5 font-bold text-red-700">
                <span className="w-3.5 h-0.5 bg-[#dc2626] rounded-full"></span> Flow Line
              </span>
            </div>
          </div>

          {/* Monthly Stacked Column Chart with Flow Line */}
          <div className="relative h-64 sm:h-72 w-full flex items-end justify-between pt-5 px-2 pb-7 border-b border-black/10">
            {monthlyTrendData.length > 1 && (
              <div className="absolute inset-x-2 top-5 bottom-7 pointer-events-none z-10 overflow-hidden">
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="w-full h-full overflow-hidden"
                >
                  <path
                    d={monthlyFlowPath}
                    fill="none"
                    stroke="#dc2626"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                    className="transition-all duration-200"
                  />
                </svg>
                {/* HTML Round Vertex Dots: z-10, 1 layer below column bars */}
                {activeMonthlyPoints.map((p, pIdx) => (
                  <div
                    key={pIdx}
                    className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none z-10 flex items-center justify-center transition-all"
                    style={{ left: `${p.x}%`, top: `${p.y}%` }}
                  >
                    <div
                      className={`rounded-full bg-[#dc2626] ring-2 ring-white shadow-2xs transition-all ${
                        hoveredMonthIndex === pIdx ? 'w-2.5 h-2.5 scale-125' : 'w-2 h-2'
                      }`}
                    />
                  </div>
                ))}
              </div>
            )}

            {monthlyTrendData.map((m, idx) => {
              const hasBoth = m.delKg > 0 && m.pendKg > 0;
              const totalHeightPercent =
                m.totalKg > 0
                  ? Math.max(hasBoth ? 25 : 12, Math.min(88, Math.round((m.totalKg / maxMonthlyVolume) * 88)))
                  : 0;
              const isHovered = hoveredMonthIndex === idx;
              const isSelected = selectedMonth === m.key;

              return (
                <div
                  key={m.key}
                  onClick={() => handleToggleMonth(m.key)}
                  className={`flex-1 flex flex-col items-center h-full justify-end relative cursor-pointer mx-1 group rounded-t transition-all ${
                    isSelected ? 'ring-2 ring-[#04342c] bg-white/40' : 'hover:bg-black/5'
                  }`}
                  onMouseEnter={() => setHoveredMonthIndex(idx)}
                  onMouseLeave={() => setHoveredMonthIndex(null)}
                  title={isSelected ? `Click to deselect ${m.label}` : `Click to filter whole dashboard by ${m.label}`}
                >
                  {isHovered && (
                    <div className="absolute -top-16 z-40 pointer-events-none bg-slate-900 text-white text-[10px] rounded-lg px-3 py-1.5 shadow-xl whitespace-nowrap flex flex-col items-center font-sans border border-slate-700 animate-in fade-in zoom-in-95 duration-100">
                      <span className="font-bold text-slate-200 border-b border-slate-700/80 pb-0.5 mb-1 w-full text-center">
                        {m.label} · {formatWeightDisplay(m.totalKg, true)} ({m.totalBatches} {m.totalBatches === 1 ? 'Batch' : 'Batches'})
                      </span>
                      <div className="flex items-center gap-3 text-[10px]">
                        <span className="font-bold text-emerald-300 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                          Del: {formatWeightDisplay(m.delKg, true)} ({m.delBatches})
                        </span>
                        <span className="font-bold text-amber-300 flex items-center gap-1">
                          <span className="w-2 h-2 rounded-full bg-amber-400"></span>
                          Pend: {formatWeightDisplay(m.pendKg, true)} ({m.pendBatches})
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Monthly Stacked Bar (without top notch KG badge) */}
                  <div className="flex items-end justify-center w-full h-full relative z-20">
                    {m.totalKg > 0 ? (
                      <div
                        className={`chart-grow-y w-full max-w-[42px] sm:max-w-[48px] rounded-t-md overflow-hidden flex flex-col shadow-xs transition-all duration-300 group-hover:brightness-105 ring-1 ring-black/10 ${
                          liveDiff?.changedMonths.has(m.key) ? 'live-shine-active ring-2 ring-emerald-500' : ''
                        }`}
                        style={{
                          height: `${totalHeightPercent}%`,
                          minHeight: hasBoth ? '48px' : '22px',
                        }}
                      >
                        {m.pendKg > 0 && (
                          <div
                            className="w-full flex items-center justify-center py-1 px-0.5 select-none relative shrink-0 overflow-hidden"
                            style={{
                              flex: m.delKg > 0 ? `${Math.max(m.pendKg, m.totalKg * 0.35)} 1 0` : '1 1 0',
                              backgroundColor: '#f59e0b',
                              minHeight: '22px',
                            }}
                          >
                            <span className="text-[9px] sm:text-[10px] font-black text-amber-950 leading-none text-center drop-shadow-xs px-0.5 whitespace-nowrap">
                              {formatWeightDisplay(m.pendKg, false)}
                            </span>
                          </div>
                        )}

                        {m.delKg > 0 && (
                          <div
                            className="w-full flex-1 flex items-center justify-center py-1 px-0.5 select-none relative shrink-0 overflow-hidden"
                            style={{
                              flex: m.pendKg > 0 ? `${Math.max(m.delKg, m.totalKg * 0.35)} 1 0` : '1 1 0',
                              backgroundColor: '#04342c',
                              minHeight: '22px',
                            }}
                          >
                            <span className="text-[9px] sm:text-[10px] font-bold text-emerald-100 leading-none text-center drop-shadow-xs px-0.5 whitespace-nowrap">
                              {formatWeightDisplay(m.delKg, false)}
                            </span>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="w-full max-w-[42px] sm:max-w-[48px] h-1.5 bg-slate-400/70 rounded-full" />
                    )}
                  </div>

                  <span className="absolute -bottom-5 text-[9.5px] font-bold text-slate-800 whitespace-nowrap">
                    {m.label}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // 3. Render Top Development Delivery (Left) & Greige Delivered for customers (Right)
  const renderCustomerShortPie = () => (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch animate-in fade-in duration-200">
      {/* Left 50% Column: Top Development Delivery with presets [5, 6, 8] & Restored Leader Lines */}
      <SvgPieChart
        title={`Top ${devLimit} Development Delivery`}
        icon={<PieChartIcon className="w-4 h-4 text-[#04342c]" />}
        totalKg={topDevelopments.totalPeriodDeliveredKg}
        totalLabel="Total"
        centerTopText={`TOP ${devLimit}`}
        items={topDevelopments.items}
        selectedId={developmentFilter}
        onSelectId={setDevelopmentFilter}
        onClearFilter={() => setDevelopmentFilter('')}
        clearButtonLabel="Clear Dev Filter"
        limitOptions={[5, 6, 8]}
        currentLimit={devLimit}
        onLimitChange={setDevLimit}
        totalAvailableCount={topDevelopments.totalActiveDevs}
        itemNoun="developments"
        emptyMessage="No delivered items in filtered date range."
        shineActive={Boolean(liveDiff?.chartsUpdated)}
        animateKey={`dev-${devLimit}-${topDevelopments.totalPeriodDeliveredKg}`}
      />

      {/* Right 50% Column: Greige Delivered for customers with presets [5, 6, 8] & Restored Leader Lines */}
      <SvgPieChart
        title="Greige Delivered for customers"
        icon={<Users className="w-4 h-4 text-[#04342c]" />}
        totalKg={greigeDeliveredCustomers.totalDeliveredKg}
        totalLabel="Delivered"
        centerTopText={`TOP ${customerLimit}`}
        items={greigeDeliveredCustomers.items}
        selectedId={customerFilter}
        onSelectId={setCustomerFilter}
        onClearFilter={() => setCustomerFilter('')}
        clearButtonLabel="Clear Customer Filter"
        limitOptions={[5, 6, 8]}
        currentLimit={customerLimit}
        onLimitChange={setCustomerLimit}
        totalAvailableCount={greigeDeliveredCustomers.totalCustomers}
        itemNoun="customers"
        emptyMessage="No customer deliveries recorded for this period."
        shineActive={Boolean(liveDiff?.chartsUpdated)}
        animateKey={`cust-${customerLimit}-${greigeDeliveredCustomers.totalDeliveredKg}`}
      />
    </div>
  );

  // 4. Render Monthly Delivery Calendar
  const renderCalendar = () => (
    <DeliveryCalendar
      records={records}
      selectedDate={selectedCalendarDate}
      onSelectDate={setSelectedCalendarDate}
      holidays={holidays}
      onUpdateHoliday={onUpdateHoliday}
      isAdmin={isAdmin}
    />
  );

  // 5. Render Public Fabric Delivery Database Table
  const renderDataTable = () => (
    <div className="bg-white rounded-lg border border-slate-200 shadow-2xs overflow-hidden">
      {/* Table Header with Search and Status Filter */}
      <div className="p-3.5 border-b border-slate-200 bg-slate-50/70 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2">
            <Database className="w-4 h-4 text-[#04342c]" />
            <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider">
              Fabric Delivery Database
            </h3>
          </div>
          {customerFilter && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 text-[11px] font-bold border border-blue-300 shadow-2xs">
              <span>Customer: {customerFilter}</span>
              <button
                type="button"
                onClick={() => setCustomerFilter('')}
                className="hover:text-red-700 ml-0.5 cursor-pointer font-black"
                title="Clear Customer Filter"
              >
                ✕
              </button>
            </span>
          )}
          {developmentFilter && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-[#04342c] text-[11px] font-bold border border-emerald-300 shadow-2xs">
              <span>Dev: {developmentFilter}</span>
              <button
                type="button"
                onClick={() => setDevelopmentFilter('')}
                className="hover:text-red-700 ml-0.5 cursor-pointer font-black"
                title="Clear Development Filter"
              >
                ✕
              </button>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Status Filter Tabs */}
          <div className="flex items-center bg-white border border-slate-200 rounded-md p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTableStatusTab('All')}
              className={`px-2.5 py-1 rounded font-semibold transition-colors cursor-pointer ${
                tableStatusTab === 'All'
                  ? 'bg-[#04342c] text-white font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              All ({filteredRecords.length})
            </button>
            <button
              type="button"
              onClick={() => setTableStatusTab('Delivered')}
              className={`px-2.5 py-1 rounded font-semibold transition-colors cursor-pointer ${
                tableStatusTab === 'Delivered'
                  ? 'bg-emerald-700 text-white font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Delivered ({summary.deliveredBatches})
            </button>
            <button
              type="button"
              onClick={() => setTableStatusTab('Pending')}
              className={`px-2.5 py-1 rounded font-semibold transition-colors cursor-pointer ${
                tableStatusTab === 'Pending'
                  ? 'bg-amber-600 text-white font-bold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Pending ({summary.pendingBatches})
            </button>
          </div>

          {/* Public Search Input: Batch, Dev, Customer */}
          <div className="relative min-w-[200px] sm:min-w-[260px] w-full sm:w-auto">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search batch, dev, customer..."
              className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-200 rounded-md text-xs text-slate-800 placeholder-slate-400 focus:outline-hidden focus:ring-1 focus:ring-[#04342c] focus:border-[#04342c]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Public Database Table */}
      <div className="overflow-x-auto w-full">
        <table className="w-full text-left text-xs min-w-[720px]">
          <thead className="bg-[#04342c] text-white uppercase text-[10.5px] font-semibold tracking-wider">
            <tr>
              <th className="py-2.5 px-3">Development</th>
              <th className="py-2.5 px-3">Customer</th>
              <th className="py-2.5 px-3">Batch</th>
              <th className="py-2.5 px-3 text-right">KG Qty</th>
              <th className="py-2.5 px-3 text-center">Status</th>
              <th className="py-2.5 px-3">Delivered Date and time</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-slate-800">
            {publicDatabaseRecords.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-slate-400 font-medium text-xs">
                  No fabric records match your search or filter.
                </td>
              </tr>
            ) : (
              publicDatabaseRecords.map(rec => {
                const isDelivered = rec.status === 'Delivered';
                const isHold = rec.priority === 'Hold';
                const isRowChanged = liveDiff?.changedRecordIds.has(rec.id);
                return (
                  <tr
                    key={rec.id}
                    className={`hover:bg-slate-50 transition-colors ${
                      isRowChanged ? 'live-shine-active bg-emerald-50/70' : ''
                    }`}
                  >
                    {/* Development */}
                    <td className="py-2.5 px-3 font-bold text-slate-900 font-mono tracking-tight whitespace-nowrap">
                      {rec.development}
                    </td>

                    {/* Customer */}
                    <td className="py-2.5 px-3 font-medium text-slate-800">
                      <div className="flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span
                          className="truncate max-w-[160px] sm:max-w-[200px]"
                          title={rec.customerName || 'Other customer'}
                        >
                          {rec.customerName || 'Other customer'}
                        </span>
                      </div>
                    </td>

                    {/* Batch & Grade in Appropriate Format */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold text-[#04342c]">{rec.batch}</span>
                        {(() => {
                          const g = resolveDeliveryGrade(rec);
                          const pillClass =
                            g === 'Sample'
                              ? 'bg-purple-50 text-purple-700 border-purple-200'
                              : g === 'B'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : g === 'C'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : g === 'D'
                              ? 'bg-rose-50 text-rose-700 border-rose-200'
                              : 'bg-slate-100 text-slate-700 border-slate-300';
                          return (
                            <span
                              className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded tracking-wide uppercase border ${pillClass}`}
                              title={`Grade: ${getDeliveryGradeLabel(g)}`}
                            >
                              {g === 'Sample' ? 'Sample' : `Gr ${g}`}
                            </span>
                          );
                        })()}
                      </div>
                    </td>

                    {/* KG Qty */}
                    <td className="py-2.5 px-3 text-right font-black text-slate-900 font-mono whitespace-nowrap">
                      {formatWeightDisplay(rec.kgQty, true)}
                    </td>

                    {/* Status */}
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      {isDelivered ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>Delivered</span>
                        </span>
                      ) : isHold ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-orange-100 text-orange-800 border border-orange-200">
                          <PauseCircle className="w-3 h-3 text-orange-600 shrink-0" />
                          <span>Hold</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                          <Clock className="w-3 h-3 text-amber-600 shrink-0" />
                          <span>Pending</span>
                        </span>
                      )}
                    </td>

                    {/* Delivered Date and Time in Appropriate Format */}
                    <td className="py-2.5 px-3 whitespace-nowrap">
                      {isDelivered && rec.deliveredAt ? (
                        (() => {
                          const parsed = formatDeliveredDateTime(rec.deliveredAt);
                          if (!parsed) {
                            return (
                              <span className="font-mono text-slate-700 text-[11px] font-medium">
                                {rec.deliveredAt}
                              </span>
                            );
                          }
                          return (
                            <div className="flex items-center gap-2">
                              <div className="flex items-center gap-1 text-slate-800 font-bold text-xs">
                                <Calendar className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>{parsed.dateStr}</span>
                              </div>
                              {parsed.timeStr && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-800 border border-emerald-200 font-mono text-[10px] font-bold">
                                  {parsed.timeStr}
                                </span>
                              )}
                            </div>
                          );
                        })()
                      ) : isDelivered ? (
                        <span className="text-emerald-700 font-mono text-xs font-semibold">Delivered</span>
                      ) : (
                        <span className="text-slate-400 font-mono text-xs italic">-</span>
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
  );

  const DEFAULT_ORDER: DashboardSectionId[] = [
    'summary_cards',
    'trend_chart',
    'customer_short_pie',
    'calendar',
    'data_table',
  ];

  const activeOrder =
    sectionOrder && sectionOrder.length === DEFAULT_ORDER.length ? sectionOrder : DEFAULT_ORDER;

  return (
    <div className="space-y-4">
      {/* Sticky Filter Header with Active Filter Indicators and Reset Button */}
      {!hideFilterRow && (
        <div className="sticky top-0 z-50 bg-slate-100/98 backdrop-blur-md pt-1 pb-2 border-b border-slate-200/90 shadow-xs space-y-2 transition-all">
          {onOpenBillboard && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded-md shadow-2xs text-xs">
              <div className="flex items-center gap-2.5 flex-wrap">
                <span className="font-bold text-[#04342c] uppercase tracking-wider text-[11px]">
                  Live Dispatch Overview
                </span>
                {lastSyncedAt && (
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    Synced: {lastSyncedAt}
                  </span>
                )}
                {liveDiff?.hasAnyChange && (
                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-900 border border-emerald-300 font-mono text-[10.5px] font-bold">
                    +{liveDiff.changeCount} Live Update
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {onManualRefresh && (
                  <button
                    type="button"
                    onClick={onManualRefresh}
                    className="px-2.5 py-1 rounded border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap shrink-0"
                    title="Refresh live production data"
                  >
                    <RefreshCw className={`w-3 h-3 text-[#04342c] ${isRefreshing ? 'animate-spin' : ''}`} />
                    <span>Sync</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenBillboard}
                  className="px-3 py-1 rounded bg-[#04342c] hover:bg-[#032620] text-white text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-xs whitespace-nowrap shrink-0"
                  title="Open fullscreen live factory billboard view"
                >
                  <Monitor className="w-3.5 h-3.5 text-emerald-300" />
                  <span>Live Billboard</span>
                </button>
              </div>
            </div>
          )}

          <DateFilterRow
            filter={dateFilter}
            onFilterChange={onFilterChange}
            developmentFilter={developmentFilter}
            onDevelopmentFilterChange={setDevelopmentFilter}
            availableDevelopments={availableDevelopments}
            searchQuery={searchQuery}
            onSearchQueryChange={setSearchQuery}
            records={records}
          />

          {/* Active Filter Chips / Clear All Bar */}
          {(dateFilter.isFiltered || selectedCalendarDate || selectedMonth || developmentFilter || customerFilter || searchQuery) && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 bg-white border border-emerald-200/90 rounded-md text-xs shadow-2xs animate-in fade-in">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="font-bold text-[#04342c] uppercase tracking-wider text-[10px]">
                  Active Filters:
                </span>
                {selectedCalendarDate && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-[#04342c] font-bold border border-emerald-300">
                    <span>Day: {selectedCalendarDate}</span>
                    <button
                      type="button"
                      onClick={() => setSelectedCalendarDate(null)}
                      className="hover:text-red-700 cursor-pointer font-black ml-0.5"
                      title="Remove day filter"
                    >
                      ✕
                    </button>
                  </span>
                )}
                {selectedMonth && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-[#04342c] font-bold border border-emerald-300">
                    <span>Month: {monthlyTrendData.find(m => m.key === selectedMonth)?.label || selectedMonth}</span>
                    <button
                      type="button"
                      onClick={() => handleToggleMonth(selectedMonth)}
                      className="hover:text-red-700 cursor-pointer font-black ml-0.5"
                      title="Remove month filter"
                    >
                      ✕
                    </button>
                  </span>
                )}
                {developmentFilter && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-[#04342c] font-bold border border-emerald-300">
                    <span>Dev: {developmentFilter}</span>
                    <button
                      type="button"
                      onClick={() => setDevelopmentFilter('')}
                      className="hover:text-red-700 cursor-pointer font-black ml-0.5"
                      title="Remove development filter"
                    >
                      ✕
                    </button>
                  </span>
                )}
                {customerFilter && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 font-bold border border-blue-300">
                    <span>Customer: {customerFilter}</span>
                    <button
                      type="button"
                      onClick={() => setCustomerFilter('')}
                      className="hover:text-red-700 cursor-pointer font-black ml-0.5"
                      title="Remove customer filter"
                    >
                      ✕
                    </button>
                  </span>
                )}
                {searchQuery && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold border border-amber-300">
                    <span>Search: "{searchQuery}"</span>
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="hover:text-red-700 cursor-pointer font-black ml-0.5"
                      title="Clear search query"
                    >
                      ✕
                    </button>
                  </span>
                )}
              </div>

              <button
                type="button"
                onClick={handleClearAllFilters}
                className="text-[11px] font-black text-rose-700 hover:text-rose-900 hover:underline flex items-center gap-1 cursor-pointer ml-auto"
                title="Reset all date, day, search, and category filters"
              >
                <FilterX className="w-3.5 h-3.5 text-rose-600" />
                <span>Clear All Filters</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Dynamic Customizable Section Layout */}
      {activeOrder.map(sectionId => {
        if (sectionId === 'data_table' && hideDataTable) return null;
        switch (sectionId) {
          case 'summary_cards':
            return <React.Fragment key="summary_cards">{renderSummaryCards()}</React.Fragment>;
          case 'trend_chart':
            return (
              <React.Fragment key="trend_chart">
                {renderTrendChart()}
                {extraCharts}
              </React.Fragment>
            );
          case 'customer_short_pie':
            return <React.Fragment key="customer_short_pie">{renderCustomerShortPie()}</React.Fragment>;
          case 'calendar':
            return <React.Fragment key="calendar">{renderCalendar()}</React.Fragment>;
          case 'data_table':
            return <React.Fragment key="data_table">{renderDataTable()}</React.Fragment>;
          default:
            return null;
        }
      })}
    </div>
  );
};
