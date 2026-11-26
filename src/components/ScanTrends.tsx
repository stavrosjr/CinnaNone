import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import type { ProductType, ScanVerdict } from '../types/allergen';

export interface EvaluatedScanRow {
  barcode: string;
  productName: string;
  productType: ProductType;
  verdict: ScanVerdict;
  scannedAt: string;
}

interface ScanTrendsProps {
  rows: EvaluatedScanRow[];
  selectedCategory: ProductType | 'All';
  onSelectCategory: (category: ProductType | 'All') => void;
}

type TimeRange = '7d' | '30d' | 'all';

interface CategoryDatum {
  category: ProductType;
  shortName: string;
  count: number;
  safeCount: number;
  avoidCount: number;
}

interface TimelineDatum {
  dateKey: string;
  label: string;
  safe: number;
  caution: number;
  avoid: number;
}

const SHORT_CATEGORY_LABELS: Record<ProductType, string> = {
  'Biscuits & Cakes': 'Biscuits & Cakes',
  'Bread & Bakery': 'Bread & Bakery',
  'Cereals & Breakfast': 'Cereals',
  'Chocolate & Confectionery': 'Chocolate & Sweets',
  'Sauces & Condiments': 'Sauces',
  'Dairy & Alternatives': 'Dairy & Alt.',
  'Snacks & Crisps': 'Snacks',
  'Drinks & Teas': 'Drinks & Teas',
  'Meals & Ready Foods': 'Meals',
  'Baking & Pantry': 'Baking & Pantry',
  'Toiletries & Skincare': 'Toiletries',
  'Oral Care & Lip Balm': 'Oral Care',
  'Medicines & Supplements': 'Meds & Vit.',
  Other: 'Other',
};

function toDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatAxisDate(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1);
  return dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export const ScanTrends: React.FC<ScanTrendsProps> = ({
  rows,
  selectedCategory,
  onSelectCategory,
}) => {
  const [timeRange, setTimeRange] = useState<TimeRange>('30d');

  const rangedRows = useMemo(() => {
    if (timeRange === 'all') return rows;
    const days = timeRange === '7d' ? 7 : 30;
    const cutoff = Date.now() - days * 86400 * 1000;
    return rows.filter((r) => {
      const t = new Date(r.scannedAt).getTime();
      return Number.isNaN(t) ? true : t >= cutoff;
    });
  }, [rows, timeRange]);

  const summary = useMemo(() => {
    const total = rangedRows.length;
    const safe = rangedRows.filter((r) => r.verdict === 'safe').length;
    const avoid = rangedRows.filter((r) => r.verdict === 'avoid').length;
    const caution = rangedRows.filter(
      (r) => r.verdict === 'hidden_risk' || r.verdict === 'may_contain'
    ).length;
    const safePct = total > 0 ? Math.round((safe / total) * 100) : 0;

    const typeCounts = new Map<ProductType, number>();
    for (const r of rangedRows) {
      typeCounts.set(r.productType, (typeCounts.get(r.productType) || 0) + 1);
    }
    let topCategory: string = '—';
    let topCount = 0;
    for (const [cat, cnt] of typeCounts.entries()) {
      if (cnt > topCount) {
        topCount = cnt;
        topCategory = cat;
      }
    }

    return { total, safe, avoid, caution, safePct, topCategory };
  }, [rangedRows]);

  const categoryData = useMemo<CategoryDatum[]>(() => {
    const map = new Map<
      ProductType,
      { count: number; safeCount: number; avoidCount: number }
    >();
    for (const r of rangedRows) {
      const cur = map.get(r.productType) || { count: 0, safeCount: 0, avoidCount: 0 };
      cur.count += 1;
      if (r.verdict === 'safe') cur.safeCount += 1;
      if (r.verdict === 'avoid') cur.avoidCount += 1;
      map.set(r.productType, cur);
    }
    return Array.from(map.entries())
      .map(([category, stats]) => ({
        category,
        shortName: SHORT_CATEGORY_LABELS[category] || category,
        count: stats.count,
        safeCount: stats.safeCount,
        avoidCount: stats.avoidCount,
      }))
      .sort((a, b) => b.count - a.count);
  }, [rangedRows]);

  const timelineData = useMemo<TimelineDatum[]>(() => {
    const dayMap = new Map<string, { safe: number; caution: number; avoid: number }>();
    for (const r of rangedRows) {
      const key = toDateKey(r.scannedAt);
      const cur = dayMap.get(key) || { safe: 0, caution: 0, avoid: 0 };
      if (r.verdict === 'safe') {
        cur.safe += 1;
      } else if (r.verdict === 'avoid') {
        cur.avoid += 1;
      } else if (r.verdict === 'hidden_risk' || r.verdict === 'may_contain') {
        cur.caution += 1;
      }
      dayMap.set(key, cur);
    }

    return Array.from(dayMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([dateKey, counts]) => ({
        dateKey,
        label: formatAxisDate(dateKey),
        safe: counts.safe,
        caution: counts.caution,
        avoid: counts.avoid,
      }));
  }, [rangedRows]);

  if (rows.length === 0) {
    return (
      <section className="bg-white rounded-2xl p-5 border border-[#EAE4D9] shadow-xs text-center space-y-1.5">
        <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] text-[#146C43] flex items-center justify-center mx-auto">
          <BarChart3 className="w-5 h-5" />
        </div>
        <h3 className="text-sm font-bold text-[#1E2421]">Scan Trends</h3>
        <p className="text-xs text-[#646E68] max-w-xs mx-auto">
          Scan a few products to see your category breakdown and Safe vs Avoid trends over time.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Scan Trends"
      className="bg-white rounded-3xl p-4 border border-[#EAE4D9] shadow-xs space-y-4"
    >
      {/* Header + Time Range Segmented Filter */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div>
          <h3 className="text-sm font-extrabold text-[#1E2421]">Scan Trends</h3>
          <p className="text-[11px] text-[#646E68]">
            Categories &amp; Safe vs Avoid over time
          </p>
        </div>

        <div
          role="group"
          aria-label="Scan trends time range"
          className="inline-flex rounded-xl border border-[#E2DBD0] overflow-hidden bg-[#EFEAE1] p-0.5"
        >
          {(
            [
              { id: '7d', label: '7D' },
              { id: '30d', label: '30D' },
              { id: 'all', label: 'All' },
            ] as const
          ).map((opt) => {
            const active = timeRange === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimeRange(opt.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white text-[#1E2421] shadow-xs'
                    : 'text-[#646E68] hover:text-[#1E2421]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Compact KPI Strip */}
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3">
          <span className="block text-[10px] font-semibold text-[#646E68] uppercase">Total</span>
          <span className="block text-lg font-extrabold text-[#1E2421] tabular-nums">
            {summary.total}
          </span>
        </div>

        <div className="rounded-2xl bg-[#E7F2EC] p-3">
          <span className="block text-[10px] font-semibold text-[#146C43] uppercase">Safe</span>
          <span className="block text-lg font-extrabold text-[#146C43] tabular-nums">
            {summary.safe}{' '}
            <span className="text-[11px] font-semibold opacity-80">({summary.safePct}%)</span>
          </span>
        </div>

        <div className="rounded-2xl bg-[#C85A28]/12 p-3">
          <span className="block text-[10px] font-semibold text-[#B04819] uppercase">Avoid</span>
          <span className="block text-lg font-extrabold text-[#B04819] tabular-nums">
            {summary.avoid}
          </span>
        </div>
      </div>

      {/* Two Recharts Visualisations */}
      {rangedRows.length === 0 ? (
        <div className="rounded-2xl bg-[#FAF7F2] p-4 text-center text-xs text-[#646E68]">
          No scans in this window. Switch to &ldquo;All&rdquo; to view older scans.
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Chart 1: Product Categories */}
          <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-[#1E2421]">
                Product Categories
              </h4>
              {selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => onSelectCategory('All')}
                  className="text-[11px] font-semibold text-[#146C43] underline"
                >
                  Clear filter
                </button>
              )}
            </div>
            <p className="text-[10px] text-[#646E68]">
              Tap a bar to filter your scan history
            </p>

            <div className="h-[210px] w-full pt-1">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={categoryData}
                  layout="vertical"
                  margin={{ top: 4, right: 14, left: 0, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4DDD0" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fill: '#646E68', fontSize: 10 }}
                    axisLine={{ stroke: '#DDD6C9' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={108}
                    tick={{ fill: '#1E2421', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#EFEAE1' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#DDD6C9',
                      borderRadius: '12px',
                      fontSize: '11px',
                    }}
                    formatter={(value, _name, item) => {
                      const payload = item?.payload as CategoryDatum | undefined;
                      if (!payload) return [value, 'Items'];
                      return [
                        `${value} items (${payload.safeCount} safe · ${payload.avoidCount} avoid)`,
                        payload.category,
                      ];
                    }}
                  />
                  <Bar
                    dataKey="count"
                    radius={[0, 8, 8, 0]}
                    barSize={18}
                    onClick={(entry) => {
                      const cat = (entry as unknown as CategoryDatum)?.category;
                      if (cat) {
                        onSelectCategory(selectedCategory === cat ? 'All' : cat);
                      }
                    }}
                    className="cursor-pointer"
                  >
                    {categoryData.map((entry) => {
                      const isDimmed =
                        selectedCategory !== 'All' && selectedCategory !== entry.category;
                      return (
                        <Cell
                          key={entry.category}
                          fill={isDimmed ? '#A7C4B7' : '#146C43'}
                        />
                      );
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: Safe vs Avoid Over Time */}
          <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 space-y-1.5">
            <div>
              <h4 className="text-xs font-bold text-[#1E2421]">
                Safe vs Avoid Over Time
              </h4>
              <p className="text-[10px] text-[#646E68]">
                Daily Safe, Caution, and Avoid results
              </p>
            </div>

            <div className="h-[200px] w-full pt-1">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={timelineData}
                  margin={{ top: 4, right: 8, left: -20, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E4DDD0" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#646E68', fontSize: 10 }}
                    axisLine={{ stroke: '#DDD6C9' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#646E68', fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#EFEAE1' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#DDD6C9',
                      borderRadius: '12px',
                      fontSize: '11px',
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }}
                    iconType="circle"
                  />
                  <Bar
                    dataKey="safe"
                    name="Safe"
                    stackId="verdicts"
                    fill="#146C43"
                    maxBarSize={32}
                  />
                  <Bar
                    dataKey="caution"
                    name="Caution"
                    stackId="verdicts"
                    fill="#D97706"
                    maxBarSize={32}
                  />
                  <Bar
                    dataKey="avoid"
                    name="Avoid"
                    stackId="verdicts"
                    fill="#C85A28"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={32}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
