import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  ExternalLink,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  Square,
  Store,
  Trash2,
} from 'lucide-react';
import {
  MAIN_SUPERMARKETS,
  cacheProductsOffline,
  clearOfflineProductCache,
  createEmptySupermarketsMap,
  getOfflineCacheStats,
} from '../lib/offlineProductCache';
import type {
  MainSupermarketSlug,
  NearbyShop,
  OfflineCacheStats,
  ProductData,
} from '../types/allergen';

interface NearbyShopsCacheProps {
  onCacheUpdated?: (stats: OfflineCacheStats) => void;
}

const AUTO_CACHE_PREF_KEY = 'cinnanone_auto_cache_closest';
const LAST_PINPOINT_KEY = 'cinnanone_last_pinpoint_v1';
const AUTO_REFRESH_AGE_MS = 20 * 60 * 1000; // 20 minutes
const AUTO_MOVE_THRESHOLD_M = 250; // 250 metres

const RADIUS_OPTIONS = [
  { value: 1000, label: '1 km' },
  { value: 2000, label: '2 km' },
  { value: 5000, label: '5 km' },
  { value: 10000, label: '10 km' },
];

const MAIN_SUPERMARKET_SET = new Set<string>(MAIN_SUPERMARKETS.map((s) => s.slug));

function isMainSupermarketSlug(slug: string | null | undefined): slug is MainSupermarketSlug {
  return Boolean(slug && MAIN_SUPERMARKET_SET.has(slug));
}

interface PinpointRecord {
  at: number;
  lat: number;
  lng: number;
}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getPinpointRecord(): PinpointRecord | null {
  try {
    const raw = localStorage.getItem(LAST_PINPOINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PinpointRecord>;
    if (
      typeof parsed.at === 'number' &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number'
    ) {
      return { at: parsed.at, lat: parsed.lat, lng: parsed.lng };
    }
    return null;
  } catch {
    return null;
  }
}

function savePinpointRecord(rec: PinpointRecord): void {
  try {
    localStorage.setItem(LAST_PINPOINT_KEY, JSON.stringify(rec));
  } catch {
    // Ignore storage quota errors
  }
}

function readAutoCachePref(): boolean {
  try {
    const raw = localStorage.getItem(AUTO_CACHE_PREF_KEY);
    if (raw === null) return true;
    return raw === 'true';
  } catch {
    return true;
  }
}

export const NearbyShopsCache: React.FC<NearbyShopsCacheProps> = ({ onCacheUpdated }) => {
  const [expanded, setExpanded] = useState(false);
  const [radiusMeters, setRadiusMeters] = useState(2000);
  const [locationQuery, setLocationQuery] = useState('');
  const [autoCacheClosest, setAutoCacheClosest] = useState<boolean>(readAutoCachePref);
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [stats, setStats] = useState<OfflineCacheStats>({
    productCount: 0,
    shopCount: 0,
    radiusMeters: null,
    updatedAt: null,
    closestShop: null,
    shops: [],
    supermarkets: createEmptySupermarketsMap(),
  });
  const [busyStage, setBusyStage] = useState<string | null>(null);
  const [activeSupermarketSlug, setActiveSupermarketSlug] =
    useState<MainSupermarketSlug | null>(null);
  const [progressNote, setProgressNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [centerLabel, setCenterLabel] = useState<string | null>(null);

  const isMountedRef = useRef(true);
  const isSyncingRef = useRef(false);
  const cancelSyncRef = useRef(false);
  const syncAbortRef = useRef<AbortController | null>(null);
  const radiusMetersRef = useRef(radiusMeters);
  radiusMetersRef.current = radiusMeters;
  const statsRef = useRef(stats);
  statsRef.current = stats;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelSyncRef.current = true;
      syncAbortRef.current?.abort();
      syncAbortRef.current = null;
    };
  }, []);

  const updateStatsState = useCallback(
    (next: OfflineCacheStats) => {
      if (!isMountedRef.current) return;
      setStats(next);
      onCacheUpdated?.(next);
    },
    [onCacheUpdated]
  );

  const cacheAllShopProducts = useCallback(
    async (
      slug: string | null,
      shopName: string,
      shopContext?: {
        shops: NearbyShop[];
        closestShop: NearbyShop | null;
        radiusMeters: number;
      },
      options?: {
        maxPages?: number;
        pageSize?: number;
        mainSupermarketSlug?: MainSupermarketSlug;
      }
    ): Promise<boolean> => {
      const activeSlug = slug || '_popular';
      const pageSize = options?.pageSize ?? (options?.mainSupermarketSlug ? 500 : 250);
      const pageLimit = options?.maxPages ?? (slug ? 20 : 2);
      const supSlug = options?.mainSupermarketSlug;
      let fetchedForShop = 0;
      let stoppedEarly = false;

      if (supSlug && isMountedRef.current) {
        setActiveSupermarketSlug(supSlug);
      }

      for (let page = 1; page <= pageLimit; page++) {
        if (cancelSyncRef.current || !isMountedRef.current) {
          stoppedEarly = true;
          break;
        }

        setBusyStage(`Caching ${shopName}...`);
        setProgressNote(
          page === 1
            ? `Fetching ${shopName} catalogue...`
            : `${shopName}: ${fetchedForShop.toLocaleString()} items saved...`
        );

        const controller = new AbortController();
        syncAbortRef.current = controller;
        let res: Response;
        try {
          res = await fetch('/api/cache-shop-products', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              targetStoreSlug: activeSlug,
              page,
              pageSize,
            }),
            signal: controller.signal,
          });
        } catch (err) {
          if (syncAbortRef.current === controller) {
            syncAbortRef.current = null;
          }
          if (err instanceof DOMException && err.name === 'AbortError') {
            stoppedEarly = true;
            break;
          }
          throw err;
        }
        if (syncAbortRef.current === controller) {
          syncAbortRef.current = null;
        }

        const data = (await res.json()) as {
          error?: string;
          totalAvailable?: number;
          hasMore?: boolean;
          products?: ProductData[];
        };

        if (!res.ok) {
          if (page === 1) {
            throw new Error(data.error || `Could not cache products for ${shopName}.`);
          }
          stoppedEarly = true;
          break;
        }

        const pageProducts = Array.isArray(data.products) ? data.products : [];
        fetchedForShop += pageProducts.length;
        const totalHint =
          typeof data.totalAvailable === 'number' && data.totalAvailable > 0
            ? data.totalAvailable
            : fetchedForShop;

        const isDone = !data.hasMore || pageProducts.length === 0 || page === pageLimit;

        const supermarketUpdate = supSlug
          ? {
              slug: supSlug,
              name: shopName,
              cachedCount: fetchedForShop,
              totalAvailable: totalHint,
              completed: isDone && !cancelSyncRef.current,
              updatedAt: new Date().toISOString(),
            }
          : undefined;

        const nextStats = await cacheProductsOffline(
          pageProducts,
          page === 1 ? shopContext : undefined,
          supermarketUpdate
        );
        if (!isMountedRef.current) {
          stoppedEarly = true;
          break;
        }
        updateStatsState(nextStats);

        setProgressNote(
          `${shopName}: ${fetchedForShop.toLocaleString()}${
            totalHint > fetchedForShop ? ` / ~${totalHint.toLocaleString()}` : ''
          } items`
        );

        if (isDone) {
          break;
        }
      }

      if (supSlug && isMountedRef.current) {
        setActiveSupermarketSlug(null);
      }

      return !stoppedEarly;
    },
    [updateStatsState]
  );

  const handleCacheMainSupermarket = async (slug: MainSupermarketSlug, name: string) => {
    if (isSyncingRef.current) return;
    if (!navigator.onLine) {
      setError(`Internet access is needed to download ${name} products.`);
      return;
    }

    isSyncingRef.current = true;
    cancelSyncRef.current = false;
    setError(null);
    setProgressNote(null);

    try {
      await cacheAllShopProducts(slug, name, undefined, {
        maxPages: 20,
        pageSize: 500,
        mainSupermarketSlug: slug,
      });
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : `Failed to cache ${name} products.`);
      }
    } finally {
      isSyncingRef.current = false;
      if (isMountedRef.current) {
        setActiveSupermarketSlug(null);
        setBusyStage(null);
        setProgressNote(null);
      }
    }
  };

  const handleCacheAllFourSupermarkets = async () => {
    if (isSyncingRef.current) return;
    if (!navigator.onLine) {
      setError('Internet access is needed to cache the 4 main supermarkets.');
      return;
    }

    isSyncingRef.current = true;
    cancelSyncRef.current = false;
    setError(null);
    setProgressNote(null);

    try {
      for (const market of MAIN_SUPERMARKETS) {
        if (cancelSyncRef.current || !isMountedRef.current) break;
        const completed = await cacheAllShopProducts(market.slug, market.name, undefined, {
          maxPages: 20,
          pageSize: 500,
          mainSupermarketSlug: market.slug,
        });
        if (!completed) break;
      }
    } catch (err) {
      if (isMountedRef.current) {
        setError(err instanceof Error ? err.message : 'Unable to finish caching all 4 supermarkets.');
      }
    } finally {
      isSyncingRef.current = false;
      if (isMountedRef.current) {
        setActiveSupermarketSlug(null);
        setBusyStage(null);
        setProgressNote(null);
      }
    }
  };

  const pinpointAndCacheClosest = useCallback(
    async (coords?: { latitude: number; longitude: number }, areaText?: string) => {
      if (isSyncingRef.current || !isMountedRef.current) return;
      isSyncingRef.current = true;
      cancelSyncRef.current = false;
      const activeRadius = radiusMetersRef.current;
      setError(null);
      setProgressNote(null);
      setBusyStage('Pinpointing closest shop...');

      const controller = new AbortController();
      syncAbortRef.current = controller;

      try {
        const shopsRes = await fetch('/api/nearby-shops', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            latitude: coords?.latitude,
            longitude: coords?.longitude,
            locationQuery: areaText?.trim() || undefined,
            radiusMeters: activeRadius,
          }),
          signal: controller.signal,
        });
        if (syncAbortRef.current === controller) {
          syncAbortRef.current = null;
        }
        if (!isMountedRef.current || controller.signal.aborted) return;

        const shopsData = (await shopsRes.json()) as {
          error?: string;
          status?: string;
          centerLabel?: string;
          shops?: NearbyShop[];
        };

        if (!shopsRes.ok) {
          throw new Error(shopsData.error || 'Could not find nearby shops.');
        }

        if (coords) {
          savePinpointRecord({
            at: Date.now(),
            lat: coords.latitude,
            lng: coords.longitude,
          });
        }

        const foundShops = Array.isArray(shopsData.shops) ? shopsData.shops : [];
        if (!isMountedRef.current) return;
        setCenterLabel(shopsData.centerLabel || areaText || 'Your location');

        if (foundShops.length === 0) {
          const nextStats = await cacheProductsOffline([], {
            shops: [],
            closestShop: null,
            radiusMeters: activeRadius,
          });
          if (!isMountedRef.current) return;
          updateStatsState(nextStats);
          setError('No supermarkets or food shops found within that radius. Try widening it.');
          return;
        }

        const closest = foundShops[0];
        const nearbyNamedChain = !closest.storeSlug
          ? foundShops.find((s) => s.distanceMeters <= 300 && Boolean(s.storeSlug))
          : undefined;

        const targetSlug = closest.storeSlug || nearbyNamedChain?.storeSlug || null;
        const targetLabel = closest.storeSlug
          ? closest.name
          : nearbyNamedChain
            ? `${closest.name} (using ${nearbyNamedChain.name})`
            : closest.name;

        const alreadyFullyCachedMain =
          isMainSupermarketSlug(targetSlug) &&
          statsRef.current.supermarkets[targetSlug]?.completed;

        if (alreadyFullyCachedMain) {
          const nextStats = await cacheProductsOffline([], {
            shops: foundShops,
            closestShop: closest,
            radiusMeters: activeRadius,
          });
          if (!isMountedRef.current) return;
          updateStatsState(nextStats);
          return;
        }

        await cacheAllShopProducts(
          targetSlug,
          targetLabel,
          {
            shops: foundShops,
            closestShop: closest,
            radiusMeters: activeRadius,
          },
          {
            maxPages: isMainSupermarketSlug(targetSlug)
              ? 20
              : closest.storeSlug
                ? 8
                : nearbyNamedChain
                  ? 6
                  : 2,
            pageSize: isMainSupermarketSlug(targetSlug) ? 500 : 250,
            mainSupermarketSlug: isMainSupermarketSlug(targetSlug) ? targetSlug : undefined,
          }
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (isMountedRef.current) {
          setError(err instanceof Error ? err.message : 'Unable to pinpoint nearby shops right now.');
        }
      } finally {
        if (syncAbortRef.current === controller) {
          syncAbortRef.current = null;
        }
        isSyncingRef.current = false;
        if (isMountedRef.current) {
          setActiveSupermarketSlug(null);
          setBusyStage(null);
          setProgressNote(null);
        }
      }
    },
    [cacheAllShopProducts, updateStatsState]
  );

  const maybeAutoPinpoint = useCallback(
    async (currentStats: OfflineCacheStats) => {
      if (!autoCacheClosest || !navigator.onLine || isSyncingRef.current || !isMountedRef.current) return;
      if (!navigator.geolocation || !navigator.permissions?.query) return;

      try {
        const perm = await navigator.permissions.query({ name: 'geolocation' });
        if (perm.state !== 'granted' || !isMountedRef.current) return;

        navigator.geolocation.getCurrentPosition(
          (pos) => {
            if (!isMountedRef.current) return;
            const last = getPinpointRecord();
            const stale = !last || Date.now() - last.at > AUTO_REFRESH_AGE_MS;
            const moved =
              !last ||
              haversineMeters(last.lat, last.lng, pos.coords.latitude, pos.coords.longitude) >
                AUTO_MOVE_THRESHOLD_M;

            if (!currentStats.closestShop || currentStats.productCount === 0 || stale || moved) {
              pinpointAndCacheClosest({
                latitude: pos.coords.latitude,
                longitude: pos.coords.longitude,
              });
            }
          },
          () => {
            // Ignore silent auto-location failures
          },
          { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
        );
      } catch {
        // Permissions API unsupported; manual pinpoint button remains available
      }
    },
    [autoCacheClosest, pinpointAndCacheClosest]
  );

  useEffect(() => {
    let cancelled = false;
    getOfflineCacheStats().then((initial) => {
      if (cancelled || !isMountedRef.current) return;
      updateStatsState(initial);
      if (initial.radiusMeters) {
        setRadiusMeters(initial.radiusMeters);
      }
      maybeAutoPinpoint(initial);
    });
    return () => {
      cancelled = true;
    };
  }, [maybeAutoPinpoint, updateStatsState]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      getOfflineCacheStats().then((latest) => {
        if (!isMountedRef.current) return;
        maybeAutoPinpoint(latest);
      });
    };
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [maybeAutoPinpoint]);

  const handleUseCurrentLocation = () => {
    setError(null);
    if (!navigator.onLine) {
      setError('Internet access is needed to pinpoint your closest shop and download products.');
      return;
    }
    if (!navigator.geolocation) {
      setError('Location access is unavailable here. Enter a postcode or town below.');
      return;
    }

    setBusyStage('Getting your location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        pinpointAndCacheClosest({
          latitude: pos.coords.latitude,
          longitude: pos.coords.longitude,
        });
      },
      (geoErr) => {
        setBusyStage(null);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setError('Location permission was blocked. Enter a postcode or town below instead.');
        } else {
          setError('Could not determine your location. Enter a postcode or town below.');
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  };

  const handleCacheSpecificShop = async (shop: NearbyShop) => {
    if (isSyncingRef.current) return;
    if (!navigator.onLine) {
      setError('Connect to the internet to cache products for this shop.');
      return;
    }
    isSyncingRef.current = true;
    cancelSyncRef.current = false;
    setError(null);
    try {
      const mainSlug = isMainSupermarketSlug(shop.storeSlug) ? shop.storeSlug : undefined;
      await cacheAllShopProducts(shop.storeSlug, shop.name, undefined, {
        maxPages: mainSlug ? 20 : shop.storeSlug ? 8 : 2,
        pageSize: mainSlug ? 500 : 250,
        mainSupermarketSlug: mainSlug,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cache shop products.');
    } finally {
      isSyncingRef.current = false;
      setActiveSupermarketSlug(null);
      setBusyStage(null);
      setProgressNote(null);
    }
  };

  const handleStopCaching = () => {
    cancelSyncRef.current = true;
    syncAbortRef.current?.abort();
    syncAbortRef.current = null;
    setProgressNote('Stopping caching...');
  };

  const handleToggleAutoCache = () => {
    const next = !autoCacheClosest;
    setAutoCacheClosest(next);
    try {
      localStorage.setItem(AUTO_CACHE_PREF_KEY, String(next));
    } catch {
      // Ignore storage error
    }
  };

  const handleAreaSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!navigator.onLine) {
      setError('Internet access is needed to look up shops in an area.');
      return;
    }
    if (locationQuery.trim().length < 2) {
      setError('Enter a postcode, town, or area name.');
      return;
    }
    pinpointAndCacheClosest(undefined, locationQuery);
  };

  const handleClearCache = async () => {
    cancelSyncRef.current = true;
    await clearOfflineProductCache();
    try {
      localStorage.removeItem(LAST_PINPOINT_KEY);
    } catch {
      // Ignore
    }
    const emptyStats = await getOfflineCacheStats();
    updateStatsState(emptyStats);
    setCenterLabel(null);
  };

  const closest = stats.closestShop;
  const isAtClosestShop = Boolean(closest && closest.distanceMeters <= 120);
  const completedMainCount = MAIN_SUPERMARKETS.filter(
    (m) => stats.supermarkets[m.slug]?.completed
  ).length;

  return (
    <section className="bg-white rounded-2xl p-3.5 border border-[#EAE4D9] shadow-2xs space-y-3">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 text-left"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
            {closest ? <Navigation className="w-4 h-4" /> : <Store className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-[#1E2421] truncate flex items-center gap-1.5">
              <span>Offline Supermarket &amp; Shop Cache</span>
              {!isOnline && (
                <span className="px-1.5 py-0.5 rounded-md bg-[#EFEAE1] text-[#646E68] text-[9px] font-bold">
                  Offline
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#646E68] truncate">
              {busyStage
                ? progressNote || busyStage
                : stats.productCount > 0
                  ? `${stats.productCount.toLocaleString()} offline · ${completedMainCount}/4 main supermarkets${
                      closest ? ` · ${isAtClosestShop ? 'At' : 'Near'} ${closest.name}` : ''
                    }`
                  : 'Cache Asda, Tesco, Sainsbury\u2019s, Morrisons & nearby shops'}
            </div>
          </div>
        </div>

        <span className="text-[#646E68] shrink-0">
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </span>
      </button>

      {expanded && (
        <div className="pt-2.5 border-t border-[#F1ECE3] space-y-3.5">
          {/* 1. Full Cache for the 4 Main Supermarkets */}
          <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-extrabold text-[#1E2421]">
                  Main Supermarkets (Full Cache)
                </div>
                <div className="text-[10px] text-[#646E68]">
                  Download full catalogues for offline scanning anywhere
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {busyStage ? (
                  <button
                    type="button"
                    onClick={handleStopCaching}
                    className="px-2.5 py-1.5 rounded-lg bg-[#EFEAE1] hover:bg-[#E4DDD0] text-[#1E2421] text-[11px] font-bold inline-flex items-center gap-1"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={handleCacheAllFourSupermarkets}
                    className="px-2.5 py-1.5 rounded-lg bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                  >
                    <Download className="w-3 h-3" />
                    {completedMainCount === 4 ? 'Refresh All 4' : 'Cache All 4'}
                  </button>
                )}
              </div>
            </div>

            {busyStage && (
              <div className="rounded-lg bg-white border border-[#C6DCD0] px-2.5 py-2 flex items-center gap-2 text-[11px] font-semibold text-[#146C43]">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span className="truncate">{progressNote || busyStage}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              {MAIN_SUPERMARKETS.map((market) => {
                const status = stats.supermarkets[market.slug];
                const isSyncingThis = activeSupermarketSlug === market.slug;
                const isComplete = Boolean(status?.completed);
                const cachedCount = status?.cachedCount ?? 0;

                return (
                  <button
                    key={market.slug}
                    type="button"
                    disabled={Boolean(busyStage) || !isOnline}
                    onClick={() => handleCacheMainSupermarket(market.slug, market.name)}
                    className={`rounded-xl border px-2.5 py-2 text-left transition-colors disabled:opacity-70 flex items-center justify-between gap-2 ${
                      isComplete
                        ? 'bg-[#E7F2EC]/70 border-[#146C43]/30 hover:bg-[#E7F2EC]'
                        : 'bg-white border-[#E4DDD0] hover:bg-[#EFEAE1]/50'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-[#1E2421] truncate">
                        {market.name}
                      </div>
                      <div className="text-[10px] text-[#646E68] truncate tabular-nums">
                        {isSyncingThis
                          ? 'Downloading...'
                          : isComplete
                            ? `Full · ${cachedCount.toLocaleString()}`
                            : cachedCount > 0
                              ? `${cachedCount.toLocaleString()} cached`
                              : 'Tap to cache'}
                      </div>
                    </div>

                    <span className="shrink-0">
                      {isSyncingThis ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
                      ) : isComplete ? (
                        <Check className="w-3.5 h-3.5 stroke-[2.75] text-[#146C43]" />
                      ) : (
                        <Download className="w-3.5 h-3.5 text-[#646E68]" />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Location Logic for Other Nearby Shops */}
          <div className="space-y-2.5">
            <div className="text-[11px] font-extrabold uppercase tracking-wider text-[#6E7771]">
              Other Shops Near You
            </div>

            {closest && (
              <div className="rounded-xl bg-[#E7F2EC]/70 border border-[#146C43]/25 p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 mb-0.5">
                      <span className="px-1.5 py-0.5 rounded-md bg-[#146C43] text-white text-[10px] font-bold">
                        {isAtClosestShop
                          ? 'At this shop'
                          : `${formatDistance(closest.distanceMeters)} away`}
                      </span>
                      <span className="text-[10px] font-semibold text-[#146C43] truncate">
                        {closest.primaryTypeLabel}
                      </span>
                    </div>
                    <div className="text-sm font-extrabold text-[#1E2421] truncate">
                      {closest.name}
                    </div>
                    {closest.address && (
                      <div className="text-[11px] text-[#646E68] truncate">{closest.address}</div>
                    )}
                  </div>

                  {closest.googleMapsUri && (
                    <a
                      href={closest.googleMapsUri}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Open ${closest.name} in OpenStreetMap`}
                      className="px-2 py-1 rounded-lg bg-white border border-[#C6DCD0] text-[10px] font-bold text-[#146C43] inline-flex items-center gap-1 shrink-0 hover:bg-[#FAF7F2]"
                    >
                      Map
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <button
                  type="button"
                  disabled={Boolean(busyStage) || !isOnline}
                  onClick={() => handleCacheSpecificShop(closest)}
                  className="w-full py-2 px-3 rounded-lg bg-white hover:bg-[#FAF7F2] disabled:opacity-50 border border-[#C6DCD0] text-[11px] font-bold text-[#146C43] inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  {closest.storeSlug
                    ? `Cache ${closest.name} Products`
                    : 'Cache Popular Grocery Products'}
                </button>
              </div>
            )}

            <button
              type="button"
              disabled={Boolean(busyStage) || !isOnline}
              onClick={handleUseCurrentLocation}
              className="w-full py-2.5 px-3.5 rounded-xl bg-[#EFEAE1] hover:bg-[#E4DDD0] disabled:opacity-60 text-[#1E2421] text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
            >
              <MapPin className="w-4 h-4 text-[#146C43] shrink-0" />
              <span>Pinpoint Closest Shop &amp; Cache</span>
            </button>

            <label className="flex items-center justify-between gap-3 rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] px-3 py-2 cursor-pointer">
              <div className="min-w-0">
                <div className="text-[11px] font-bold text-[#1E2421]">
                  Auto-pinpoint other nearby shops
                </div>
                <div className="text-[10px] text-[#646E68]">
                  Automatically caches the nearest shop when online
                </div>
              </div>
              <input
                type="checkbox"
                checked={autoCacheClosest}
                onChange={handleToggleAutoCache}
                className="w-4 h-4 accent-[#146C43] shrink-0"
              />
            </label>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-[#1E2421]">Search radius</span>
              <div className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 gap-0.5">
                {RADIUS_OPTIONS.map((opt) => {
                  const active = radiusMeters === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={Boolean(busyStage)}
                      onClick={() => setRadiusMeters(opt.value)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                        active
                          ? 'bg-[#146C43] text-white'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={handleAreaSearchSubmit} className="flex items-center gap-2">
              <input
                type="text"
                value={locationQuery}
                onChange={(e) => setLocationQuery(e.target.value)}
                placeholder="Or enter postcode / town..."
                className="flex-1 bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none"
              />
              <button
                type="submit"
                disabled={Boolean(busyStage) || !isOnline}
                className="px-3 py-2 rounded-xl bg-[#EFEAE1] hover:bg-[#E4DDD0] disabled:opacity-50 text-xs font-bold text-[#1E2421] whitespace-nowrap"
              >
                Find Shops
              </button>
            </form>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl bg-[#C85A28]/12 border border-[#C85A28]/30 px-3 py-2 text-xs text-[#8A320C]"
            >
              {error}
            </div>
          )}

          {(stats.productCount > 0 || stats.shops.length > 0) && (
            <div className="space-y-2 pt-1 border-t border-[#F1ECE3]">
              <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68]">
                <span className="inline-flex items-center gap-1 font-semibold text-[#146C43] truncate">
                  <Database className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    {stats.productCount.toLocaleString()} total items offline
                    {centerLabel ? ` · ${centerLabel}` : ''}
                  </span>
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleUseCurrentLocation}
                    disabled={Boolean(busyStage) || !isOnline}
                    aria-label="Refresh nearby shops"
                    className="text-[#146C43] font-bold hover:underline disabled:opacity-50 inline-flex items-center gap-0.5"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Refresh
                  </button>
                  <button
                    type="button"
                    onClick={handleClearCache}
                    aria-label="Clear offline cache"
                    className="text-[#B04819] font-bold hover:underline inline-flex items-center gap-0.5"
                  >
                    <Trash2 className="w-3 h-3" />
                    Clear
                  </button>
                </div>
              </div>

              {stats.shops.length > 0 && (
                <div className="max-h-48 overflow-y-auto space-y-1.5 pr-0.5">
                  {stats.shops.map((shop, idx) => (
                    <div
                      key={shop.placeId}
                      className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
                        idx === 0
                          ? 'bg-[#E7F2EC]/40 border-[#146C43]/30'
                          : 'bg-[#FAF7F2] border-[#EAE4D9]'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#1E2421] truncate flex items-center gap-1.5">
                          <span className="truncate">{shop.name}</span>
                          {idx === 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-[#146C43] text-white text-[9px] font-bold shrink-0">
                              Closest
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#646E68] truncate">
                          {formatDistance(shop.distanceMeters)}
                          {shop.address ? ` · ${shop.address}` : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {shop.storeSlug && (
                          <button
                            type="button"
                            disabled={Boolean(busyStage) || !isOnline}
                            onClick={() => handleCacheSpecificShop(shop)}
                            aria-label={`Cache products for ${shop.name}`}
                            className="px-2 py-1 rounded-lg bg-white border border-[#DDD6C9] text-[10px] font-bold text-[#1E2421] inline-flex items-center gap-1 hover:bg-[#EFEAE1] disabled:opacity-50"
                          >
                            <Download className="w-3 h-3" />
                            Cache
                          </button>
                        )}
                        {shop.googleMapsUri && (
                          <a
                            href={shop.googleMapsUri}
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label={`Open ${shop.name} in OpenStreetMap`}
                            className="px-2 py-1 rounded-lg bg-white border border-[#DDD6C9] text-[10px] font-bold text-[#146C43] inline-flex items-center gap-1 hover:bg-[#E7F2EC]"
                          >
                            Map
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
