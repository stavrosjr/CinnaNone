import React, { useEffect, useMemo, useState } from 'react';
import { Tag, TrendingDown } from 'lucide-react';
import { formatPriceGBP } from '../lib/restockPrices';
import type { PriceHistoryPoint, ShoppingListItem } from '../types/allergen';

function formatShortDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

interface PriceHistoryCardProps {
  item: ShoppingListItem;
}

export const PriceHistoryCard: React.FC<PriceHistoryCardProps> = ({ item }) => {
  const points: PriceHistoryPoint[] = useMemo(() => {
    if (Array.isArray(item.priceHistory) && item.priceHistory.length > 0) {
      return item.priceHistory;
    }
    if (typeof item.bestPrice === 'number' && item.bestPrice > 0) {
      return [
        {
          price: item.bestPrice,
          storeName: item.bestStoreName || 'Best price',
          isOffer: Boolean(item.hasSpecialOffer || item.bestLoyaltyScheme),
          loyaltyScheme: item.bestLoyaltyScheme || item.offerSummary || '',
          checkedAt: item.lastCheckedAt || item.createdAt,
        },
      ];
    }
    return [];
  }, [item]);

  const [selectedIdx, setSelectedIdx] = useState<number>(Math.max(0, points.length - 1));

  useEffect(() => {
    setSelectedIdx(Math.max(0, points.length - 1));
  }, [points.length, item.id]);

  if (points.length === 0) {
    return null;
  }

  const latest = points[points.length - 1];
  const previous = points.length >= 2 ? points[points.length - 2] : null;
  const delta = previous ? Number((latest.price - previous.price).toFixed(2)) : null;

  const lowest = points.reduce((min, cur) => (cur.price < min.price ? cur : min), points[0]);
  const lowestPrice =
    typeof item.lowestPriceSeen === 'number' && item.lowestPriceSeen > 0
      ? Math.min(item.lowestPriceSeen, lowest.price)
      : lowest.price;
  const lowestStore =
    typeof item.lowestPriceSeen === 'number' &&
    item.lowestPriceSeen > 0 &&
    item.lowestPriceSeen <= lowest.price
      ? item.lowestPriceStore || lowest.storeName
      : lowest.storeName;

  const prices = points.map((p) => p.price);
  const rawMin = Math.min(...prices);
  const rawMax = Math.max(...prices);
  const span = Math.max(0.1, rawMax - rawMin);
  const padMin = Math.max(0, rawMin - span * 0.15);
  const padMax = rawMax + span * 0.15;
  const padSpan = Math.max(0.1, padMax - padMin);

  const W = 320;
  const H = 84;
  const padX = 14;
  const padY = 12;
  const innerW = W - padX * 2;
  const innerH = H - padY * 2;

  const coords = points.map((pt, idx) => {
    const x = points.length === 1 ? W / 2 : padX + (idx / (points.length - 1)) * innerW;
    const y = padY + (1 - (pt.price - padMin) / padSpan) * innerH;
    return { x, y, pt, idx };
  });

  const polylinePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints =
    coords.length > 1
      ? `${coords[0].x.toFixed(1)},${H - padY} ${polylinePoints} ${coords[coords.length - 1].x.toFixed(1)},${H - padY}`
      : '';

  const activePoint = coords[Math.min(selectedIdx, coords.length - 1)]?.pt || latest;

  return (
    <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="text-xs font-extrabold text-[#1E2421] flex items-center gap-1.5">
            <TrendingDown className="w-3.5 h-3.5 text-[#146C43]" />
            Price History &amp; Lowest Seen
          </h4>
          <p className="text-[11px] text-[#646E68] mt-0.5">
            {points.length === 1
              ? 'Initial price saved — future checks build your trend.'
              : `${points.length} price checks recorded over time`}
          </p>
        </div>
        {item.hasSpecialOffer && item.offerSummary && (
          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#B04819] shrink-0">
            <Tag className="w-3 h-3" />
            On Offer
          </span>
        )}
      </div>

      {/* Summary Metrics */}
      <div className="grid grid-cols-3 gap-2 pt-1 border-t border-[#E4DDD0]">
        <div>
          <div className="text-[10px] font-semibold text-[#646E68]">Lowest Seen</div>
          <div className="text-sm font-extrabold text-[#146C43] tabular-nums">
            {formatPriceGBP(lowestPrice)}
          </div>
          {lowestStore && (
            <div className="text-[10px] text-[#646E68] truncate">{lowestStore}</div>
          )}
        </div>
        <div>
          <div className="text-[10px] font-semibold text-[#646E68]">Latest</div>
          <div className="text-sm font-extrabold text-[#1E2421] tabular-nums">
            {formatPriceGBP(latest.price)}
          </div>
          {latest.storeName && (
            <div className="text-[10px] text-[#646E68] truncate">{latest.storeName}</div>
          )}
        </div>
        <div>
          <div className="text-[10px] font-semibold text-[#646E68]">vs. Previous</div>
          <div
            className={`text-sm font-extrabold tabular-nums ${
              delta === null
                ? 'text-[#646E68]'
                : delta < 0
                  ? 'text-[#146C43]'
                  : delta > 0
                    ? 'text-[#B04819]'
                    : 'text-[#1E2421]'
            }`}
          >
            {delta === null
              ? '—'
              : delta === 0
                ? 'Same'
                : `${delta > 0 ? '+' : '-'}${formatPriceGBP(Math.abs(delta))}`}
          </div>
          <div className="text-[10px] text-[#646E68] truncate">
            {previous ? formatShortDate(previous.checkedAt) : 'First check'}
          </div>
        </div>
      </div>

      {/* SVG Price Chart */}
      <div className="bg-white rounded-xl border border-[#EAE4D9] p-2.5 space-y-1.5">
        <div className="flex items-center justify-between text-[11px] font-bold tabular-nums text-[#1E2421]">
          <span>
            {formatPriceGBP(activePoint.price)}
            {activePoint.storeName ? ` · ${activePoint.storeName}` : ''}
            {activePoint.checkedAt ? ` · ${formatShortDate(activePoint.checkedAt)}` : ''}
          </span>
          {activePoint.isOffer && (
            <span className="text-[#B04819] inline-flex items-center gap-1">
              <Tag className="w-3 h-3" />
              Offer
            </span>
          )}
        </div>

        <svg
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label={`Price history chart showing ${points.length} checks from ${formatPriceGBP(
            rawMin
          )} to ${formatPriceGBP(rawMax)}`}
          className="w-full h-20 overflow-visible"
        >
          <line
            x1={padX}
            y1={padY}
            x2={W - padX}
            y2={padY}
            stroke="#EAE4D9"
            strokeDasharray="3 3"
          />
          <line
            x1={padX}
            y1={H - padY}
            x2={W - padX}
            y2={H - padY}
            stroke="#EAE4D9"
            strokeDasharray="3 3"
          />

          {areaPoints && (
            <polygon points={areaPoints} fill="rgba(20, 108, 67, 0.09)" />
          )}

          {coords.length > 1 && (
            <polyline
              fill="none"
              stroke="#146C43"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={polylinePoints}
            />
          )}

          {coords.map(({ x, y, pt, idx }) => {
            const isSelected = idx === Math.min(selectedIdx, coords.length - 1);
            const dotColor = pt.isOffer ? '#C85A28' : '#146C43';
            return (
              <g
                key={`${pt.checkedAt}-${idx}`}
                onClick={() => setSelectedIdx(idx)}
                className="cursor-pointer"
              >
                <circle cx={x} cy={y} r={12} fill="transparent" />
                <circle
                  cx={x}
                  cy={y}
                  r={isSelected ? 5 : 3.5}
                  fill={dotColor}
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
              </g>
            );
          })}
        </svg>

        <div className="flex items-center justify-between text-[10px] text-[#646E68] tabular-nums">
          <span>{formatShortDate(points[0].checkedAt) || 'Start'}</span>
          <span>
            Range: {formatPriceGBP(rawMin)} – {formatPriceGBP(rawMax)}
          </span>
          <span>{formatShortDate(latest.checkedAt) || 'Latest'}</span>
        </div>
      </div>

      {/* Recent Checks */}
      {points.length > 1 && (
        <div className="space-y-1 pt-1">
          {[...points]
            .slice(-4)
            .reverse()
            .map((pt, i) => (
              <div
                key={`${pt.checkedAt}-${i}`}
                className="flex items-center justify-between text-[11px] text-[#4B544F] tabular-nums"
              >
                <span className="truncate">
                  {formatShortDate(pt.checkedAt)} · {pt.storeName || 'Best store'}
                  {pt.isOffer ? ' · Special Offer' : ''}
                </span>
                <span className="font-bold text-[#1E2421] shrink-0">
                  {formatPriceGBP(pt.price)}
                </span>
              </div>
            ))}
        </div>
      )}
    </div>
  );
};
