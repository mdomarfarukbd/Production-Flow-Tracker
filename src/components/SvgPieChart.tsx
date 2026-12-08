import React, { useMemo, useState } from 'react';
import { Package } from 'lucide-react';
import { formatWeightDisplay } from './PublicDashboard';

export interface PieChartSliceItem {
  id: string;
  label: string;
  value: number; // in KG
  pctOfTotal: number;
  sublabel?: string; // e.g. "8 batches"
  color: string;
}

interface SvgPieChartProps {
  title: string;
  icon: React.ReactNode;
  totalKg: number;
  totalLabel?: string;
  centerTopText: string;
  items: PieChartSliceItem[];
  selectedId: string;
  onSelectId: (id: string) => void;
  emptyMessage?: string;
  onClearFilter?: () => void;
  clearButtonLabel?: string;
  limitOptions?: number[];
  currentLimit?: number;
  onLimitChange?: (limit: number) => void;
  totalAvailableCount?: number;
  itemNoun?: string;
  shineActive?: boolean;
  animateKey?: string | number;
}

interface PositionedSlice extends PieChartSliceItem {
  fraction: number;
  angle: number;
  startAngle: number;
  endAngle: number;
  midAngle: number;
  isRight: boolean;
  lx1: number;
  ly1: number;
  lx2: number;
  lx3: number;
  adjustedY: number;
  naturalY: number;
}

export const SvgPieChart: React.FC<SvgPieChartProps> = ({
  title,
  icon,
  totalKg,
  totalLabel = 'Total',
  centerTopText,
  items,
  selectedId,
  onSelectId,
  emptyMessage = 'No data recorded for this period.',
  onClearFilter,
  clearButtonLabel = 'Clear Filter',
  limitOptions,
  currentLimit,
  onLimitChange,
  totalAvailableCount,
  itemNoun = 'items',
  shineActive = false,
  animateKey,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // Geometry configuration
  const cx = 200;
  const cy = 105;
  const R = 56;
  const r = 24; // inner radius for donut
  const minY = 14;
  const maxY = 196;
  const MIN_LABEL_GAP = 20; // guarantees up to 8 labels on one side never collide vertically

  // Slices trigonometric geometry with non-overlapping leader lines
  const pieSlices = useMemo<PositionedSlice[]>(() => {
    const itemsSum = items.reduce((sum, it) => sum + Math.max(0, it.value), 0);
    const total = Math.max(totalKg || 0, itemsSum) || 1;
    let currentAngle = -Math.PI / 2; // start at 12 o'clock (-90 deg)

    // Ensure tiny non-zero slices (> 0 KG) remain visibly rendered on the donut ring
    const MIN_ARC_RAD = 0.032; // ~1.8 deg
    const rawAngles = items.map(item => (Math.max(0, item.value) / total) * 2 * Math.PI);
    const deficit = rawAngles.reduce(
      (acc, a, i) => (items[i].value > 0 && a < MIN_ARC_RAD ? acc + (MIN_ARC_RAD - a) : acc),
      0
    );
    const donorTotal = rawAngles.reduce((acc, a) => (a > 0.15 ? acc + a : acc), 0);
    const visualAngles = rawAngles.map((a, i) => {
      if (items[i].value <= 0) return 0;
      if (a < MIN_ARC_RAD) return MIN_ARC_RAD;
      if (deficit > 0 && donorTotal > deficit && a > 0.15) {
        return a - deficit * (a / donorTotal);
      }
      return a;
    });

    // Step 1: Base trigonometric calculations
    const rawSlices = items.map((item, idx) => {
      const fraction = Math.max(0, item.value) / total;
      const angle = visualAngles[idx];
      const startAngle = currentAngle;
      const endAngle = currentAngle + angle;
      const midAngle = currentAngle + angle / 2;
      currentAngle = endAngle;

      // Assign to left or right hemisphere based on cosine
      const isRight = Math.cos(midAngle) >= 0;

      // Slice perimeter connection point
      const lx1 = cx + (R + 2) * Math.cos(midAngle);
      const ly1 = cy + (R + 2) * Math.sin(midAngle);

      return {
        ...item,
        fraction,
        angle,
        startAngle,
        endAngle,
        midAngle,
        isRight,
        lx1,
        ly1,
        naturalY: ly1,
        adjustedY: ly1,
        lx2: isRight ? cx + R + 18 : cx - R - 18,
        lx3: isRight ? Math.min(380, cx + R + 38) : Math.max(20, cx - R - 38),
      };
    });

    // Step 2: Assign leader lines to ALL non-zero slices in Top N (so Top 5 / Top 6 / Top 8 all show)
    const rightSlices = rawSlices.filter(s => s.isRight && s.value > 0);
    const leftSlices = rawSlices.filter(s => !s.isRight && s.value > 0);

    // Anti-collision relaxation solver for each hemisphere
    const solveSideCollision = (slicesOnSide: typeof rawSlices, isRightSide: boolean) => {
      if (slicesOnSide.length === 0) return [];
      if (slicesOnSide.length === 1) {
        const s = slicesOnSide[0];
        const adjustedY = Math.max(minY, Math.min(maxY, s.naturalY));
        const lx2 = isRightSide ? cx + R + 18 : cx - R - 18;
        const lx3 = isRightSide ? Math.min(378, lx2 + 20) : Math.max(22, lx2 - 20);
        return [{ ...s, adjustedY, lx2, lx3 }];
      }

      // Sort slices by their natural Y ascending (top to bottom)
      const sorted = [...slicesOnSide].sort((a, b) => a.naturalY - b.naturalY);
      const count = sorted.length;

      const availableHeight = maxY - minY;
      const effectiveGap = Math.min(MIN_LABEL_GAP, Math.max(14, availableHeight / Math.max(1, count - 1)));

      // Initialize with natural Y clamped
      const positions = sorted.map(s => Math.max(minY, Math.min(maxY, s.naturalY)));

      // Pass 1: Forward downward push
      for (let i = 1; i < count; i++) {
        if (positions[i] < positions[i - 1] + effectiveGap) {
          positions[i] = positions[i - 1] + effectiveGap;
        }
      }

      // Pass 2: Backward upward pull
      if (positions[count - 1] > maxY) {
        positions[count - 1] = maxY;
        for (let i = count - 2; i >= 0; i--) {
          if (positions[i] > positions[i + 1] - effectiveGap) {
            positions[i] = positions[i + 1] - effectiveGap;
          }
        }
      }

      // Pass 3: Clamp top cleanly without overflowing bottom
      if (positions[0] < minY) {
        positions[0] = minY;
        for (let i = 1; i < count; i++) {
          if (positions[i] < positions[i - 1] + effectiveGap) {
            positions[i] = Math.min(maxY, positions[i - 1] + effectiveGap);
          }
        }
      }

      return sorted.map((s, idx) => {
        const adjustedY = positions[idx];
        const lx2 = isRightSide ? cx + R + 18 : cx - R - 18;
        const lx3 = isRightSide ? Math.min(378, lx2 + 20) : Math.max(22, lx2 - 20);
        return {
          ...s,
          adjustedY,
          lx2,
          lx3,
        };
      });
    };

    const solvedRight = solveSideCollision(rightSlices, true);
    const solvedLeft = solveSideCollision(leftSlices, false);

    const map = new Map<string, PositionedSlice>();
    solvedRight.forEach(s => map.set(s.id, s));
    solvedLeft.forEach(s => map.set(s.id, s));

    return rawSlices.map(s => map.get(s.id) || { ...s, adjustedY: s.naturalY });
  }, [items, totalKg]);

  return (
    <div
      className={`bg-white rounded-lg border border-slate-200 shadow-2xs p-3.5 sm:p-4 flex flex-col justify-between h-full transition-all duration-300 ${
        shineActive ? 'live-shine-active border-emerald-400' : ''
      }`}
    >
      <div>
        {/* Header */}
        <div className="flex items-center justify-between pb-2 border-b border-slate-100 mb-2 gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {icon}
            <h3 className="text-xs font-bold text-[#04342c] uppercase tracking-wider truncate">
              {title}
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {totalAvailableCount !== undefined && totalAvailableCount > 0 && currentLimit !== undefined && totalAvailableCount < currentLimit && (
              <span
                className="text-[10px] font-semibold text-slate-500 bg-slate-100 border border-slate-200 px-1.5 py-0.5 rounded"
                title={`Only ${totalAvailableCount} ${itemNoun} have deliveries in the selected period`}
              >
                All {totalAvailableCount} shown
              </span>
            )}
            {/* Flexible Limit Switcher (Top 5 / Top 6 / Top 8) */}
            {limitOptions && onLimitChange && (
              <div className="flex items-center gap-0.5 bg-slate-100 p-0.5 rounded text-[10px] font-bold">
                {limitOptions.map(lim => (
                  <button
                    key={lim}
                    type="button"
                    onClick={() => onLimitChange(lim)}
                    className={`px-1.5 py-0.5 rounded transition-all cursor-pointer ${
                      currentLimit === lim
                        ? 'bg-[#04342c] text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                    title={`Show top ${lim} ${itemNoun}`}
                  >
                    Top {lim}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {items.length === 0 ? (
          <div className="py-12 flex flex-col items-center justify-center text-center text-slate-400">
            <Package className="w-8 h-8 text-slate-300 mb-1" />
            <p className="text-xs font-medium">{emptyMessage}</p>
          </div>
        ) : (
          <div className="flex flex-col items-center">
            {/* SVG Donut Chart with Restored Leader Lines & Collision-Free Formatted Labels */}
            <div className="w-full max-w-[420px] h-[200px] relative select-none">
              <svg
                viewBox="0 0 400 210"
                className="w-full h-full overflow-visible transition-all duration-300"
              >
                <g key={animateKey ?? `${items.length}-${totalKg}`} className="pie-grow-in">
                {pieSlices.length === 1 ? (
                  <g
                    className="cursor-pointer transition-transform"
                    onClick={() => onSelectId(selectedId === pieSlices[0].id ? '' : pieSlices[0].id)}
                  >
                    <circle
                      cx={cx}
                      cy={cy}
                      r={R}
                      fill={pieSlices[0].color}
                      className="transition-opacity hover:opacity-95"
                    />
                    <circle cx={cx} cy={cy} r={r} fill="#ffffff" />
                    {/* Leader Line for single item */}
                    <line x1={cx + R} y1={cy} x2={cx + R + 30} y2={cy} stroke="#94a3b8" strokeWidth="1.2" />
                    <text x={cx + R + 35} y={cy + 3.5} className="text-[10px] font-bold fill-slate-800">
                      <tspan fill={pieSlices[0].color}>{pieSlices[0].label}</tspan> 100%
                    </text>
                  </g>
                ) : (
                  pieSlices.map(slice => {
                    const isSelected = selectedId === slice.id;
                    const isHovered = hoveredId === slice.id;
                    const currentR = isSelected ? R + 4 : isHovered ? R + 2 : R;

                    const x1 = cx + currentR * Math.cos(slice.startAngle);
                    const y1 = cy + currentR * Math.sin(slice.startAngle);
                    const x2 = cx + currentR * Math.cos(slice.endAngle);
                    const y2 = cy + currentR * Math.sin(slice.endAngle);

                    const xi1 = cx + r * Math.cos(slice.startAngle);
                    const yi1 = cy + r * Math.sin(slice.startAngle);
                    const xi2 = cx + r * Math.cos(slice.endAngle);
                    const yi2 = cy + r * Math.sin(slice.endAngle);

                    const largeArcFlag = slice.endAngle - slice.startAngle > Math.PI ? 1 : 0;
                    const pathData = `M ${x1} ${y1} A ${currentR} ${currentR} 0 ${largeArcFlag} 1 ${x2} ${y2} L ${xi2} ${yi2} A ${r} ${r} 0 ${largeArcFlag} 0 ${xi1} ${yi1} Z`;

                    // Leader Line endpoints with flexible curve geometry
                    const lx1 = cx + (currentR + 1) * Math.cos(slice.midAngle);
                    const ly1 = cy + (currentR + 1) * Math.sin(slice.midAngle);
                    const elbowDist = currentR + 12;
                    const ex = cx + elbowDist * Math.cos(slice.midAngle);
                    const ey = cy + elbowDist * Math.sin(slice.midAngle);
                    const ly3 = slice.adjustedY;
                    const hx = slice.isRight ? Math.max(cx + R + 22, ex + 6) : Math.min(cx - R - 22, ex - 6);
                    const endX = slice.isRight ? hx + 14 : hx - 14;

                    // Flexible S/C cubic-bezier curve from donut slice to horizontal shelf
                    const leaderCurvePath = `M ${lx1.toFixed(1)} ${ly1.toFixed(1)} C ${ex.toFixed(1)} ${ey.toFixed(1)}, ${(slice.isRight ? hx - 6 : hx + 6).toFixed(1)} ${ly3.toFixed(1)}, ${hx.toFixed(1)} ${ly3.toFixed(1)} L ${endX.toFixed(1)} ${ly3.toFixed(1)}`;

                    // Readable label up to 15 characters
                    const truncated = slice.label.length > 15 ? slice.label.slice(0, 14) + '…' : slice.label;
                    const hasLeaderLine = slice.value > 0;

                    return (
                      <g
                        key={slice.id}
                        className="group cursor-pointer"
                        onMouseEnter={() => setHoveredId(slice.id)}
                        onMouseLeave={() => setHoveredId(null)}
                        onClick={() => onSelectId(isSelected ? '' : slice.id)}
                      >
                        {/* Slice Path */}
                        <path
                          d={pathData}
                          fill={slice.color}
                          stroke="#ffffff"
                          strokeWidth={isSelected ? '2.2' : slice.angle < 0.08 ? '0.6' : '1.5'}
                          className="transition-all duration-200 group-hover:opacity-90"
                        >
                          <title>{`${slice.label}: ${formatWeightDisplay(slice.value, true)} (${slice.pctOfTotal}%)`}</title>
                        </path>

                        {/* Flexible Curved Leader Line with Anchor Dot */}
                        {hasLeaderLine && (
                          <>
                            {/* Anchor dot on slice rim */}
                            <circle
                              cx={lx1}
                              cy={ly1}
                              r={isSelected || isHovered ? 2.2 : 1.6}
                              fill={slice.color}
                              stroke="#ffffff"
                              strokeWidth="0.8"
                              className="transition-all duration-150"
                            />

                            {/* Flexible Leader Curve */}
                            <path
                              d={leaderCurvePath}
                              fill="none"
                              stroke={isSelected ? '#04342c' : isHovered ? slice.color : '#94a3b8'}
                              strokeWidth={isSelected || isHovered ? '1.8' : '1.2'}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              className="transition-all duration-150"
                            />

                            {/* Clean Leader Line Text Label */}
                            <text
                              x={slice.isRight ? endX + 4 : endX - 4}
                              y={ly3 + 3.5}
                              textAnchor={slice.isRight ? 'start' : 'end'}
                              className={`text-[9.5px] font-bold select-none transition-colors ${
                                isSelected
                                  ? 'fill-[#04342c] font-black'
                                  : isHovered
                                  ? 'fill-slate-900 font-bold'
                                  : 'fill-slate-700'
                              }`}
                            >
                              <tspan fill={slice.color} fontWeight="bold">
                                {truncated}
                              </tspan>{' '}
                              {slice.pctOfTotal}%
                            </text>
                          </>
                        )}
                      </g>
                    );
                  })
                )}
                </g>

                {/* Donut Center Display */}
                <circle cx={cx} cy={cy} r={r - 1} fill="#ffffff" />
                {hoveredId || selectedId ? (() => {
                  const activeId = hoveredId || selectedId;
                  const activeSlice = items.find(it => it.id === activeId);
                  if (!activeSlice) return null;
                  const activeName = activeSlice.label.length > 10 ? activeSlice.label.slice(0, 9) + '…' : activeSlice.label;
                  return (
                    <g className="pointer-events-none select-none">
                      <text
                        x={cx}
                        y={cy - 4}
                        textAnchor="middle"
                        className="text-[8px] font-bold fill-slate-600 uppercase tracking-tight"
                      >
                        {activeName}
                      </text>
                      <text
                        x={cx}
                        y={cy + 7}
                        textAnchor="middle"
                        className="text-[10px] font-black fill-[#04342c] font-mono leading-none"
                      >
                        {activeSlice.pctOfTotal}%
                      </text>
                    </g>
                  );
                })() : (
                  <g className="pointer-events-none select-none">
                    <text
                      x={cx}
                      y={cy - 2}
                      textAnchor="middle"
                      className="text-[8.5px] font-bold fill-slate-400 uppercase tracking-wider"
                    >
                      {centerTopText}
                    </text>
                    <text
                      x={cx}
                      y={cy + 8}
                      textAnchor="middle"
                      className="text-[9px] font-black fill-[#04342c] font-mono"
                    >
                      {formatWeightDisplay(totalKg, false)}
                    </text>
                  </g>
                )}
              </svg>
            </div>

            {/* Indexlabel Data Legend Table (2 Columns) */}
            <div className="w-full mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
              {pieSlices.map(slice => {
                const isSelected = selectedId === slice.id;
                const isHovered = hoveredId === slice.id;
                return (
                  <div
                    key={slice.id}
                    onMouseEnter={() => setHoveredId(slice.id)}
                    onMouseLeave={() => setHoveredId(null)}
                    onClick={() => onSelectId(isSelected ? '' : slice.id)}
                    className={`px-2 py-1.5 rounded border transition-all cursor-pointer flex items-center justify-between gap-1.5 ${
                      isSelected
                        ? 'border-[#04342c] bg-emerald-50/90 ring-1 ring-[#04342c]'
                        : isHovered
                        ? 'border-emerald-300 bg-emerald-50/50'
                        : 'border-slate-100 bg-slate-50/70 hover:bg-emerald-50/30'
                    }`}
                    title={`Click to filter by ${slice.label}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 shadow-2xs"
                        style={{ backgroundColor: slice.color }}
                      />
                      <span className="font-mono font-bold text-slate-900 text-[11px] truncate">
                        {slice.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0 text-[10.5px]">
                      <span className="font-mono font-bold text-[#04342c]">
                        {formatWeightDisplay(slice.value, true)}
                      </span>
                      <span className="font-black text-slate-500 font-mono">
                        {slice.pctOfTotal}%
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {selectedId && onClearFilter && (
        <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-end text-[10.5px]">
          <button
            type="button"
            onClick={onClearFilter}
            className="text-[#04342c] font-bold hover:underline cursor-pointer"
          >
            {clearButtonLabel}
          </button>
        </div>
      )}
    </div>
  );
};
