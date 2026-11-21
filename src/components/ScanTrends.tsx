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
      <section className="bg-white rounded-[28px] p-6 border border-[#DDE4DE] shadow-xs text-center space-y-2">
        <div className="w-11 h-11 rounded-2xl bg-[#EFF4F0] text-[#0D6E52] flex items-center justify-center mx-auto">
          <BarChart3 className="w-5 h-5" />
        </div>
        <h3 className="text-base font-semibold text-[#191C1A]">Scan Trends</h3>
        <p className="text-sm text-[#404943] max-w-md mx-auto">
          Scan your first few UK food products to visualize category breakdowns and Safe vs. Avoid trends over time.
        </p>
      </section>
    );
  }

  return (
    <section
      aria-label="Scan Trends"
      className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-5"
    >
      {/* Header + Time Range Segmented Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-lg font-bold text-[#191C1A]">Scan Trends</h3>
          <p className="text-xs text-[#404943] mt-0.5">
            Distribution of product categories and Safe vs. Avoid verdicts over time
          </p>
        </div>

        <div
          role="group"
          aria-label="Scan trends time range"
          className="inline-flex rounded-full border border-[#707973]/50 overflow-hidden bg-white"
        >
          {(
            [
              { id: '7d', label: '7 Days' },
              { id: '30d', label: '30 Days' },
              { id: 'all', label: 'All Time' },
            ] as const
          ).map((opt, idx) => {
            const active = timeRange === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimeRange(opt.id)}
                className={`min-h-[38px] px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  idx > 0 ? 'border-l border-[#707973]/40' : ''
                } ${
                  active
                    ? 'bg-[#D3E8DD] text-[#0E2018]'
                    : 'text-[#404943] hover:bg-[#EFF4F0]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* M3 Tonal KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-[#EFF4F0] p-4">
          <span className="block text-xs text-[#404943]">Scanned Items</span>
          <span className="block text-2xl font-bold text-[#191C1A] tabular-nums mt-1">
            {summary.total}
          </span>
        </div>

        <div className="rounded-2xl bg-[#BCEFD8]/65 p-4">
          <span className="block text-xs text-[#002116]">Safe / Clear</span>
          <span className="block text-2xl font-bold text-[#002116] tabular-nums mt-1">
            {summary.safe}{' '}
            <span className="text-sm font-medium opacity-80">({summary.safePct}%)</span>
          </span>
        </div>

        <div className="rounded-2xl bg-[#FFDAD6]/75 p-4">
          <span className="block text-xs text-[#410002]">Avoid Verdicts</span>
          <span className="block text-2xl font-bold text-[#410002] tabular-nums mt-1">
            {summary.avoid}
          </span>
        </div>

        <div className="rounded-2xl bg-[#EFF4F0] p-4">
          <span className="block text-xs text-[#404943]">Top Category</span>
          <span className="block text-sm font-bold text-[#191C1A] mt-2 truncate">
            {summary.topCategory}
          </span>
        </div>
      </div>

      {/* Two Recharts Visualizations */}
      {rangedRows.length === 0 ? (
        <div className="rounded-2xl bg-[#EFF4F0] p-6 text-center text-xs text-[#404943]">
          No scans recorded in this time window. Switch to &ldquo;All Time&rdquo; to view older scans.
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Chart 1: Product Category Distribution */}
          <div className="rounded-2xl bg-[#F7FAF7] border border-[#E8EEE9] p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-semibold text-[#191C1A]">
                Product Category Distribution
              </h4>
              {selectedCategory !== 'All' && (
                <button
                  type="button"
                  onClick={() => onSelectCategory('All')}
                  className="text-xs font-medium text-[#0D6E52] underline"
                >
                  Clear filter
                </button>
              )}
            </div>
            <p className="text-[11px] text-[#404943]">
              Click a bar to filter your saved scans below by category
            </p>

            <div className="h-[250px] w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={categoryData}
                  layout="vertical"
                  margin={{ top: 4, right: 18, left: 4, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DDE4DE" horizontal={false} />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fill: '#404943', fontSize: 11 }}
                    axisLine={{ stroke: '#C0C9C2' }}
                    tickLine={false}
                  />
                  <YAxis
                    type="category"
                    dataKey="shortName"
                    width={118}
                    tick={{ fill: '#191C1A', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#E8EEE9' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#C0C9C2',
                      borderRadius: '14px',
                      fontSize: '12px',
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
                    barSize={20}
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
                          fill={isDimmed ? '#A7C4B7' : '#0D6E52'}
                        />
                      );
                    })}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Chart 2: Safe vs Avoid Verdicts Over Time */}
          <div className="rounded-2xl bg-[#F7FAF7] border border-[#E8EEE9] p-4 space-y-2">
            <div>
              <h4 className="text-sm font-semibold text-[#191C1A]">
                Safe vs. Avoid Verdicts Over Time
              </h4>
              <p className="text-[11px] text-[#404943]">
                Daily breakdown of Clear, Caution/Hidden Risk, and Avoid verdicts
              </p>
            </div>

            <div className="h-[250px] w-full pt-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={timelineData}
                  margin={{ top: 4, right: 12, left: -16, bottom: 4 }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#DDE4DE" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#404943', fontSize: 11 }}
                    axisLine={{ stroke: '#C0C9C2' }}
                    tickLine={false}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#404943', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#E8EEE9' }}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#C0C9C2',
                      borderRadius: '14px',
                      fontSize: '12px',
                    }}
                  />
                  <Legend
                    wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }}
                    iconType="circle"
                  />
                  <Bar
                    dataKey="safe"
                    name="Safe / Clear"
                    stackId="verdicts"
                    fill="#0D6E52"
                    radius={[0, 0, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="caution"
                    name="Hidden Risk / Traces"
                    stackId="verdicts"
                    fill="#D97706"
                    radius={[0, 0, 0, 0]}
                    maxBarSize={36}
                  />
                  <Bar
                    dataKey="avoid"
                    name="Avoid"
                    stackId="verdicts"
                    fill="#BA1A1A"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={36}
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
