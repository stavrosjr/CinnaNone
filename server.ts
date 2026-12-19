import 'dotenv/config';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import dns from 'dns/promises';
import express from 'express';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { createServer as createViteServer } from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const USER_AGENT = 'CinnaNone/1.0 (https://labelguard.uk; food-allergen-scanner)';
const CACHE_TTL_MS = 1000 * 60 * 60; // 1 hour

interface CacheEntry<T> {
  expiresAt: number;
  data: T;
}

const productCache = new Map<string, CacheEntry<unknown>>();
const searchCache = new Map<string, CacheEntry<unknown>>();
const priceSearchCache = new Map<string, CacheEntry<unknown>>();
const ingredientPriceCache = new Map<string, CacheEntry<unknown>>();
const productPriceCache = new Map<string, CacheEntry<unknown>>();
const nearbyShopsCache = new Map<string, CacheEntry<unknown>>();
const copycatCache = new Map<string, CacheEntry<unknown>>();
const inFlightRequests = new Map<string, Promise<unknown>>();
const PRICE_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes
const NEARBY_SHOPS_CACHE_TTL_MS = 1000 * 60 * 15; // 15 minutes
const COPYCAT_CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes
const MAX_CACHE_ENTRIES = 300;
const MAX_DOCX_XML_BYTES = 15 * 1024 * 1024;

function withInFlightDedup<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key) as Promise<T> | undefined;
  if (existing) return existing;

  const task = loader().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, task);
  return task;
}

function setBoundedCache<T>(
  cache: Map<string, CacheEntry<T>>,
  key: string,
  entry: CacheEntry<T>
): void {
  const now = Date.now();
  if (cache.size >= MAX_CACHE_ENTRIES) {
    for (const [k, v] of cache) {
      if (v.expiresAt <= now) {
        cache.delete(k);
      }
    }
    while (cache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined) break;
      cache.delete(oldestKey);
    }
  }
  cache.set(key, entry);
}

const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'generic_name',
  'brands',
  'quantity',
  'product_quantity',
  'product_quantity_unit',
  'serving_size',
  'nutrition_data_per',
  'nutriments',
  'image_front_url',
  'image_front_small_url',
  'ingredients_text',
  'ingredients_text_en',
  'ingredients_analysis_tags',
  'labels_tags',
  'allergens',
  'allergens_tags',
  'traces',
  'traces_tags',
  'traces_from_ingredients',
  'categories',
  'categories_tags',
  'countries_tags',
  'stores',
  'last_modified_t',
  'last_updated_t',
].join(',');

interface RawOffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  generic_name?: string;
  brands?: string | string[];
  quantity?: string;
  product_quantity?: number | string;
  product_quantity_unit?: string;
  serving_size?: string;
  nutrition_data_per?: string;
  nutriments?: Record<string, unknown>;
  image_front_url?: string;
  image_front_small_url?: string;
  image_url?: string;
  image_small_url?: string;
  ingredients_text?: string;
  ingredients_text_en?: string;
  ingredients_tags?: string[];
  ingredients_analysis_tags?: string[];
  labels_tags?: string[];
  allergens?: string;
  allergens_tags?: string[];
  traces?: string;
  traces_tags?: string[];
  traces_from_ingredients?: string;
  categories?: string | string[];
  categories_tags?: string[];
  countries_tags?: string[];
  stores?: string | string[];
  last_modified_t?: number;
  last_updated_t?: number;
}

interface NormalizedNutritionMetrics {
  energyKcal: number | null;
  energyKj: number | null;
  fat: number | null;
  saturatedFat: number | null;
  carbohydrates: number | null;
  sugars: number | null;
  fibre: number | null;
  protein: number | null;
  salt: number | null;
}

interface NormalizedProductNutrition {
  basis: '100g' | '100ml';
  servingSize: string;
  per100: NormalizedNutritionMetrics;
  perServing: NormalizedNutritionMetrics | null;
}

let cachedGeminiClient: GoogleGenAI | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  if (!cachedGeminiClient) {
    cachedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedGeminiClient;
}

function asText(val: unknown): string {
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val)) {
    return val
      .map((v) => (typeof v === 'string' ? v.replace(/^[a-z]{2}:/i, '').trim() : ''))
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function toCommaString(val?: string | string[]): string {
  if (Array.isArray(val)) {
    return val
      .map((v) => String(v).replace(/^[a-z]{2}:/i, '').trim())
      .filter(Boolean)
      .join(', ');
  }
  if (typeof val === 'string') return val.trim();
  return '';
}

function readBoundedNutrient(
  nutriments: Record<string, unknown>,
  keys: string[],
  decimals = 2
): number | null {
  for (const key of keys) {
    const rawVal = nutriments[key];
    const num =
      typeof rawVal === 'number'
        ? rawVal
        : typeof rawVal === 'string' && rawVal.trim().length > 0
          ? Number(rawVal)
          : Number.NaN;
    if (Number.isFinite(num) && num >= 0 && num <= 10000) {
      const factor = Math.pow(10, decimals);
      return Math.min(10000, Math.round(num * factor) / factor);
    }
  }
  return null;
}

function extractNutrientBlock(
  nutriments: Record<string, unknown>,
  suffix: '_100g' | '_serving',
  allowUnsuffixedFallback: boolean
): NormalizedNutritionMetrics | null {
  const keysFor = (base: string, alts: string[] = []): string[] => {
    const list = [`${base}${suffix}`, ...alts.map((a) => `${a}${suffix}`)];
    if (allowUnsuffixedFallback) {
      list.push(base, ...alts);
    }
    return list;
  };

  let energyKj = readBoundedNutrient(nutriments, keysFor('energy-kj', ['energy']), 1);
  let energyKcal = readBoundedNutrient(nutriments, keysFor('energy-kcal'), 1);

  if (energyKcal === null && energyKj !== null) {
    energyKcal = Math.min(10000, Math.round((energyKj / 4.184) * 10) / 10);
  }
  if (energyKj === null && energyKcal !== null) {
    energyKj = Math.min(10000, Math.round(energyKcal * 4.184));
  }

  const fat = readBoundedNutrient(nutriments, keysFor('fat'));
  const saturatedFat = readBoundedNutrient(nutriments, keysFor('saturated-fat'));
  const carbohydrates = readBoundedNutrient(nutriments, keysFor('carbohydrates'));
  const sugars = readBoundedNutrient(nutriments, keysFor('sugars'));
  const fibre = readBoundedNutrient(nutriments, keysFor('fiber', ['fibre']));
  const protein = readBoundedNutrient(nutriments, keysFor('proteins', ['protein']));

  let salt = readBoundedNutrient(nutriments, keysFor('salt'));
  if (salt === null) {
    const sodium = readBoundedNutrient(nutriments, keysFor('sodium'));
    if (sodium !== null) {
      salt = Math.min(10000, Math.round(sodium * 2.5 * 100) / 100);
    }
  }

  const hasAny =
    energyKcal !== null ||
    energyKj !== null ||
    fat !== null ||
    saturatedFat !== null ||
    carbohydrates !== null ||
    sugars !== null ||
    fibre !== null ||
    protein !== null ||
    salt !== null;

  if (!hasAny) return null;

  return {
    energyKcal,
    energyKj,
    fat,
    saturatedFat,
    carbohydrates,
    sugars,
    fibre,
    protein,
    salt,
  };
}

function extractNutrition(
  raw: RawOffProduct,
  quantityStr: string,
  categoriesStr: string,
  categoriesTags: string[]
): NormalizedProductNutrition | null {
  const nutriments =
    raw.nutriments && typeof raw.nutriments === 'object' ? raw.nutriments : null;
  if (!nutriments) return null;

  const per100 = extractNutrientBlock(nutriments, '_100g', true);
  if (!per100) return null;

  const perServing = extractNutrientBlock(nutriments, '_serving', false);
  const dataPer = String(raw.nutrition_data_per || '').trim().toLowerCase();
  const unitLower = String(raw.product_quantity_unit || '').trim().toLowerCase();
  const catLower = `${categoriesStr} ${categoriesTags.join(' ')}`.toLowerCase();
  const isLiquidUnit =
    dataPer === '100ml' ||
    unitLower === 'ml' ||
    unitLower === 'cl' ||
    unitLower === 'l' ||
    (/\b(ml|cl|litres?|l)\b/i.test(quantityStr) && !/\b(kg|g)\b/i.test(quantityStr));
  const isDrinkCat =
    /\b(beverage|beverages|drink|drinks|juice|juices|smoothie|soda|soft-drinks|water|waters|tea|coffee|milk|squash|cordial|beer|lager|cider|wine)\b/.test(
      catLower
    ) && !/\b(kg|g)\b/i.test(quantityStr);

  const basis: '100g' | '100ml' = isLiquidUnit || isDrinkCat ? '100ml' : '100g';

  return {
    basis,
    servingSize: String(raw.serving_size || '').trim().slice(0, 60),
    per100,
    perServing,
  };
}

type OpenFactsDatabase = 'openfoodfacts' | 'openbeautyfacts' | 'openproductsfacts';

const NON_FOOD_SERVER_PATTERN =
  /\b(toothpaste|tooth\s?paste|mouthwash|mouth\s?wash|lip\s?balm|lip\s?salve|lip\s?gloss|lip\s?butter|chapstick|dental\s?floss|oral\s?care|oral\s?rinse|oral\s?gel|dentifrice|teeth\s?whitening|shampoo|conditioner|body\s?wash|shower\s?gel|face\s?wash|cleanser|moisturis(?:er|ing)|moisturiz(?:er|ing)|body\s?lotion|body\s?butter|hand\s?cream|face\s?cream|sunscreen|sun\s?cream|sun\s?lotion|spf\s?\d+|deodorant|antiperspirant|toiletries|skincare|skin\s?care|cosmetics|soap\s?bar|liquid\s?soap|hand\s?soap|hand\s?wash|bath\s?bomb|bath\s?salts|facial\s?serum|hair\s?serum|serum|toner|mascara|foundation|concealer|blusher|eyeshadow|lipstick|perfume|eau\s?de\s?toilette|fragrance|aftershave|shaving\s?foam|shaving\s?gel|hair\s?dye|hair\s?gel|hair\s?spray|nail\s?polish|micellar|paracetamol|ibuprofen|aspirin|antihistamine|cough\s?syrup|throat\s?lozenges|cold\s?and\s?flu|nasal\s?spray|multivitamin|multi-vitamin|vitamin\s+[a-z0-9]+|vitamins|dietary\s?supplements|food\s?supplements|supplements|probiotics?|omega-?3|cod\s?liver\s?oil|fish\s?oil\s?capsules|magnesium\s?(?:tablets|capsules|citrate|glycinate)|zinc\s?(?:tablets|capsules|lozenges)|iron\s?(?:tablets|capsules|syrup)|melatonin|lozenges|antacid|laxative|pain\s?relief|softgels|caplets)\b/i;

const NON_FOOD_RECIPE_BLOCK_PATTERN = new RegExp(
  `${NON_FOOD_SERVER_PATTERN.source}|\\b(washing\\s?up\\s?liquid|laundry\\s?detergent|fabric\\s?softener|bleach|disinfectant|cat\\s?food|dog\\s?food|pet\\s?food)\\b`,
  'i'
);

function getOpenFactsHost(
  database: OpenFactsDatabase,
  options?: { writeHost?: boolean }
): string {
  if (database === 'openbeautyfacts') return 'world.openbeautyfacts.org';
  if (database === 'openproductsfacts') return 'world.openproductsfacts.org';
  return options?.writeHost ? 'world.openfoodfacts.org' : 'uk.openfoodfacts.org';
}

function normalizeProduct(
  raw: RawOffProduct,
  fallbackBarcode?: string,
  database: OpenFactsDatabase = 'openfoodfacts'
) {
  const barcode = String(raw.code || fallbackBarcode || '').trim();
  const name =
    asText(raw.product_name_en) ||
    asText(raw.product_name) ||
    asText(raw.generic_name) ||
    'Unnamed Product';
  const brand = toCommaString(raw.brands);
  let ingredientsText = asText(raw.ingredients_text_en) || asText(raw.ingredients_text);
  if (!ingredientsText && Array.isArray(raw.ingredients_tags) && raw.ingredients_tags.length > 0) {
    ingredientsText = raw.ingredients_tags
      .filter((t) => typeof t === 'string' && t.startsWith('en:'))
      .map((t) => t.slice(3).replace(/-/g, ' '))
      .join(', ');
  }
  const tracesText = [asText(raw.traces), asText(raw.traces_from_ingredients)]
    .filter((v) => v.length > 0)
    .join(', ');
  const countries = Array.isArray(raw.countries_tags) ? raw.countries_tags : [];

  const modifiedEpoch =
    typeof raw.last_modified_t === 'number' && raw.last_modified_t > 0
      ? raw.last_modified_t
      : typeof raw.last_updated_t === 'number' && raw.last_updated_t > 0
        ? raw.last_updated_t
        : null;

  let quantity = asText(raw.quantity);
  if (!quantity && raw.product_quantity !== undefined && raw.product_quantity !== null) {
    const pqNum = Number(raw.product_quantity);
    const pqUnit = asText(raw.product_quantity_unit) || 'g';
    if (Number.isFinite(pqNum) && pqNum > 0) {
      quantity = `${pqNum}${pqUnit}`;
    }
  }
  const categories = toCommaString(raw.categories);
  const categoriesTags = Array.isArray(raw.categories_tags) ? raw.categories_tags : [];
  const nonFoodHaystack = `${name} ${categories} ${categoriesTags.join(' ')}`;
  const isNonFood =
    database !== 'openfoodfacts' || NON_FOOD_SERVER_PATTERN.test(nonFoodHaystack);
  const host = getOpenFactsHost(database);

  return {
    barcode,
    name,
    brand,
    quantity,
    imageUrl: raw.image_front_url || raw.image_url || raw.image_front_small_url || raw.image_small_url || null,
    thumbnailUrl: raw.image_front_small_url || raw.image_small_url || raw.image_front_url || raw.image_url || null,
    ingredientsText,
    allergensText: asText(raw.allergens),
    allergensTags: Array.isArray(raw.allergens_tags) ? raw.allergens_tags : [],
    tracesText,
    tracesTags: Array.isArray(raw.traces_tags) ? raw.traces_tags : [],
    ingredientsAnalysisTags: Array.isArray(raw.ingredients_analysis_tags) ? raw.ingredients_analysis_tags : [],
    labelsTags: Array.isArray(raw.labels_tags) ? raw.labels_tags : [],
    categories,
    categoriesTags,
    stores: toCommaString(raw.stores),
    isUkListed: countries.some((c) => c.includes('united-kingdom') || c === 'en:uk'),
    openFoodFactsUrl: `https://${host}/product/${encodeURIComponent(barcode)}`,
    openFactsDatabase: database,
    isNonFood,
    lastModifiedAt: modifiedEpoch ? new Date(modifiedEpoch * 1000).toISOString() : undefined,
    nutrition: isNonFood ? null : extractNutrition(raw, quantity, categories, categoriesTags),
  };
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs = 8500,
  options?: { allowNotFound?: boolean }
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    if (options?.allowNotFound && res.status === 404) {
      if (contentType.includes('application/json')) {
        return await res.json();
      }
      return { status: 0, status_verbose: 'product not found' };
    }
    if (!contentType.includes('application/json')) {
      throw new Error(`Upstream returned non-JSON response (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`Upstream HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function isSimplePluralOrSingular(candidateLower: string, baseLower: string): boolean {
  if (candidateLower === baseLower) return true;
  if (candidateLower === `${baseLower}s` || candidateLower === `${baseLower}es`) return true;
  if (baseLower.endsWith('y') && candidateLower === `${baseLower.slice(0, -1)}ies`) return true;
  if (baseLower.endsWith('s') && candidateLower === baseLower.slice(0, -1)) return true;
  if (baseLower.endsWith('es') && candidateLower === baseLower.slice(0, -2)) return true;
  if (baseLower.endsWith('ies') && candidateLower === `${baseLower.slice(0, -3)}y`) return true;
  return false;
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

const STORE_BRAND_SLUGS: Array<{ pattern: RegExp; slug: string }> = [
  { pattern: /\btesco\b/i, slug: 'tesco' },
  { pattern: /\bsainsbury'?s?\b/i, slug: 'sainsburys' },
  { pattern: /\basda\b/i, slug: 'asda' },
  { pattern: /\baldi\b/i, slug: 'aldi' },
  { pattern: /\blidl\b/i, slug: 'lidl' },
  { pattern: /\bmorrisons?\b/i, slug: 'morrisons' },
  { pattern: /\bwaitrose\b/i, slug: 'waitrose' },
  { pattern: /\b(marks\s*(&|and)\s*spencer|m\s*&\s*s)\b/i, slug: 'marks-spencer' },
  { pattern: /\bco-?op\b/i, slug: 'co-op' },
  { pattern: /\biceland\b/i, slug: 'iceland' },
  { pattern: /\bholland\s*(&|and)\s*barrett\b/i, slug: 'holland-barrett' },
  { pattern: /\bspar\b/i, slug: 'spar' },
  { pattern: /\blondis\b/i, slug: 'londis' },
  { pattern: /\bbudgens\b/i, slug: 'budgens' },
  { pattern: /\bcostcutter\b/i, slug: 'costcutter' },
  { pattern: /\bfarmfoods\b/i, slug: 'farmfoods' },
  { pattern: /\bheron foods\b/i, slug: 'heron-foods' },
  { pattern: /\bwhole foods\b/i, slug: 'whole-foods-market' },
  { pattern: /\bplanet organic\b/i, slug: 'planet-organic' },
  { pattern: /\bboots\b/i, slug: 'boots' },
  { pattern: /\bsuperdrug\b/i, slug: 'superdrug' },
  { pattern: /\bb\s*&\s*m\b/i, slug: 'b-m' },
  { pattern: /\bhome bargains\b/i, slug: 'home-bargains' },
  { pattern: /\bpoundland\b/i, slug: 'poundland' },
  { pattern: /\bpremier\b/i, slug: 'premier' },
  { pattern: /\bnisa\b/i, slug: 'nisa' },
  { pattern: /\bone\s*stop\b/i, slug: 'one-stop' },
  { pattern: /\btrader joe'?s\b/i, slug: 'trader-joe-s' },
  { pattern: /\bwalmart\b/i, slug: 'walmart' },
  { pattern: /\btarget\b/i, slug: 'target' },
  { pattern: /\bcarrefour\b/i, slug: 'carrefour' },
];

function matchStoreSlug(shopName: string): string | null {
  for (const entry of STORE_BRAND_SLUGS) {
    if (entry.pattern.test(shopName)) {
      return entry.slug;
    }
  }
  return null;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '28mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/product/:barcode', async (req, res) => {
    const rawBarcode = String(req.params.barcode || '').replace(/[^0-9]/g, '');
    if (rawBarcode.length < 7 || rawBarcode.length > 14) {
      res.status(400).json({
        error: 'Please enter a valid barcode number.',
      });
      return;
    }

    const cached = productCache.get(rawBarcode);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const result = await withInFlightDedup(`product:${rawBarcode}`, async () => {
        const lookupSources: Array<{
          host: string;
          source:
            | 'uk.openfoodfacts.org'
            | 'world.openfoodfacts.org'
            | 'world.openbeautyfacts.org'
            | 'world.openproductsfacts.org';
          database: OpenFactsDatabase;
        }> = [
          { host: 'uk.openfoodfacts.org', source: 'uk.openfoodfacts.org', database: 'openfoodfacts' },
          {
            host: 'world.openfoodfacts.org',
            source: 'world.openfoodfacts.org',
            database: 'openfoodfacts',
          },
          {
            host: 'world.openbeautyfacts.org',
            source: 'world.openbeautyfacts.org',
            database: 'openbeautyfacts',
          },
          {
            host: 'world.openproductsfacts.org',
            source: 'world.openproductsfacts.org',
            database: 'openproductsfacts',
          },
        ];

        let matchedProduct: RawOffProduct | null = null;
        let matchedSource: (typeof lookupSources)[number]['source'] = 'uk.openfoodfacts.org';
        let matchedDatabase: OpenFactsDatabase = 'openfoodfacts';
        let anySucceeded = false;
        let lastErr: unknown = null;

        for (const candidate of lookupSources) {
          const url = `https://${candidate.host}/api/v2/product/${rawBarcode}.json?fields=${OFF_FIELDS}`;
          try {
            const candidatePayload = (await fetchJsonWithTimeout(url, 7000, {
              allowNotFound: true,
            })) as {
              status?: number;
              product?: RawOffProduct;
            };
            anySucceeded = true;
            if (candidatePayload.status === 1 && candidatePayload.product) {
              matchedProduct = candidatePayload.product;
              matchedSource = candidate.source;
              matchedDatabase = candidate.database;
              break;
            }
          } catch (endpointErr) {
            lastErr = endpointErr;
          }
        }

        if (!anySucceeded && lastErr) {
          throw lastErr;
        }

        if (!matchedProduct) {
          return {
            found: false,
            source: matchedSource,
            barcode: rawBarcode,
            product: null,
          };
        }

        const payload = {
          found: true,
          source: matchedSource,
          barcode: rawBarcode,
          product: normalizeProduct(matchedProduct, rawBarcode, matchedDatabase),
        };

        setBoundedCache(productCache, rawBarcode, {
          expiresAt: Date.now() + CACHE_TTL_MS,
          data: payload,
        });

        return payload;
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to look up barcode';
      res.status(502).json({
        error: 'Could not reach the product database right now. Please try again in a moment.',
        detail: message,
      });
    }
  });

  const NON_FOOD_SEARCH_HINT_PATTERN = new RegExp(
    `${NON_FOOD_SERVER_PATTERN.source}|\\b(colgate|oral-?b|sensodyne|aquafresh|corsodyl|listerine|nivea|vaseline|carmex|blistex|burt'?s\\s?bees|cerave|cetaphil|neutrogena|aveeno|e45|bepanthen|sudocrem|garnier|nurofen|calpol|panadol|lemsip|strepsils|gaviscon|rennie|centrum|berocca|seven\\s?seas|vitabiotics|wellwoman|wellman)\\b`,
    'i'
  );

  app.get('/api/search', async (req, res) => {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 letters to search.' });
      return;
    }

    const cacheKey = query.toLowerCase();
    const cached = searchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const looksNonFoodQuery = NON_FOOD_SEARCH_HINT_PATTERN.test(query);
      const looksMedicineOrGeneral =
        /\b(paracetamol|ibuprofen|aspirin|antihistamine|vitamin|supplement|probiotic|omega|lozenge|tablet|capsule|nurofen|calpol|lemsip|strepsils|gaviscon|rennie|panadol|centrum|berocca|seven\s?seas|vitabiotics|wellwoman|wellman)\b/i.test(
          query
        );

      let offCount = 0;
      let offProducts: ReturnType<typeof normalizeProduct>[] = [];
      let offError: unknown = null;

      try {
        const offSearchUrl = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
          query
        )}&page_size=20&fields=${OFF_FIELDS}`;
        const payload = (await fetchJsonWithTimeout(offSearchUrl, 10000)) as {
          count?: number;
          hits?: RawOffProduct[];
        };
        offCount = typeof payload.count === 'number' ? payload.count : 0;
        if (Array.isArray(payload.hits)) {
          offProducts = payload.hits
            .filter((p) => p && (p.code || p.product_name || p.product_name_en))
            .map((p) => normalizeProduct(p, undefined, 'openfoodfacts'))
            .sort((a, b) => Number(b.isUkListed) - Number(a.isUkListed));
        }
      } catch (err) {
        offError = err;
      }

      const obfProducts: ReturnType<typeof normalizeProduct>[] = [];
      const opfProducts: ReturnType<typeof normalizeProduct>[] = [];
      let obfSucceeded = false;
      let opfSucceeded = false;

      if (looksNonFoodQuery || offProducts.length < 5 || offError !== null) {
        try {
          const obfUrl = `https://world.openbeautyfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
            query
          )}&search_simple=1&action=process&json=1&page_size=14&fields=${OFF_FIELDS}`;
          const obfPayload = (await fetchJsonWithTimeout(obfUrl, 6500)) as {
            products?: RawOffProduct[];
          };
          obfSucceeded = true;
          if (Array.isArray(obfPayload.products)) {
            for (const p of obfPayload.products) {
              if (p && (p.code || p.product_name || p.product_name_en)) {
                obfProducts.push(normalizeProduct(p, undefined, 'openbeautyfacts'));
              }
            }
          }
        } catch {
          // Non-blocking fallback: continue with available results
        }

        if (looksMedicineOrGeneral || (looksNonFoodQuery && obfProducts.length < 5) || offError !== null) {
          try {
            const opfUrl = `https://world.openproductsfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(
              query
            )}&search_simple=1&action=process&json=1&page_size=12&fields=${OFF_FIELDS}`;
            const opfPayload = (await fetchJsonWithTimeout(opfUrl, 6500)) as {
              products?: RawOffProduct[];
            };
            opfSucceeded = true;
            if (Array.isArray(opfPayload.products)) {
              for (const p of opfPayload.products) {
                if (p && (p.code || p.product_name || p.product_name_en)) {
                  opfProducts.push(normalizeProduct(p, undefined, 'openproductsfacts'));
                }
              }
            }
          } catch {
            // Non-blocking fallback: continue with available results
          }
        }
      }

      if (offError !== null && !obfSucceeded && !opfSucceeded) {
        throw offError;
      }

      const orderedCombined = looksNonFoodQuery
        ? [...obfProducts, ...opfProducts, ...offProducts]
        : [...offProducts, ...obfProducts, ...opfProducts];

      const seenBarcodes = new Set<string>();
      const products: ReturnType<typeof normalizeProduct>[] = [];
      for (const item of orderedCombined) {
        const key = item.barcode || `name:${item.name.toLowerCase()}`;
        if (seenBarcodes.has(key)) continue;
        seenBarcodes.add(key);
        products.push(item);
        if (products.length >= 20) break;
      }

      const responseBody = {
        query,
        count: Math.max(products.length, offCount),
        products,
      };

      setBoundedCache(searchCache, cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        data: responseBody,
      });

      res.json(responseBody);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Search failed';
      res.status(502).json({
        error: 'Search is temporarily unavailable. Please try scanning the barcode instead.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // ONLINE SUPERMARKET PRICE COMPARISON & AVAILABILITY (ALLSUPERS METHODOLOGY)
  // ============================================================================
  interface ParsedMeasure {
    base: 'kg' | 'L' | 'item';
    amount: number; // in kg, L, or count
  }

  function parseQuantityMeasure(raw?: string): ParsedMeasure | null {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw.toLowerCase().replace(/,/g, '.').trim();
    if (!cleaned) return null;

    // Multi-pack: e.g. "4 x 125g", "6 x 330 ml", "12x25g"
    const multiMatch = cleaned.match(
      /(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|ltr|litre|litres)\b/i
    );
    if (multiMatch) {
      const count = parseFloat(multiMatch[1]);
      const perUnit = parseFloat(multiMatch[2]);
      const unit = multiMatch[3].toLowerCase();
      if (count > 0 && perUnit > 0) {
        const total = count * perUnit;
        if (unit === 'kg') return { base: 'kg', amount: total };
        if (unit === 'g') return { base: 'kg', amount: total / 1000 };
        if (unit === 'ml') return { base: 'L', amount: total / 1000 };
        if (unit === 'cl') return { base: 'L', amount: total / 100 };
        return { base: 'L', amount: total };
      }
    }

    // Single weight or volume: e.g. "255g", "1.5 kg", "500 ml", "1L"
    const singleMatch = cleaned.match(
      /(\d+(?:\.\d+)?)\s*(kg|g|ml|cl|l|ltr|litre|litres)\b/i
    );
    if (singleMatch) {
      const val = parseFloat(singleMatch[1]);
      const unit = singleMatch[2].toLowerCase();
      if (val > 0) {
        if (unit === 'kg') return { base: 'kg', amount: val };
        if (unit === 'g') return { base: 'kg', amount: val / 1000 };
        if (unit === 'ml') return { base: 'L', amount: val / 1000 };
        if (unit === 'cl') return { base: 'L', amount: val / 100 };
        return { base: 'L', amount: val };
      }
    }

    // Count packs: e.g. "6 pack", "10 sachets", "40 tea bags"
    const countMatch = cleaned.match(
      /(\d+)\s*(pack|packs|pk|pcs|pieces|bars|biscuits|sachets|tabs|tablets|capsules|tea\s*bags|bags|rolls)\b/i
    );
    if (countMatch) {
      const count = parseFloat(countMatch[1]);
      if (count > 0) {
        return { base: 'item', amount: count };
      }
    }

    return null;
  }

  function computeUnitPrice(
    price: number | null,
    packSize?: string,
    fallbackQuantity?: string
  ): {
    unitPriceValue: number | null;
    unitPriceLabel: string | null;
    unitBase: 'kg' | 'L' | 'item' | null;
  } {
    if (price === null || !Number.isFinite(price) || price <= 0) {
      return { unitPriceValue: null, unitPriceLabel: null, unitBase: null };
    }
    const measure =
      parseQuantityMeasure(packSize) || parseQuantityMeasure(fallbackQuantity);
    if (!measure || measure.amount <= 0) {
      return { unitPriceValue: null, unitPriceLabel: null, unitBase: null };
    }
    const unitVal = Number((price / measure.amount).toFixed(2));
    const unitLabel = `£${unitVal.toFixed(2)} / ${measure.base}`;
    return {
      unitPriceValue: unitVal,
      unitPriceLabel: unitLabel,
      unitBase: measure.base,
    };
  }

  const UK_SUPERMARKETS: Array<{
    slug: string;
    name: string;
    domains: string[];
    aliases: string[];
    searchUrl: (q: string) => string;
  }> = [
    {
      slug: 'tesco',
      name: 'Tesco',
      domains: ['tesco.com'],
      aliases: ['tesco', 'tesco express', 'tesco extra', 'tesco metro'],
      searchUrl: (q) => `https://www.tesco.com/groceries/en-GB/search?query=${encodeURIComponent(q)}`,
    },
    {
      slug: 'sainsburys',
      name: "Sainsbury's",
      domains: ['sainsburys.co.uk'],
      aliases: ['sainsbury', "sainsbury's", 'sainsburys', "sainsbury's local"],
      searchUrl: (q) => `https://www.sainsburys.co.uk/gol-ui/SearchResults/${encodeURIComponent(q)}`,
    },
    {
      slug: 'asda',
      name: 'Asda',
      domains: ['asda.com'],
      aliases: ['asda', 'asda superstore'],
      searchUrl: (q) => `https://groceries.asda.com/search/${encodeURIComponent(q)}`,
    },
    {
      slug: 'morrisons',
      name: 'Morrisons',
      domains: ['morrisons.com'],
      aliases: ['morrisons', 'morrison'],
      searchUrl: (q) => `https://groceries.morrisons.com/search?entry=${encodeURIComponent(q)}`,
    },
    {
      slug: 'aldi',
      name: 'Aldi',
      domains: ['aldi.co.uk'],
      aliases: ['aldi'],
      searchUrl: (q) => `https://groceries.aldi.co.uk/en-GB/Search?keywords=${encodeURIComponent(q)}`,
    },
    {
      slug: 'lidl',
      name: 'Lidl',
      domains: ['lidl.co.uk'],
      aliases: ['lidl'],
      searchUrl: (q) => `https://www.lidl.co.uk/q/search?q=${encodeURIComponent(q)}`,
    },
    {
      slug: 'waitrose',
      name: 'Waitrose',
      domains: ['waitrose.com'],
      aliases: ['waitrose', 'waitrose & partners'],
      searchUrl: (q) => `https://www.waitrose.com/ecom/shop/search?searchTerm=${encodeURIComponent(q)}`,
    },
    {
      slug: 'marks-and-spencer',
      name: 'M&S',
      domains: ['marksandspencer.com'],
      aliases: ['m&s', 'marks & spencer', 'marks and spencer', 'm & s'],
      searchUrl: (q) => `https://www.ocado.com/search?entry=${encodeURIComponent(q)}`,
    },
    {
      slug: 'co-op',
      name: 'Co-op',
      domains: ['coop.co.uk', 'shop.coop.co.uk'],
      aliases: ['co-op', 'coop', 'the co-operative'],
      searchUrl: (q) => `https://shop.coop.co.uk/search?q=${encodeURIComponent(q)}`,
    },
    {
      slug: 'iceland',
      name: 'Iceland',
      domains: ['iceland.co.uk'],
      aliases: ['iceland', 'the food warehouse'],
      searchUrl: (q) => `https://www.iceland.co.uk/search?q=${encodeURIComponent(q)}`,
    },
    {
      slug: 'ocado',
      name: 'Ocado',
      domains: ['ocado.com'],
      aliases: ['ocado'],
      searchUrl: (q) => `https://www.ocado.com/search?entry=${encodeURIComponent(q)}`,
    },
    {
      slug: 'boots',
      name: 'Boots',
      domains: ['boots.com'],
      aliases: ['boots'],
      searchUrl: (q) => `https://www.boots.com/search/${encodeURIComponent(q)}`,
    },
    {
      slug: 'superdrug',
      name: 'Superdrug',
      domains: ['superdrug.com'],
      aliases: ['superdrug'],
      searchUrl: (q) => `https://www.superdrug.com/search?text=${encodeURIComponent(q)}`,
    },
    {
      slug: 'b-and-m',
      name: 'B&M',
      domains: ['bmstores.co.uk'],
      aliases: ['b&m', 'b & m', 'bandm'],
      searchUrl: (q) => `https://www.bmstores.co.uk/search?query=${encodeURIComponent(q)}`,
    },
    {
      slug: 'home-bargains',
      name: 'Home Bargains',
      domains: ['homebargains.co.uk'],
      aliases: ['home bargains', 'homebargains'],
      searchUrl: (q) => `https://www.homebargains.co.uk/search?searchTerms=${encodeURIComponent(q)}`,
    },
    {
      slug: 'poundland',
      name: 'Poundland',
      domains: ['poundland.co.uk'],
      aliases: ['poundland'],
      searchUrl: (q) => `https://www.poundland.co.uk/catalogsearch/result/?q=${encodeURIComponent(q)}`,
    },
    {
      slug: 'farmfoods',
      name: 'Farmfoods',
      domains: ['farmfoods.co.uk'],
      aliases: ['farmfoods'],
      searchUrl: (q) => `https://www.farmfoods.co.uk/`,
    },
  ];

  const RETAILER_SUBBRANDS: Record<string, string[]> = {
    aldi: [
      'crestwood', 'specially selected', 'bally manor', 'bramwells', 'ashfield farm',
      'brooklea', 'belmont', 'harvest morn', 'moser roth', 'choceur', 'savour bakes',
      'everyday essentials', "nature's pick", 'natures pick', 'oakhurst', 'the fishmonger',
      "gianni's", 'giannis', 'carlos', 'cucina', 'village bakery', 'bilash', 'snackrite',
      'dominion', 'dairyfine', 'cowbelle', 'bon appetit', 'grandessa', 'four seasons',
      'roastmasters', 'alcafe', 'diplomat', 'rivercote', 'castle & crown',
      'worldwide foods', "let's party", 'lets party', 'speyside', 'emperor',
    ],
    lidl: [
      'chef select', 'birchwood', 'deluxe', 'crownfield', 'oaklands', 'meadow fresh',
      'milbona', 'solevita', 'vemondo', 'sol & mar', 'sol and mar', 'italiamo',
      'tower gate', 'alesto', 'snaktastic', 'maribel', 'rowan hill', 'warren & sons',
      'mcennedy', 'fin carre', 'favorina', 'dulano', 'pikok', 'combino', 'nostia',
      'kania', 'bellarom', 'freeway', 'ocean sea', 'lighthouse bay', 'newgate',
      'batts', 'trattoria alfredo', 'vitasia', 'saxon', 'glensallagh', 'stokes',
    ],
    tesco: [
      'stockwell', "ms molly's", 'ms mollys', "eastman's", 'eastmans',
      "grower's harvest", 'growers harvest', 'creamfields', 'wicked kitchen',
      'plant chef', 'tesco finest', 'hearty food', 'willow farms', 'nightingale farms',
      'boswell farms', 'woodside farms', 'redmere farms', 'rosemary & thyme',
    ],
    sainsburys: [
      "hubbard's", 'hubbards', 'stamford street', 'mary ann', 'by sainsbury',
      'taste the difference', 'so organic', 'be good to yourself',
    ],
    asda: [
      'just essentials', 'extra special', 'smart price', 'omv', 'exceptional by asda',
    ],
    morrisons: [
      'morrisons savers', 'the best', 'market street', 'plant revolution',
    ],
    'co-op': ['co-op irresistible', 'honest value', 'co-op gro'],
    waitrose: ['essential waitrose', 'waitrose no.1', 'waitrose no 1', 'duchy organic'],
    'marks-and-spencer': ['plant kitchen', 'our best ever', 'm&s food'],
  };

  const NON_FOOD_REJECT_TERMS = [
    'eye makeup', 'makeup', 'eyeshadow', 'eyeliner', 'mascara', 'concealer',
    'foundation', 'lipstick', 'lip gloss', 'lip balm', 'blusher', 'bronzer',
    'highlighter', 'nail polish', 'micellar', 'makeup remover', 'eye remover',
    'cleanser', 'toner', 'moisturiser', 'moisturizer', 'serum', 'skincare',
    'shampoo', 'conditioner', 'shower gel', 'body wash', 'deodorant', 'roll-on',
    'roll on', 'antiperspirant', 'perfume', 'aftershave', 'razor', 'shaving',
    'sanitary', 'tampon', 'nappy', 'nappies', 'toothpaste', 'mouthwash',
    'laundry', 'detergent', 'bleach', 'fabric softener', 'dog food', 'cat food',
    'cat litter', 'cosmetic', 'cosmetics', 'eyebrow', 'eyelash', 'lash serum',
  ];

  const CATEGORY_MISMATCH_TERMS = new Set([
    'toilet', 'kitchen', 'tissue', 'tissues', 'remover', 'makeup', 'casserole',
    'seasoning', 'gravy', 'sandwich', 'sandwiches', 'pasta', 'soup', 'crisps',
    'chocolate', 'shampoo', 'deodorant', 'lotion', 'dog', 'cat',
  ]);

  function decodeHtmlEntities(input: string): string {
    return input
      .replace(/&pound;/gi, '£')
      .replace(/&amp;/gi, '&')
      .replace(/&#039;|&apos;|&rsquo;|&#39;/gi, "'")
      .replace(/&quot;/gi, '"')
      .replace(/&nbsp;/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function matchSupermarket(rawNameOrDomain: string) {
    const lower = decodeHtmlEntities(rawNameOrDomain).toLowerCase();
    if (!lower) return null;
    for (const market of UK_SUPERMARKETS) {
      if (
        market.slug === lower ||
        market.aliases.some((alias) => lower.includes(alias)) ||
        market.domains.some((dom) => lower.includes(dom))
      ) {
        return market;
      }
    }
    return null;
  }

  function matchSubBrandToMarket(rawText: string) {
    const lower = decodeHtmlEntities(rawText).toLowerCase();
    if (!lower) return null;
    const direct = matchSupermarket(lower);
    if (direct) return direct;
    for (const [slug, subBrands] of Object.entries(RETAILER_SUBBRANDS)) {
      if (subBrands.some((sb) => lower.includes(sb))) {
        return UK_SUPERMARKETS.find((m) => m.slug === slug) || null;
      }
    }
    return null;
  }

  const STOPWORDS = new Set([
    'the', 'and', 'with', 'in', 'of', 'for', 'a', 'an', 'style', 'rich', 'original', 'pack',
  ]);

  function normalizeFoodToken(word: string): string {
    if (word.length > 4 && word.endsWith('ies')) {
      return word.slice(0, -3) + 'y';
    }
    if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
      return word.slice(0, -1);
    }
    return word;
  }

  function tokenizeMatchWords(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/\bbeanz\b/g, 'beans')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .map((w) => normalizeFoodToken(w.trim()))
      .filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !/^\d+(g|kg|ml|l|pack)$/.test(w));
  }

  function containsForbiddenNonFoodTerm(candidateText: string, sourceProductText: string): boolean {
    const candLower = candidateText.toLowerCase();
    const srcLower = sourceProductText.toLowerCase();
    return NON_FOOD_REJECT_TERMS.some(
      (term) => candLower.includes(term) && !srcLower.includes(term)
    );
  }

  interface TrolleyCard {
    href: string;
    brand: string;
    desc: string;
    size: string;
    score: number;
    brandMatched: boolean;
    nameHits: number;
    nameCoverage: number;
    requiresStoreTableCheck: boolean;
  }

  async function fetchTrolleyHtml(url: string, timeoutMs = 6500): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-GB,en;q=0.9',
        },
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.text();
    } finally {
      clearTimeout(timer);
    }
  }

  function parseTrolleySearchCards(
    html: string,
    targetBrand: string,
    targetName: string,
    targetQty: string,
    isFoodQuery: boolean,
    exclusiveMarketSlug: string | null
  ): TrolleyCard[] {
    const cards: TrolleyCard[] = [];
    const brandParts = targetBrand
      .split(',')
      .map((b) => b.trim())
      .filter(Boolean);
    const nonRetailerBrandParts = brandParts.filter((b) => !matchSupermarket(b));
    const targetBrandTokens = tokenizeMatchWords(
      (nonRetailerBrandParts.length > 0 ? nonRetailerBrandParts : brandParts).join(' ')
    );
    const targetBrandSet = new Set(targetBrandTokens);

    // Strip redundant brand tokens from name tokens so core food nouns carry full weight
    const allNameTokens = tokenizeMatchWords(targetName);
    const filteredNameTokens = allNameTokens.filter((t) => !targetBrandSet.has(t));
    const targetNameTokens =
      filteredNameTokens.length > 0 ? filteredNameTokens : allNameTokens;
    const targetNameSet = new Set(targetNameTokens);
    const targetMeasure = parseQuantityMeasure(targetQty);

    const cardRegex =
      /<div class="product-item[^"]*"[^>]*>[\s\S]*?<a [^>]*href="(\/product\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m: RegExpExecArray | null;
    while ((m = cardRegex.exec(html)) !== null) {
      const href = m[1];
      const inner = m[2];
      const brandMatch = inner.match(/<div class="_brand">([\s\S]*?)<\/div>/);
      const descMatch = inner.match(/<div class="_desc">([\s\S]*?)<\/div>/);
      const sizeMatch = inner.match(/<div class="_size">([\s\S]*?)<\/div>/);

      const cardBrand = decodeHtmlEntities(brandMatch?.[1] || '');
      const cardDesc = decodeHtmlEntities(descMatch?.[1] || '');
      const cardSize = decodeHtmlEntities(sizeMatch?.[1] || '');
      if (!cardDesc && !cardBrand) continue;

      const cardCombinedText = `${cardBrand} ${cardDesc}`;
      if (isFoodQuery && containsForbiddenNonFoodTerm(cardCombinedText, targetName)) {
        continue;
      }

      const cardBrandLower = cardBrand.toLowerCase();
      const cardCombinedList = tokenizeMatchWords(cardCombinedText);
      const cardCombinedTokens = new Set(cardCombinedList);

      // Strict product-name overlap requirement (prevents brand-only or zero-name false positives)
      const nameHits = targetNameTokens.filter((nt) => cardCombinedTokens.has(nt)).length;
      const nameCoverage =
        targetNameTokens.length > 0 ? nameHits / targetNameTokens.length : 0;

      if (nameHits === 0) continue;
      if (targetNameTokens.length >= 2 && nameHits < 2 && nameCoverage < 0.6) {
        continue;
      }

      // Check retailer / brand alignment
      const cardBrandMarket = matchSubBrandToMarket(cardBrand);
      let brandMatched = true;
      let requiresStoreTableCheck = false;
      let score = 0;

      if (exclusiveMarketSlug) {
        // When product belongs to a specific retailer (e.g., Aldi), accept its own sub-brands or verify via product page store table
        const cardIsOtherStore =
          cardBrandMarket !== null && cardBrandMarket.slug !== exclusiveMarketSlug;
        if (cardIsOtherStore) {
          brandMatched = false;
          score -= 45;
        } else if (cardBrandMarket?.slug === exclusiveMarketSlug) {
          brandMatched = true;
          score += 24;
        } else if (targetBrandTokens.length > 0) {
          const brandHitCount = targetBrandTokens.filter(
            (bt) => cardBrandLower.includes(bt) || cardCombinedTokens.has(bt)
          ).length;
          if (brandHitCount > 0) {
            brandMatched = true;
            score += brandHitCount * 20;
          } else {
            // E.g. OFF says brand="Aldi", Trolley lists sub-brand="CRESTWOOD"
            brandMatched = true;
            requiresStoreTableCheck = true;
            score += 8;
          }
        }
      } else if (targetBrandTokens.length > 0) {
        const brandHitCount = targetBrandTokens.filter(
          (bt) => cardBrandLower.includes(bt) || cardCombinedTokens.has(bt)
        ).length;
        brandMatched = brandHitCount > 0;
        if (!brandMatched) {
          score -= 50;
        } else {
          score += brandHitCount * 20;
        }
      }

      const VARIANT_WORDS = new Set([
        'five', 'duopack', 'twin', 'spread', 'mini', 'snack', 'organic',
      ]);
      const variantPenalty = cardCombinedList.filter(
        (ct) => VARIANT_WORDS.has(ct) && !targetNameSet.has(ct) && !targetBrandSet.has(ct)
      ).length;
      const categoryMismatchPenalty = cardCombinedList.filter(
        (ct) => CATEGORY_MISMATCH_TERMS.has(ct) && !targetNameSet.has(ct) && !targetBrandSet.has(ct)
      ).length;

      if (categoryMismatchPenalty > 0) {
        brandMatched = false;
        score -= categoryMismatchPenalty * 35;
      }

      score += nameHits * 12 + nameCoverage * 20 - variantPenalty * 12;

      if (targetMeasure && cardSize) {
        const cardMeasure = parseQuantityMeasure(cardSize);
        if (
          cardMeasure &&
          cardMeasure.base === targetMeasure.base &&
          Math.abs(cardMeasure.amount - targetMeasure.amount) < 0.02
        ) {
          score += 18;
        }
      }

      cards.push({
        href,
        brand: cardBrand,
        desc: cardDesc,
        size: cardSize,
        score,
        brandMatched,
        nameHits,
        nameCoverage,
        requiresStoreTableCheck,
      });
    }

    return cards.sort((a, b) => b.score - a.score);
  }

  interface ParsedTrolleyCardElement {
    href: string;
    brand: string;
    desc: string;
    size: string;
    imageUrl: string | null;
    guidePrice: number | null;
    unitRaw: string;
  }

  function parseTrolleySearchCardElements(
    html: string,
    maxCards = 40
  ): ParsedTrolleyCardElement[] {
    const elements: ParsedTrolleyCardElement[] = [];
    const cardRegex =
      /<div class="product-item[^"]*"[^>]*>[\s\S]*?<a [^>]*href="(\/product\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
    let m: RegExpExecArray | null;
    while ((m = cardRegex.exec(html)) !== null && elements.length < maxCards) {
      const href = m[1];
      const inner = m[2];
      const brand = decodeHtmlEntities(
        inner.match(/<div class="_brand">([\s\S]*?)<\/div>/)?.[1] || ''
      );
      const desc = decodeHtmlEntities(
        inner.match(/<div class="_desc">([\s\S]*?)<\/div>/)?.[1] || ''
      );
      const size = decodeHtmlEntities(
        inner.match(/<div class="_size">([\s\S]*?)<\/div>/)?.[1] || ''
      );
      const imgSrc = inner.match(/<img [^>]*src="([^"]+)"/i)?.[1] || '';
      const imageUrl = imgSrc
        ? imgSrc.startsWith('http')
          ? imgSrc
          : `https://www.trolley.co.uk${imgSrc}`
        : null;
      const priceSection =
        inner.match(/<div class="_price">([\s\S]*?)<\/div>\s*<\/div>/i)?.[1] || inner;
      const unitRaw = decodeHtmlEntities(
        inner.match(/<div class="_per-item">([\s\S]*?)<\/div>/i)?.[1] || ''
      );
      const priceBeforeUnit = priceSection.replace(/<div class="_per-item">[\s\S]*?<\/div>/gi, '');
      const priceHit = priceBeforeUnit.match(/(?:&pound;|£)\s*(\d+(?:\.\d{2})?)/i);
      const guidePrice = priceHit ? Number(parseFloat(priceHit[1]).toFixed(2)) : null;

      elements.push({
        href,
        brand,
        desc,
        size,
        imageUrl,
        guidePrice,
        unitRaw,
      });
    }
    return elements;
  }

  interface ParsedComparisonRow {
    rawStoreName: string;
    standardPrice: number | null;
    loyaltyPrice: number | null;
    loyaltyScheme: string | null;
    visitUrl: string | null;
  }

  function parseTrolleyComparisonRows(
    pHtml: string,
    defaultSchemeLabel: 'Offer' | 'Offer Price'
  ): ParsedComparisonRow[] {
    const ctStart = pHtml.indexOf('class="comparison-table"');
    if (ctStart < 0) return [];
    const ctEnd = pHtml.indexOf('<h2>Supermarket Alternatives</h2>', ctStart);
    const ctSlice = pHtml.slice(ctStart, ctEnd > ctStart ? ctEnd : ctStart + 15000);
    const rows = ctSlice.split('<div class="_item">').slice(1);
    const parsed: ParsedComparisonRow[] = [];

    for (const row of rows) {
      const storeTitleMatch =
        row.match(/class="store-logo[^"]*"[^>]*title="([^"]+)"/i) ||
        row.match(/<title>([^<]+)<\/title>/i);
      const rawStoreName = decodeHtmlEntities(storeTitleMatch?.[1] || '');
      if (!rawStoreName) continue;

      const priceHtml =
        row.match(/<div class="_price">([\s\S]*?)<\/div>\s*<\/div>/i)?.[1] ||
        row.match(/<b>([\s\S]*?)<\/b>/i)?.[1] ||
        row;
      const delMatch =
        priceHtml.match(/<del>[\s\S]*?&pound;\s*(\d+(?:\.\d{2})?)/i) ||
        priceHtml.match(/<del>[\s\S]*?£\s*(\d+(?:\.\d{2})?)/i);
      const allPrices = [
        ...priceHtml
          .replace(/<del>[\s\S]*?<\/del>/gi, '')
          .matchAll(/(?:&pound;|£)\s*(\d+(?:\.\d{2})?)/gi),
      ].map((pm) => parseFloat(pm[1]));

      const currentPrice = allPrices[0] ?? null;
      const oldPrice = delMatch ? parseFloat(delMatch[1]) : null;
      const standardPrice =
        oldPrice && currentPrice && oldPrice > currentPrice
          ? Number(oldPrice.toFixed(2))
          : currentPrice !== null
            ? Number(currentPrice.toFixed(2))
            : null;
      const loyaltyPrice =
        oldPrice && currentPrice && oldPrice > currentPrice
          ? Number(currentPrice.toFixed(2))
          : null;

      let loyaltyScheme: string | null = null;
      if (loyaltyPrice !== null) {
        const rowLower = row.toLowerCase();
        if (rowLower.includes('clubcard')) loyaltyScheme = 'Clubcard';
        else if (rowLower.includes('nectar')) loyaltyScheme = 'Nectar';
        else if (rowLower.includes('more')) loyaltyScheme = 'More Card';
        else if (rowLower.includes('member')) loyaltyScheme = 'Member Price';
        else loyaltyScheme = defaultSchemeLabel;
      }

      const visitUrl =
        row.match(/href="(https:\/\/redirect\.trolley\.co\.uk\/[^"]+)"/i)?.[1] || null;

      parsed.push({
        rawStoreName,
        standardPrice,
        loyaltyPrice,
        loyaltyScheme,
        visitUrl,
      });
    }

    return parsed;
  }

  interface ParsedTrolleyAlternative {
    altHref: string;
    rawStoreName: string;
    altTitle: string;
    altPrice: number | null;
    altSize: string;
  }

  function parseTrolleyAlternativeElements(
    pHtml: string,
    maxCount = 10
  ): ParsedTrolleyAlternative[] {
    const altIdx = pHtml.indexOf('store-alternatives');
    if (altIdx < 0) return [];
    const altSlice = pHtml.slice(altIdx, altIdx + 12000);
    const altRegex =
      /<a [^>]*href="(\/product\/[^"]+)"[^>]*class="size-item"[^>]*>([\s\S]*?)<\/a>/g;
    const results: ParsedTrolleyAlternative[] = [];
    let am: RegExpExecArray | null;
    while ((am = altRegex.exec(altSlice)) !== null && results.length < maxCount) {
      const altHref = `https://www.trolley.co.uk${am[1]}`;
      const altInner = am[2];
      const altStoreMatch =
        altInner.match(/class="store-logo[^"]*"[^>]*title="([^"]+)"/i) ||
        altInner.match(/<title>([^<]+)<\/title>/i);
      const rawStoreName = decodeHtmlEntities(altStoreMatch?.[1] || '');
      if (!rawStoreName) continue;

      const divs = [...altInner.matchAll(/<div[^>]*>([\s\S]*?)<\/div>/g)].map((d) =>
        decodeHtmlEntities(d[1])
      );
      const altTitle = divs.find((t) => t && !t.startsWith('£')) || '';
      const priceHit = altInner.match(/(?:&pound;|£)\s*(\d+(?:\.\d{2})?)/i);
      const altPrice = priceHit ? Number(parseFloat(priceHit[1]).toFixed(2)) : null;
      const altSize = altTitle.match(/(\d+(?:\.\d+)?\s*(?:kg|g|ml|cl|l))\b/i)?.[1] || '';

      results.push({
        altHref,
        rawStoreName,
        altTitle,
        altPrice,
        altSize,
      });
    }
    return results;
  }

  interface ParsedLidlGridItem {
    title: string;
    category: string;
    price: number | null;
    url: string | undefined;
    imageUrl: string | null;
    barcode: string | undefined;
  }

  function parseLidlSearchGridItems(html: string, maxItems = 24): ParsedLidlGridItem[] {
    const gridRegex = /data-grid-data="([^"]+)"/g;
    const items: ParsedLidlGridItem[] = [];
    let gm: RegExpExecArray | null;
    let count = 0;
    while ((gm = gridRegex.exec(html)) !== null && count < maxItems) {
      count++;
      let parsed: {
        fullTitle?: string;
        title?: string;
        canonicalUrl?: string;
        canonicalPath?: string;
        image?: string;
        image_V1?: { image?: string };
        ians?: string[];
        price?: { price?: number };
        keyfacts?: { analyticsCategory?: string; wonCategoryPrimary?: string };
      } | null = null;
      try {
        parsed = JSON.parse(decodeHtmlEntities(gm[1]));
      } catch {
        continue;
      }
      if (!parsed) continue;
      const title = decodeHtmlEntities(parsed.fullTitle || parsed.title || '').replace(/^-\s*/, '');
      if (!title) continue;

      const category = `${parsed.keyfacts?.analyticsCategory || ''} ${
        parsed.keyfacts?.wonCategoryPrimary || ''
      }`.trim();
      const price =
        typeof parsed.price?.price === 'number' && parsed.price.price > 0
          ? Number(parsed.price.price.toFixed(2))
          : null;
      const itemHref = parsed.canonicalUrl || parsed.canonicalPath || '';
      const url = itemHref
        ? itemHref.startsWith('http')
          ? itemHref
          : `https://www.lidl.co.uk${itemHref}`
        : undefined;
      const rawBarcode = Array.isArray(parsed.ians)
        ? String(parsed.ians[0] || '').replace(/[^0-9]/g, '')
        : '';
      const barcode =
        rawBarcode.length >= 7 && rawBarcode.length <= 14 ? rawBarcode : undefined;

      items.push({
        title,
        category,
        price,
        url,
        imageUrl: parsed.image || parsed.image_V1?.image || null,
        barcode,
      });
    }
    return items;
  }

  app.get('/api/price-search', async (req, res) => {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 letters to search prices.' });
      return;
    }

    const cacheKey = query.toLowerCase();
    const cached = priceSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const responsePayload = await withInFlightDedup(`psearch:${cacheKey}`, async () => {
        const queryTokens = tokenizeMatchWords(query);
        const isFoodQuery = !NON_FOOD_REJECT_TERMS.some((term) =>
          query.toLowerCase().includes(term)
        );

        interface PriceSearchCandidate {
          id: string;
          title: string;
          brand: string;
          packSize?: string;
          barcode?: string;
          stores?: string;
          imageUrl?: string | null;
          guidePrice?: number | null;
          guideUnitLabel?: string | null;
          source: 'Trolley.co.uk' | 'Lidl UK' | 'Open Food Facts';
          directProductUrl?: string;
          _score: number;
        }

        const candidates: PriceSearchCandidate[] = [];
        const offFallbackProducts: ReturnType<typeof normalizeProduct>[] = [];

        const trolleySearchPromise = (async () => {
          try {
            const html = await fetchTrolleyHtml(
              `https://www.trolley.co.uk/search/?from=search&q=${encodeURIComponent(query)}`,
              6500
            );
            const rawCards = parseTrolleySearchCardElements(html, 28);
            rawCards.forEach((card, index) => {
              const title = card.desc || card.brand;
              if (!title) return;
              const combined = `${card.brand} ${title}`.trim();
              if (isFoodQuery && containsForbiddenNonFoodTerm(combined, query)) return;

              const tokens = new Set(tokenizeMatchWords(combined));
              const hits = queryTokens.filter((qt) => tokens.has(qt)).length;
              if (queryTokens.length > 0 && hits === 0) return;

              const inferredMarket = matchSubBrandToMarket(card.brand);
              const coverage = queryTokens.length > 0 ? hits / queryTokens.length : 1;
              const count = index + 1;
              const score =
                hits * 18 +
                coverage * 25 +
                (card.guidePrice !== null ? 15 : 0) +
                (count <= 6 ? 12 - count : 0);

              candidates.push({
                id: `trolley_${card.href.replace(/[^a-zA-Z0-9_-]+/g, '_')}`,
                title,
                brand: card.brand,
                packSize: card.size || undefined,
                stores: inferredMarket?.name || undefined,
                imageUrl: card.imageUrl,
                guidePrice: card.guidePrice,
                guideUnitLabel: card.unitRaw || null,
                source: 'Trolley.co.uk',
                directProductUrl: `https://www.trolley.co.uk${card.href}`,
                _score: score,
              });
            });
          } catch {
            // Continue gracefully if Trolley search fails
          }
        })();

        const lidlSearchPromise = (async () => {
          try {
            const lidlUrl = `https://www.lidl.co.uk/q/search?q=${encodeURIComponent(query)}`;
            const html = await fetchTrolleyHtml(lidlUrl, 5000);
            const gridItems = parseLidlSearchGridItems(html, 18);
            for (const item of gridItems) {
              if (isFoodQuery) {
                if (item.category && !item.category.toLowerCase().includes('food')) continue;
                if (containsForbiddenNonFoodTerm(item.title, query)) continue;
              }

              const tokens = new Set(tokenizeMatchWords(`${item.title} lidl`));
              const hits = queryTokens.filter((qt) => tokens.has(qt)).length;
              if (queryTokens.length > 0 && hits === 0) continue;

              const unit = computeUnitPrice(item.price, item.title);
              const coverage = queryTokens.length > 0 ? hits / queryTokens.length : 1;

              candidates.push({
                id: `lidl_${(item.url || item.title).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 80)}`,
                title: item.title,
                brand: 'Lidl',
                barcode: item.barcode,
                stores: 'Lidl',
                imageUrl: item.imageUrl,
                guidePrice: item.price,
                guideUnitLabel: unit.unitPriceLabel,
                source: 'Lidl UK',
                directProductUrl: item.url,
                _score: hits * 16 + coverage * 22 + (item.price !== null ? 14 : 0),
              });
            }
          } catch {
            // Continue gracefully if Lidl search fails
          }
        })();

        const offSearchPromise = (async () => {
          try {
            const ukUrl = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
              query
            )}&countries_tags=en:united-kingdom&page_size=12&fields=${OFF_FIELDS}`;
            const payload = (await fetchJsonWithTimeout(ukUrl, 6000)) as {
              hits?: RawOffProduct[];
            };
            if (!Array.isArray(payload.hits)) return;
            for (const raw of payload.hits) {
              const title = (raw.product_name_en || raw.product_name || '').trim();
              const code = String(raw.code || '').replace(/[^0-9]/g, '');
              if (!title || code.length < 7) continue;
              const brand = toCommaString(raw.brands);
              const combined = `${brand} ${title}`.trim();
              if (isFoodQuery && containsForbiddenNonFoodTerm(combined, query)) continue;

              const normalized = normalizeProduct(raw, code, 'openfoodfacts');
              offFallbackProducts.push(normalized);

              const tokens = new Set(tokenizeMatchWords(combined));
              const hits = queryTokens.filter((qt) => tokens.has(qt)).length;
              if (queryTokens.length > 0 && hits === 0) continue;

              const coverage = queryTokens.length > 0 ? hits / queryTokens.length : 1;
              candidates.push({
                id: `off_${code}`,
                title,
                brand,
                packSize: normalized.quantity || undefined,
                barcode: code,
                stores: normalized.stores || undefined,
                imageUrl: normalized.thumbnailUrl || normalized.imageUrl,
                guidePrice: null,
                guideUnitLabel: null,
                source: 'Open Food Facts',
                _score: hits * 14 + coverage * 18,
              });
            }
          } catch {
            // Continue gracefully if OFF search fails
          }
        })();

        await Promise.all([trolleySearchPromise, lidlSearchPromise, offSearchPromise]);

        // Deduplicate closely matching items across sources (prefer priced Trolley/Lidl entries)
        const sorted = candidates.sort((a, b) => b._score - a._score);
        const deduped: typeof candidates = [];
        const seenKeys = new Set<string>();
        for (const item of sorted) {
          const normKey = `${item.brand.toLowerCase().split(',')[0].trim()}|${tokenizeMatchWords(
            item.title
          )
            .slice(0, 4)
            .join('_')}|${(item.packSize || '').toLowerCase().replace(/\s+/g, '')}`;
          if (seenKeys.has(normKey)) continue;
          seenKeys.add(normKey);
          deduped.push(item);
          if (deduped.length >= 24) break;
        }

        const items = deduped.map(({ _score, ...rest }) => rest);
        const payload = {
          query,
          items,
          fallbackProducts: offFallbackProducts.slice(0, 12),
        };

        setBoundedCache(priceSearchCache, cacheKey, {
          expiresAt: Date.now() + 1000 * 60 * 20,
          data: payload,
        });

        return payload;
      });

      res.json(responsePayload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Price search failed';
      res.status(502).json({
        error: 'Could not search supermarket prices right now.',
        detail: message,
      });
    }
  });

  app.get('/api/recipe-ingredient-prices', async (req, res) => {
    const rawQuery = String(req.query.q || '').trim();
    if (rawQuery.length < 2) {
      res.status(400).json({ error: 'Provide an ingredient name to look up prices.' });
      return;
    }

    const cacheKey = rawQuery.toLowerCase();
    const cached = ingredientPriceCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const payload = await withInFlightDedup(`recprice:${cacheKey}`, async () => {
        interface StorePriceQuote {
          storeSlug: string;
          storeName: string;
          price: number;
          loyaltyPrice: number | null;
          loyaltyScheme: string | null;
          unitPriceLabel: string | null;
          matchedTitle: string;
          packSize: string;
          storeUrl: string;
        }

        const cleanIngredientTerm = (input: string, stripSoftQualifiers: boolean): string => {
          let text = input
            .replace(/\([^)]*\)/g, ' ')
            .replace(/^\s*\d+(?:[.,/]\d+)?\s*(?:x|kg|g|ml|cl|l|tbsp|tsp|oz|lb|tin|tins|can|cans|pack|packs|clove|cloves|slice|slices|sprig|sprigs|bunch|bunches)?\b/i, ' ')
            .replace(/\b(?:finely|roughly|thinly|freshly)\s+(?:chopped|diced|sliced|grated|minced|crushed|ground)\b/gi, ' ')
            .replace(/\b(?:chopped|diced|sliced|grated|minced|crushed|peeled|deseeded|halved|quartered|trimmed|washed|drained|rinsed|beaten|melted|softened|to taste|for frying|for serving|optional|or similar|or equivalent)\b/gi, ' ');

          if (stripSoftQualifiers) {
            text = text.replace(
              /\b(?:fresh|tinned|canned|dried|free[- ]range|organic|large|medium|small|ripe|baby|extra virgin|unsalted|salted|cloves?|bunch(?:es)?|sprigs?|leaves?|fillets?|breasts?|halves?)\b/gi,
              ' '
            );
          }

          return text
            .replace(/[,/;]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 80);
        };

        const primaryTerm = cleanIngredientTerm(rawQuery, false) || rawQuery;
        const fallbackTerm = cleanIngredientTerm(rawQuery, true);
        const termsToTry = Array.from(
          new Set([primaryTerm, fallbackTerm].filter((t) => t.length >= 2))
        );

        const lookupForTerm = async (
          term: string
        ): Promise<{ quotes: StorePriceQuote[]; matchedTitle: string; packSize: string }> => {
          const storeMap = new Map<string, StorePriceQuote>();
          const queryTokens = tokenizeMatchWords(term);
          const isFoodQuery = !NON_FOOD_REJECT_TERMS.some((t) => term.toLowerCase().includes(t));

          const recordQuote = (quote: StorePriceQuote) => {
            if (!Number.isFinite(quote.price) || quote.price <= 0) return;
            const incomingEff =
              typeof quote.loyaltyPrice === 'number' && quote.loyaltyPrice > 0
                ? quote.loyaltyPrice
                : quote.price;
            const existing = storeMap.get(quote.storeSlug);
            if (!existing) {
              storeMap.set(quote.storeSlug, quote);
              return;
            }
            const existingEff =
              typeof existing.loyaltyPrice === 'number' && existing.loyaltyPrice > 0
                ? existing.loyaltyPrice
                : existing.price;
            if (incomingEff < existingEff) {
              storeMap.set(quote.storeSlug, quote);
            }
          };

          const trolleyPromise = (async () => {
            try {
              const searchHtml = await fetchTrolleyHtml(
                `https://www.trolley.co.uk/search/?from=search&q=${encodeURIComponent(term)}`,
                6000
              );

              interface IngredientCard {
                href: string;
                brand: string;
                desc: string;
                size: string;
                guidePrice: number | null;
                unitRaw: string;
                marketSlug: string | null;
                marketName: string | null;
                score: number;
              }

              const cards: IngredientCard[] = [];
              const rawCards = parseTrolleySearchCardElements(searchHtml, 24);

              rawCards.forEach((rawCard, index) => {
                const title = rawCard.desc || rawCard.brand;
                if (!title) return;

                const combined = `${rawCard.brand} ${title}`.trim();
                if (isFoodQuery && containsForbiddenNonFoodTerm(combined, term)) return;

                const tokens = new Set(tokenizeMatchWords(combined));
                const hits = queryTokens.filter((qt) => tokens.has(qt)).length;
                const coverage = queryTokens.length > 0 ? hits / queryTokens.length : 1;
                if (queryTokens.length > 0 && hits === 0) return;
                if (queryTokens.length >= 2 && hits < 2 && coverage < 0.5) return;

                const inferredMarket = matchSubBrandToMarket(rawCard.brand);
                const idx = index + 1;
                const score =
                  hits * 18 +
                  coverage * 24 +
                  (rawCard.guidePrice !== null ? 14 : 0) +
                  (inferredMarket ? 6 : 0) +
                  (idx <= 6 ? 10 - idx : 0);

                cards.push({
                  href: rawCard.href,
                  brand: rawCard.brand,
                  desc: rawCard.desc,
                  size: rawCard.size,
                  guidePrice: rawCard.guidePrice,
                  unitRaw: rawCard.unitRaw,
                  marketSlug: inferredMarket?.slug || null,
                  marketName: inferredMarket?.name || null,
                  score,
                });
              });

              cards.sort((a, b) => b.score - a.score);

              for (const card of cards) {
                if (card.marketSlug && card.marketName && card.guidePrice !== null && card.guidePrice > 0) {
                  const fullTitle = [card.brand, card.desc].filter(Boolean).join(' ').trim();
                  recordQuote({
                    storeSlug: card.marketSlug,
                    storeName: card.marketName,
                    price: card.guidePrice,
                    loyaltyPrice: null,
                    loyaltyScheme: null,
                    unitPriceLabel: card.unitRaw || null,
                    matchedTitle: fullTitle,
                    packSize: card.size,
                    storeUrl: `https://www.trolley.co.uk${card.href}`,
                  });
                }
              }

              const pagesToInspect = cards.slice(0, 2);
              await Promise.all(
                pagesToInspect.map(async (card) => {
                  try {
                    const productUrl = `https://www.trolley.co.uk${card.href}`;
                    const pHtml = await fetchTrolleyHtml(productUrl, 5500);
                    const pageTitle = decodeHtmlEntities(
                      pHtml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || ''
                    );
                    if (isFoodQuery && containsForbiddenNonFoodTerm(pageTitle, term)) return;

                    const pagePackSize =
                      decodeHtmlEntities(
                        pHtml.match(/<div class="_size">[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/)?.[1] || ''
                      ) || card.size;
                    const fullTitle = [card.brand, card.desc].filter(Boolean).join(' ').trim();

                    for (const row of parseTrolleyComparisonRows(pHtml, 'Offer')) {
                      const market = matchSupermarket(row.rawStoreName);
                      if (!market || row.standardPrice === null || row.standardPrice <= 0) continue;
                      const unit = computeUnitPrice(
                        row.loyaltyPrice ?? row.standardPrice,
                        pagePackSize
                      );
                      recordQuote({
                        storeSlug: market.slug,
                        storeName: market.name,
                        price: row.standardPrice,
                        loyaltyPrice: row.loyaltyPrice,
                        loyaltyScheme: row.loyaltyScheme,
                        unitPriceLabel: unit.unitPriceLabel,
                        matchedTitle: fullTitle,
                        packSize: pagePackSize,
                        storeUrl: row.visitUrl || productUrl,
                      });
                    }

                    for (const alt of parseTrolleyAlternativeElements(pHtml, 10)) {
                      const market = matchSupermarket(alt.rawStoreName);
                      if (!market) continue;
                      const altTitle = alt.altTitle || term;
                      if (isFoodQuery && containsForbiddenNonFoodTerm(altTitle, term)) continue;

                      const altTokens = new Set(tokenizeMatchWords(altTitle));
                      const overlap = queryTokens.filter((qt) => altTokens.has(qt)).length;
                      if (queryTokens.length > 0 && overlap === 0) continue;
                      if (alt.altPrice === null || alt.altPrice <= 0) continue;

                      const unit = computeUnitPrice(alt.altPrice, alt.altSize || altTitle);
                      recordQuote({
                        storeSlug: market.slug,
                        storeName: market.name,
                        price: alt.altPrice,
                        loyaltyPrice: null,
                        loyaltyScheme: null,
                        unitPriceLabel: unit.unitPriceLabel,
                        matchedTitle: altTitle,
                        packSize: alt.altSize,
                        storeUrl: alt.altHref,
                      });
                    }
                  } catch {
                    // Ignore individual candidate fetch errors
                  }
                })
              );
            } catch {
              // Continue gracefully if Trolley fails
            }
          })();

          const lidlPromise = (async () => {
            try {
              const lidlUrl = `https://www.lidl.co.uk/q/search?q=${encodeURIComponent(term)}`;
              const html = await fetchTrolleyHtml(lidlUrl, 4500);
              const gridItems = parseLidlSearchGridItems(html, 14);
              let bestLidl: {
                price: number;
                title: string;
                url: string;
                score: number;
              } | null = null;

              for (const item of gridItems) {
                if (item.price === null) continue;
                if (isFoodQuery) {
                  if (item.category && !item.category.toLowerCase().includes('food')) continue;
                  if (containsForbiddenNonFoodTerm(item.title, term)) continue;
                }

                const tokens = new Set(tokenizeMatchWords(item.title));
                const hits = queryTokens.filter((qt) => tokens.has(qt)).length;
                const coverage = queryTokens.length > 0 ? hits / queryTokens.length : 1;
                if (queryTokens.length > 0 && hits === 0) continue;
                if (queryTokens.length >= 2 && hits < 2 && coverage < 0.5) continue;

                const fullUrl = item.url || lidlUrl;
                const score = hits * 18 + coverage * 20;

                if (
                  !bestLidl ||
                  score > bestLidl.score ||
                  (score === bestLidl.score && item.price < bestLidl.price)
                ) {
                  bestLidl = { price: item.price, title: item.title, url: fullUrl, score };
                }
              }

              if (bestLidl) {
                const unit = computeUnitPrice(bestLidl.price, bestLidl.title);
                recordQuote({
                  storeSlug: 'lidl',
                  storeName: 'Lidl',
                  price: bestLidl.price,
                  loyaltyPrice: null,
                  loyaltyScheme: null,
                  unitPriceLabel: unit.unitPriceLabel,
                  matchedTitle: bestLidl.title,
                  packSize: '',
                  storeUrl: bestLidl.url,
                });
              }
            } catch {
              // Continue gracefully if Lidl fails
            }
          })();

          await Promise.all([trolleyPromise, lidlPromise]);

          const quotes = Array.from(storeMap.values()).sort((a, b) => {
            const aEff = a.loyaltyPrice && a.loyaltyPrice > 0 ? a.loyaltyPrice : a.price;
            const bEff = b.loyaltyPrice && b.loyaltyPrice > 0 ? b.loyaltyPrice : b.price;
            return aEff - bEff;
          });

          return {
            quotes,
            matchedTitle: quotes[0]?.matchedTitle || '',
            packSize: quotes[0]?.packSize || '',
          };
        };

        let usedTerm = termsToTry[0] || rawQuery;
        let result = await lookupForTerm(usedTerm);

        if (result.quotes.length === 0 && termsToTry.length > 1) {
          usedTerm = termsToTry[1];
          result = await lookupForTerm(usedTerm);
        }

        const responsePayload = {
          query: rawQuery,
          searchedTerm: usedTerm,
          matchedTitle: result.matchedTitle,
          packSize: result.packSize,
          storePrices: result.quotes,
          checkedAt: new Date().toISOString(),
        };

        setBoundedCache(ingredientPriceCache, cacheKey, {
          expiresAt: Date.now() + 1000 * 60 * 20,
          data: responsePayload,
        });

        return responsePayload;
      });

      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ingredient price lookup failed';
      res.status(502).json({
        error: 'Could not look up ingredient prices right now.',
        detail: message,
      });
    }
  });

  app.get('/api/supermarket-prices', async (req, res) => {
    const barcode = String(req.query.barcode || '').replace(/[^0-9]/g, '');
    const query = String(req.query.q || '').trim();
    const reqBrand = String(req.query.brand || '').trim();
    const reqQuantity = String(req.query.quantity || '').trim();
    const reqStores = String(req.query.stores || '').trim();
    const reqCategories = String(req.query.categories || '').trim();
    const rawDirectUrl = String(req.query.directProductUrl || '').trim();

    const isTrolleyDirectUrl = /^https:\/\/(?:www\.)?trolley\.co\.uk\/product\/[a-zA-Z0-9\-_\/?=&]+$/i.test(
      rawDirectUrl
    );
    const isLidlDirectUrl = /^https:\/\/(?:www\.)?lidl\.co\.uk\/p\/[a-zA-Z0-9\-_\/?=&]+$/i.test(
      rawDirectUrl
    );
    const directProductUrl =
      isTrolleyDirectUrl || isLidlDirectUrl ? rawDirectUrl : '';

    if (!barcode && query.length < 2 && !directProductUrl) {
      res.status(400).json({ error: 'Provide a barcode or product search query.' });
      return;
    }

    const cacheKey = directProductUrl
      ? `dir|${directProductUrl.toLowerCase()}|${reqStores.toLowerCase()}`
      : barcode
        ? `bc|${barcode}|${reqQuantity.toLowerCase()}|${reqStores.toLowerCase()}`
        : `q|${query.toLowerCase()}|${reqBrand.toLowerCase()}|${reqQuantity.toLowerCase()}|${reqStores.toLowerCase()}`;

    const cached = productPriceCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const responsePayload = await withInFlightDedup(`sprice:${cacheKey}`, async () => {
        let productBrands = reqBrand;
        let productQuantity = reqQuantity;
        let productCategories = reqCategories;
        let productStoresList: string[] = reqStores
          ? reqStores.split(',').map((s) => s.trim()).filter(Boolean)
          : [];
        let productName = query;

        const hasFullClientMetadata = Boolean(query && reqBrand && reqQuantity);
        if (barcode && !hasFullClientMetadata) {
          try {
            const url = `https://uk.openfoodfacts.org/api/v2/product/${barcode}.json?fields=product_name,product_name_en,brands,quantity,stores,stores_tags,categories`;
            const payload = (await fetchJsonWithTimeout(url, 6500)) as {
              status?: number;
              product?: {
                product_name?: string;
                product_name_en?: string;
                brands?: string;
                quantity?: string;
                stores?: string;
                stores_tags?: string[];
                categories?: string;
              };
            };
            if (payload.status === 1 && payload.product) {
              productName =
                payload.product.product_name_en ||
                payload.product.product_name ||
                query;
              if (!productBrands && typeof payload.product.brands === 'string') {
                productBrands = payload.product.brands;
              }
              if (!productQuantity && typeof payload.product.quantity === 'string') {
                productQuantity = payload.product.quantity;
              }
              if (!productCategories && typeof payload.product.categories === 'string') {
                productCategories = payload.product.categories;
              }
              const rawStores = [
                ...productStoresList,
                ...(typeof payload.product.stores === 'string'
                  ? payload.product.stores.split(',')
                  : []),
                ...(Array.isArray(payload.product.stores_tags)
                  ? payload.product.stores_tags
                  : []),
              ];
              productStoresList = Array.from(
                new Set(rawStores.map((s) => s.trim()).filter(Boolean))
              );
            }
          } catch {
            // Continue with passed query/brand/quantity/stores
          }
        }

        const displayProductName = productName || query || `Barcode ${barcode}`;
        const primaryBrand = productBrands.split(',')[0]?.trim() || '';
        const brandAlreadyInName =
          primaryBrand.length > 0 &&
          displayProductName.toLowerCase().includes(primaryBrand.toLowerCase());
        const searchQueryLabel =
          primaryBrand && !brandAlreadyInName
            ? `${primaryBrand} ${displayProductName}`.trim()
            : displayProductName.trim();

        const isFoodQuery = !NON_FOOD_REJECT_TERMS.some((term) =>
          `${displayProductName} ${productCategories}`.toLowerCase().includes(term)
        );

        const matchedStoreMarkets = productStoresList
          .map((s) => matchSupermarket(s))
          .filter((m): m is NonNullable<typeof m> => m !== null);
        const brandInferredMarket = matchSubBrandToMarket(productBrands);
        const uniqueHintMap = new Map<string, (typeof UK_SUPERMARKETS)[number]>();
        for (const m of matchedStoreMarkets) uniqueHintMap.set(m.slug, m);
        if (brandInferredMarket) uniqueHintMap.set(brandInferredMarket.slug, brandInferredMarket);
        const knownRetailerHints = Array.from(uniqueHintMap.values());

        let exclusiveMarket: (typeof UK_SUPERMARKETS)[number] | null = null;
        if (brandInferredMarket) {
          exclusiveMarket = brandInferredMarket;
        } else if (knownRetailerHints.length === 1 && matchedStoreMarkets.length >= 1) {
          exclusiveMarket = knownRetailerHints[0];
        }

        const cleanNameOnly = displayProductName
          .replace(/\([^)]*\)/g, ' ')
          .replace(/\b\d+(?:\.\d+)?\s*(g|kg|ml|cl|l|pack|pk)\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();

        type OfferEntry = {
          storeSlug: string;
          storeName: string;
          matchedProductTitle: string;
          packSize?: string;
          matchTier: 'exact' | 'equivalent' | 'similar';
          standardPrice: number | null;
          loyaltyPrice?: number | null;
          loyaltyScheme?: string | null;
          unitPriceValue?: number | null;
          unitPriceLabel?: string | null;
          unitBase?: 'kg' | 'L' | 'item' | null;
          currency: string;
          inStock: boolean;
          source: 'Trolley.co.uk' | 'Open Prices' | 'Open Food Facts' | 'Lidl UK';
          checkedDate?: string;
          storeUrl?: string;
        };

        const offersMap = new Map<string, OfferEntry>();

        const addOffer = (offer: OfferEntry) => {
          const key = `${offer.storeSlug}:${offer.matchTier}`;
          const existing = offersMap.get(key);
          if (!existing) {
            offersMap.set(key, offer);
            return;
          }
          if (existing.standardPrice === null && offer.standardPrice !== null) {
            offersMap.set(key, offer);
          }
        };

        const openPricesPromise = barcode
          ? fetchJsonWithTimeout(
              `https://prices.openfoodfacts.org/api/v1/prices?product_code=${encodeURIComponent(
                barcode
              )}&currency=GBP&size=30`,
              6000
            ).catch(() => null)
          : Promise.resolve(null);

        const lidlDirectPromise = (async () => {
          if (exclusiveMarket && exclusiveMarket.slug !== 'lidl') return;
          const queryTerm = cleanNameOnly || displayProductName;
          if (!queryTerm || queryTerm.length < 2) return;
          try {
            const lidlUrl = `https://www.lidl.co.uk/q/search?q=${encodeURIComponent(queryTerm)}`;
            const html = await fetchTrolleyHtml(lidlUrl, 5000);
            const gridItems = parseLidlSearchGridItems(html, 24);
            const coreTokens = tokenizeMatchWords(cleanNameOnly || displayProductName);
            const nonLidlBrandTokens = tokenizeMatchWords(
              productBrands
                .split(',')
                .filter((b) => !matchSupermarket(b))
                .join(' ')
            );

            let bestLidlMatch: {
              title: string;
              price: number | null;
              url: string;
              score: number;
              exactEligible: boolean;
            } | null = null;

            for (const item of gridItems) {
              if (isFoodQuery) {
                if (item.category && !item.category.toLowerCase().includes('food')) continue;
                if (containsForbiddenNonFoodTerm(item.title, displayProductName)) continue;
              }

              const titleTokens = new Set(tokenizeMatchWords(item.title));
              const hits = coreTokens.filter((t) => titleTokens.has(t)).length;
              const coverage = coreTokens.length > 0 ? hits / coreTokens.length : 0;
              if (hits === 0 || (coreTokens.length >= 2 && hits < 2 && coverage < 0.65)) {
                continue;
              }

              const fullUrl = item.url || lidlUrl;
              const brandPresent =
                nonLidlBrandTokens.length === 0 ||
                nonLidlBrandTokens.some((bt) => titleTokens.has(bt));

              const isDirectLidlMatch =
                isLidlDirectUrl &&
                fullUrl.replace(/\/$/, '').toLowerCase() ===
                  directProductUrl.replace(/\/$/, '').toLowerCase();

              const exactEligible =
                isDirectLidlMatch ||
                ((exclusiveMarket?.slug === 'lidl' || brandPresent) &&
                  coverage >= 0.7 &&
                  hits >= Math.min(2, coreTokens.length));
              const score =
                (isDirectLidlMatch ? 200 : 0) +
                hits * 15 +
                coverage * 25 +
                (brandPresent ? 15 : 0);

              if (!bestLidlMatch || score > bestLidlMatch.score) {
                bestLidlMatch = {
                  title: item.title,
                  price: item.price,
                  url: fullUrl,
                  score,
                  exactEligible,
                };
              }
            }

            if (bestLidlMatch) {
              const unit = computeUnitPrice(
                bestLidlMatch.price,
                bestLidlMatch.title,
                productQuantity
              );
              addOffer({
                storeSlug: 'lidl',
                storeName: 'Lidl',
                matchedProductTitle: bestLidlMatch.title,
                packSize: productQuantity || undefined,
                matchTier: bestLidlMatch.exactEligible ? 'exact' : 'equivalent',
                standardPrice: bestLidlMatch.price,
                loyaltyPrice: null,
                loyaltyScheme: null,
                unitPriceValue: unit.unitPriceValue,
                unitPriceLabel: unit.unitPriceLabel,
                unitBase: unit.unitBase,
                currency: '£',
                inStock: true,
                source: 'Lidl UK',
                storeUrl: bestLidlMatch.url,
              });
            }
          } catch {
            // Lidl lookup failed; continue gracefully
          }
        })();

        const trolleyPromise = (async () => {
          try {
            const nonStoreBrand = productBrands
              .split(',')
              .map((b) => b.trim())
              .filter((b) => b && !matchSupermarket(b))
              .join(' ');
            const cleanNameNoBrand = nonStoreBrand
              ? cleanNameOnly
                  .replace(
                    new RegExp(`\\b${nonStoreBrand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'),
                    ''
                  )
                  .replace(/\s+/g, ' ')
                  .trim()
              : cleanNameOnly;

            const searchTerms = Array.from(
              new Set(
                [
                  exclusiveMarket && (cleanNameNoBrand || cleanNameOnly)
                    ? `${exclusiveMarket.name} ${cleanNameNoBrand || cleanNameOnly}`
                    : '',
                  nonStoreBrand && cleanNameNoBrand
                    ? `${nonStoreBrand} ${cleanNameNoBrand}`
                    : '',
                  searchQueryLabel,
                  cleanNameOnly,
                ].filter((s) => s.length >= 2)
              )
            );

            let bestCard: TrolleyCard | null = null;
            let bestPageHtml: string | null = null;
            let fallbackCards: TrolleyCard[] = [];

            if (isTrolleyDirectUrl) {
              try {
                const pHtml = await fetchTrolleyHtml(directProductUrl);
                const pageTitleRaw = decodeHtmlEntities(
                  pHtml.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || ''
                );
                const titleClean = pageTitleRaw.split('|')[0]?.trim() || displayProductName;
                const pathname = new URL(directProductUrl).pathname;
                bestCard = {
                  href: pathname,
                  brand: productBrands.split(',')[0]?.trim() || '',
                  desc: titleClean,
                  size: productQuantity,
                  score: 100,
                  brandMatched: true,
                  nameHits: 1,
                  nameCoverage: 1,
                  requiresStoreTableCheck: false,
                };
                bestPageHtml = pHtml;
              } catch {
                // Fall back to search if direct page fetch fails
              }
            }

            if (!bestCard) {
              for (const term of searchTerms) {
                const searchHtml = await fetchTrolleyHtml(
                  `https://www.trolley.co.uk/search/?from=search&q=${encodeURIComponent(term)}`
                );
                const cards = parseTrolleySearchCards(
                  searchHtml,
                  productBrands,
                  displayProductName,
                  productQuantity,
                  isFoodQuery,
                  exclusiveMarket?.slug || null
                );
                if (cards.length > 0) {
                  fallbackCards = cards;
                  for (const candidate of cards.slice(0, 3)) {
                    if (!candidate.brandMatched || candidate.score < 22) continue;
                    const minRequiredHits =
                      tokenizeMatchWords(cleanNameOnly || displayProductName).length >= 2 ? 2 : 1;
                    if (candidate.nameHits < minRequiredHits && candidate.nameCoverage < 0.75) {
                      continue;
                    }

                    const candidateUrl = `https://www.trolley.co.uk${candidate.href}`;
                    const pHtml = await fetchTrolleyHtml(candidateUrl);
                    const pageTitleMatch = pHtml.match(/<title>([\s\S]*?)<\/title>/i);
                    const pageTitle = decodeHtmlEntities(pageTitleMatch?.[1] || '');
                    if (isFoodQuery && containsForbiddenNonFoodTerm(pageTitle, displayProductName)) {
                      continue;
                    }

                    if (candidate.requiresStoreTableCheck && exclusiveMarket) {
                      const hasExclusiveStoreInTable = pHtml
                        .toLowerCase()
                        .includes(`title="${exclusiveMarket.name.toLowerCase()}"`);
                      if (!hasExclusiveStoreInTable) {
                        continue;
                      }
                    }

                    bestCard = candidate;
                    bestPageHtml = pHtml;
                    break;
                  }
                  if (bestCard) break;
                }
              }
            }

            if (bestCard && bestPageHtml) {
              const productUrl = `https://www.trolley.co.uk${bestCard.href}`;
              const pHtml = bestPageHtml;
              const pagePackSizeMatch = pHtml.match(
                /<div class="_size">[\s\S]*?<div[^>]*>([\s\S]*?)<\/div>/
              );
              const pagePackSize =
                decodeHtmlEntities(pagePackSizeMatch?.[1] || '') ||
                bestCard.size ||
                productQuantity;

              const fullTitle = [bestCard.brand, bestCard.desc]
                .filter(Boolean)
                .join(' ')
                .trim();

              for (const row of parseTrolleyComparisonRows(pHtml, 'Offer Price')) {
                const market = matchSupermarket(row.rawStoreName);
                const storeSlug =
                  market?.slug ||
                  row.rawStoreName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                const storeName = market?.name || row.rawStoreName;
                if (!storeName) continue;

                const rowMatchTier: 'exact' | 'equivalent' =
                  exclusiveMarket && storeSlug !== exclusiveMarket.slug
                    ? 'equivalent'
                    : 'exact';

                const effectivePrice = row.loyaltyPrice ?? row.standardPrice;
                const unit = computeUnitPrice(
                  effectivePrice,
                  pagePackSize,
                  productQuantity
                );

                addOffer({
                  storeSlug,
                  storeName,
                  matchedProductTitle: fullTitle || displayProductName,
                  packSize: pagePackSize || undefined,
                  matchTier: rowMatchTier,
                  standardPrice: row.standardPrice,
                  loyaltyPrice: row.loyaltyPrice,
                  loyaltyScheme: row.loyaltyScheme,
                  unitPriceValue: unit.unitPriceValue,
                  unitPriceLabel: unit.unitPriceLabel,
                  unitBase: unit.unitBase,
                  currency: '£',
                  inStock: true,
                  source: 'Trolley.co.uk',
                  storeUrl: row.visitUrl || productUrl,
                });
              }

              const nameTokens = tokenizeMatchWords(displayProductName);
              for (const alt of parseTrolleyAlternativeElements(pHtml, 10)) {
                const market = matchSupermarket(alt.rawStoreName);
                const storeSlug =
                  market?.slug ||
                  alt.rawStoreName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
                const storeName = market?.name || alt.rawStoreName;
                if (!storeName) continue;

                const altTitle = alt.altTitle || 'Alternative';
                if (isFoodQuery && containsForbiddenNonFoodTerm(altTitle, displayProductName)) {
                  continue;
                }

                const altTokens = tokenizeMatchWords(altTitle);
                const overlap = nameTokens.filter((nt) => altTokens.includes(nt)).length;
                if (overlap === 0) continue;

                const unit = computeUnitPrice(alt.altPrice, alt.altSize || altTitle);
                const matchTier: 'equivalent' | 'similar' =
                  overlap >= Math.max(1, Math.floor(nameTokens.length / 2))
                    ? 'equivalent'
                    : 'similar';

                addOffer({
                  storeSlug,
                  storeName,
                  matchedProductTitle: altTitle,
                  packSize: alt.altSize || undefined,
                  matchTier,
                  standardPrice: alt.altPrice,
                  loyaltyPrice: null,
                  loyaltyScheme: null,
                  unitPriceValue: unit.unitPriceValue,
                  unitPriceLabel: unit.unitPriceLabel,
                  unitBase: unit.unitBase,
                  currency: '£',
                  inStock: true,
                  source: 'Trolley.co.uk',
                  storeUrl: alt.altHref,
                });
              }
            } else if (fallbackCards.length > 0) {
              for (const card of fallbackCards.slice(0, 4)) {
                if (card.score < 16) continue;
                const cardMarket = matchSubBrandToMarket(card.brand);
                if (!cardMarket) continue;
                const altUrl = `https://www.trolley.co.uk${card.href}`;
                addOffer({
                  storeSlug: cardMarket.slug,
                  storeName: cardMarket.name,
                  matchedProductTitle: `${card.brand} ${card.desc}`.trim(),
                  packSize: card.size || undefined,
                  matchTier: card.nameCoverage >= 0.7 ? 'equivalent' : 'similar',
                  standardPrice: null,
                  loyaltyPrice: null,
                  loyaltyScheme: null,
                  unitPriceValue: null,
                  unitPriceLabel: null,
                  unitBase: null,
                  currency: '£',
                  inStock: true,
                  source: 'Trolley.co.uk',
                  storeUrl: altUrl,
                });
              }
            }
          } catch (err) {
            console.warn(
              'Trolley price lookup error:',
              err instanceof Error ? err.message : err
            );
          }
        })();

        const [openPricesRaw] = await Promise.all([
          openPricesPromise,
          trolleyPromise,
          lidlDirectPromise,
        ]);

        if (openPricesRaw && typeof openPricesRaw === 'object') {
          const items = (
            openPricesRaw as {
              items?: Array<{
                price?: number;
                currency?: string;
                date?: string;
                location?: { osm_name?: string; osm_address_country_code?: string };
              }>;
            }
          ).items;
          if (Array.isArray(items)) {
            for (const item of items) {
              if (item.currency !== 'GBP' || typeof item.price !== 'number' || item.price <= 0) {
                continue;
              }
              const storeLabel = item.location?.osm_name || '';
              const market = matchSupermarket(storeLabel);
              if (!market) continue;
              if (exclusiveMarket && market.slug !== exclusiveMarket.slug) continue;
              const existingKey = `${market.slug}:exact`;
              if (offersMap.has(existingKey)) continue;

              const unit = computeUnitPrice(item.price, productQuantity, productQuantity);
              addOffer({
                storeSlug: market.slug,
                storeName: market.name,
                matchedProductTitle: displayProductName,
                packSize: productQuantity || undefined,
                matchTier: 'exact',
                standardPrice: Number(item.price.toFixed(2)),
                loyaltyPrice: null,
                loyaltyScheme: null,
                unitPriceValue: unit.unitPriceValue,
                unitPriceLabel: unit.unitPriceLabel,
                unitBase: unit.unitBase,
                currency: '£',
                inStock: true,
                source: 'Open Prices',
                checkedDate: item.date || undefined,
                storeUrl: market.searchUrl(searchQueryLabel),
              });
            }
          }
        }

        for (const market of knownRetailerHints) {
          if (offersMap.has(`${market.slug}:exact`)) continue;
          addOffer({
            storeSlug: market.slug,
            storeName: market.name,
            matchedProductTitle: displayProductName,
            packSize: productQuantity || undefined,
            matchTier: 'exact',
            standardPrice: null,
            loyaltyPrice: null,
            loyaltyScheme: null,
            unitPriceValue: null,
            unitPriceLabel: null,
            unitBase: null,
            currency: '£',
            inStock: true,
            source: 'Open Food Facts',
            storeUrl: market.searchUrl(searchQueryLabel),
          });
        }

        const tierRank: Record<'exact' | 'equivalent' | 'similar', number> = {
          exact: 0,
          equivalent: 1,
          similar: 2,
        };

        const offers = Array.from(offersMap.values()).sort((a, b) => {
          if (tierRank[a.matchTier] !== tierRank[b.matchTier]) {
            return tierRank[a.matchTier] - tierRank[b.matchTier];
          }
          const aPriced = a.standardPrice !== null || (a.loyaltyPrice ?? null) !== null;
          const bPriced = b.standardPrice !== null || (b.loyaltyPrice ?? null) !== null;
          if (aPriced !== bPriced) return aPriced ? -1 : 1;

          const aUnit = a.unitPriceValue ?? Number.POSITIVE_INFINITY;
          const bUnit = b.unitPriceValue ?? Number.POSITIVE_INFINITY;
          if (a.unitBase && a.unitBase === b.unitBase && aUnit !== bUnit) {
            return aUnit - bUnit;
          }
          const aEff = (a.loyaltyPrice ?? a.standardPrice) ?? Number.POSITIVE_INFINITY;
          const bEff = (b.loyaltyPrice ?? b.standardPrice) ?? Number.POSITIVE_INFINITY;
          return aEff - bEff;
        });

        const payload = {
          barcode,
          productName: displayProductName,
          brand: productBrands || undefined,
          quantity: productQuantity || undefined,
          checkedAt: new Date().toISOString(),
          offers,
        };

        setBoundedCache(productPriceCache, cacheKey, {
          expiresAt: Date.now() + PRICE_CACHE_TTL_MS,
          data: payload,
        });

        return payload;
      });

      res.json(responsePayload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Price check failed';
      res.status(502).json({
        error: 'Could not fetch online supermarket prices right now.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // GEMINI: REAL INGREDIENT ALTERNATIVES & DERIVATIVES
  // ============================================================================
  app.post('/api/ingredient-aliases', async (req, res) => {
    const ingredient = String(req.body?.ingredient || '').trim();
    if (ingredient.length < 2 || ingredient.length > 80) {
      res.status(400).json({ error: 'Enter an ingredient name between 2 and 80 characters.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Alternative ingredient suggestion service is unavailable right now.',
      });
      return;
    }

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `List distinct alternative names that the food ingredient "${ingredient}" or its derivatives, botanical names, chemical names, E-numbers, spice blends, or regional/foreign label terms can appear under on supermarket packaging.
For example, for "Cinnamon" include terms like "cassia", "ceylon cinnamon", "cinnamomum verum", "cinnamaldehyde", "cinnamal", "zimt", "cannelle", "speculoos", "mixed spice".
For "Milk" include terms like "whey", "casein", "caseinate", "lactose", "buttermilk", "ghee", "lactalbumin".
STRICT RULES:
- Return ONLY lowercase strings, max 12 items.
- DO NOT return simple pluralised or singular variants of the word itself (for example, do NOT return "${ingredient.toLowerCase()}s").
- Every item must be a genuinely different name, derivative, E-number, botanical term, or compound term likely to appear on a food label.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              aliases: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['aliases'],
          },
        },
      });

      const parsed = JSON.parse(response.text || '{}') as { aliases?: unknown };
      const baseLower = ingredient.toLowerCase();
      const rawAliases = Array.isArray(parsed.aliases) ? parsed.aliases : [];

      const cleaned = Array.from(
        new Set(
          rawAliases
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim().toLowerCase())
            .filter((item) => item.length >= 2 && item.length <= 60)
            .filter((item) => !isSimplePluralOrSingular(item, baseLower))
        )
      ).slice(0, 14);

      res.json({ ingredient, aliases: cleaned });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to look up alternative names';
      res.status(502).json({
        error: 'Could not look up ingredient alternatives right now.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // GEMINI AI: ALLERGY-SAFE UK RECIPE FINDER WITH SIDE-BY-SIDE VEG/VEGAN SWAPS
  // ============================================================================
  app.post('/api/recipes/find', async (req, res) => {
    const rawDishQuery =
      typeof req.body?.dishQuery === 'string' ? req.body.dishQuery.trim().slice(0, 120) : '';
    const isNonFoodDish =
      rawDishQuery.length > 0 &&
      !/\b(coffee|espresso|nespresso|tassimo|dolce\s?gusto)\b/i.test(rawDishQuery) &&
      NON_FOOD_RECIPE_BLOCK_PATTERN.test(rawDishQuery);

    if (isNonFoodDish) {
      res.status(400).json({
        error: 'Recipes can only be generated for food and drink dishes.',
      });
      return;
    }

    const rawIngredients: unknown[] = Array.isArray(req.body?.ingredients) ? req.body.ingredients : [];
    const cleanedInputs: string[] = rawIngredients
      .filter((item: unknown): item is string => typeof item === 'string')
      .map((item: string) => item.trim())
      .filter((item: string) => item.length >= 2 && item.length <= 80)
      .slice(0, 25);

    const ingredients: string[] = cleanedInputs.filter((item) => {
      if (/\b(coffee|espresso|nespresso|tassimo|dolce\s?gusto)\b/i.test(item)) return true;
      return !NON_FOOD_RECIPE_BLOCK_PATTERN.test(item);
    });

    if (rawDishQuery.length < 2 && ingredients.length === 0) {
      res.status(400).json({
        error:
          cleanedInputs.length > 0
            ? 'Recipes can only be generated from food and drink ingredients.'
            : 'Enter what you want to cook or pick at least one ingredient.',
      });
      return;
    }

    const mealFocusRaw = String(req.body?.mealFocus || 'any').trim().toLowerCase();
    const mealFocus =
      mealFocusRaw === 'quick' || mealFocusRaw === 'one_pot' || mealFocusRaw === 'sweet'
        ? mealFocusRaw
        : 'any';

    const dietaryPreferenceRaw = String(req.body?.dietaryPreference || 'none').trim().toLowerCase();
    const dietaryPreference =
      dietaryPreferenceRaw === 'vegan' || dietaryPreferenceRaw === 'vegetarian'
        ? dietaryPreferenceRaw
        : 'none';

    const rawTriggers: unknown[] = Array.isArray(req.body?.triggers) ? req.body.triggers : [];
    type TriggerInput = { name: string; kind: 'allergy' | 'intolerance'; keywords: string[] };
    const triggers: TriggerInput[] = rawTriggers
      .filter(
        (t: unknown): t is { name?: unknown; kind?: unknown; keywords?: unknown } =>
          Boolean(t) && typeof t === 'object'
      )
      .slice(0, 20)
      .map((t): TriggerInput => ({
        name: String(t.name || '').trim().slice(0, 60),
        kind: t.kind === 'allergy' ? 'allergy' : 'intolerance',
        keywords: Array.isArray(t.keywords)
          ? t.keywords
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.trim())
              .filter(Boolean)
              .slice(0, 18)
          : [],
      }))
      .filter((t: TriggerInput) => t.name.length > 0);

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Recipe finder service is unavailable right now.',
      });
      return;
    }

    const focusInstruction =
      mealFocus === 'quick'
        ? 'Focus on quick meals ready in 25 minutes or less.'
        : mealFocus === 'one_pot'
          ? 'Focus on comforting one-pot or single-tray dishes with minimal washing up.'
          : mealFocus === 'sweet'
            ? 'Focus on sweet bakes, desserts, or breakfast treats.'
            : 'Provide a practical, varied mix of everyday UK home-cooked meals.';

    const exclusionSummary =
      triggers.length > 0
        ? triggers
            .map(
              (t: TriggerInput) =>
                `- ${t.name} (${t.kind}): strictly avoid ${t.name}${t.keywords.length > 0 ? ` and derivatives/blends such as ${t.keywords.join(', ')}` : ''}`
            )
            .join('\n')
        : '- No specific allergen triggers active.';

    const dietaryNote =
      dietaryPreference === 'vegan' || dietaryPreference === 'vegetarian'
        ? 'The user profile preference is VEGETARIAN / meat-free, so make the primary recipes completely meat-free and vegetarian.'
        : 'The user profile allows standard recipes, and MUST provide a clear Vegetarian alternative only for meat, poultry, fish, seafood, gelatine, or animal-stock ingredients.';

    const dishPromptSection = rawDishQuery
      ? `TARGET DISH REQUEST:\nThe user specifically wants to cook: "${rawDishQuery}".\nReturn 3 to 4 distinct, practical UK variations of "${rawDishQuery}" (for example: classic traditional, quick midweek/air-fryer or flavour twist) that strictly avoid all excluded allergens below.${
          ingredients.length > 0
            ? ' Incorporate the user ingredients listed below where helpful.'
            : ' Provide complete ingredient lists and clear step-by-step timings.'
        }`
      : 'Use the selected ingredients below (plus basic storecupboard staples like oil, salt, pepper, garlic, onion, water) to create 3 to 4 distinct UK recipes.';

    const ingredientsPromptSection =
      ingredients.length > 0
        ? `SELECTED INGREDIENTS / SAFE PANTRY FOODS:\n${ingredients.map((ing: string) => `- ${ing}`).join('\n')}`
        : 'SELECTED INGREDIENTS / SAFE PANTRY FOODS:\n- None specified (choose standard UK supermarket ingredients safe for the exclusions below).';

    const prompt = `You are a UK home-cooking chef creating safe, practical recipes for someone with food allergies/intolerances.

${dishPromptSection}

${ingredientsPromptSection}

STRICT ALLERGEN & INTOLERANCE EXCLUSIONS (NEVER USE THESE IN RECIPES OR IN VEGETARIAN SWAPS):
${exclusionSummary}

DIETARY CONTEXT:
${dietaryNote}

MEAL FOCUS:
${focusInstruction}

RULES:
1. Return 3 to 4 distinct UK recipes${rawDishQuery ? ` matching "${rawDishQuery}"` : ' that make strong use of the selected ingredients above (plus basic storecupboard staples)'}.
2. Use UK English and metric UK measurements (g, kg, ml, tbsp, tsp; e.g. courgette, aubergine, coriander, spring onions, plain flour, Celsius/Gas Mark oven temperatures) and include explicit cooking minutes/durations in steps so the user can start kitchen timers directly.
3. CRITICAL SAFETY RULE: NEVER include any excluded allergen/intolerance or hidden-risk spice blend/derivative anywhere in the recipe title, ingredients, steps, OR vegetarianSwap / veganSwap fields. For example, if Cinnamon is excluded, never use cinnamon, cassia, mixed spice, five spice, garam masala, or chai. If Dairy/Milk is excluded, use dairy-free alternatives everywhere (e.g. unsweetened oat/soya milk or dairy-free spread if safe). If Nuts or Soya are excluded, NEVER suggest nut milks or tofu/soy in swaps.
4. For EVERY ingredient in each recipe (refer to all meat-free options as Vegetarian):
   - Set isPlantBased = true if the original ingredient is already vegetarian or vegan (e.g. vegetables, herbs, pasta, olive oil, tinned tomatoes, chickpeas, oat milk, dairy cheese, milk, butter, eggs).
   - Set isPlantBased = false ONLY if it contains meat, poultry, fish, seafood, gelatine (including marshmallows unless explicitly vegetarian/vegan/gelatine-free), lard, suet, or animal stock/Worcestershire sauce.
   - Always fill vegetarianSwap and veganSwap concisely:
     * If isPlantBased is true (already vegan or already vegetarian — NEVER replace an ingredient that is already vegan or vegetarian!): set BOTH vegetarianSwap and veganSwap to "Already vegetarian".
     * If meat/poultry/fish/gelatine/marshmallows/animal stock (e.g. chicken breast, beef mince, bacon, marshmallows, beef stock): set BOTH vegetarianSwap and veganSwap to a specific, allergen-safe UK vegetarian alternative (e.g. "Vegetarian chicken pieces or halloumi", "Vegetarian mince", "Vegetarian marshmallows (gelatine-free)", "Vegetable stock cube", "Smoky vegetarian bacon"). Do NOT limit replacements to vegan-only products when dairy/eggs are allowed, and refer to them as vegetarian.
5. Keep ingredient amounts clear and concise so the user can add missing items straight to a supermarket shopping checklist.`;

    const recipeSchema = {
      type: Type.OBJECT,
      properties: {
        recipes: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              summary: { type: Type.STRING },
              prepTimeMinutes: { type: Type.INTEGER },
              cookTimeMinutes: { type: Type.INTEGER },
              servings: { type: Type.INTEGER },
              matchedUserIngredients: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              ingredients: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    item: { type: Type.STRING },
                    amount: { type: Type.STRING },
                    isPlantBased: { type: Type.BOOLEAN },
                    vegetarianSwap: { type: Type.STRING },
                    veganSwap: { type: Type.STRING },
                  },
                  required: ['item', 'amount', 'isPlantBased', 'vegetarianSwap', 'veganSwap'],
                },
              },
              steps: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'title',
              'summary',
              'prepTimeMinutes',
              'cookTimeMinutes',
              'servings',
              'matchedUserIngredients',
              'ingredients',
              'steps',
            ],
          },
        },
      },
      required: ['recipes'],
    };

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: recipeSchema,
        },
      });

      const parsed = JSON.parse(response.text || '{}') as { recipes?: unknown };
      const rawList = Array.isArray(parsed.recipes) ? parsed.recipes : [];

      const recipes = rawList
        .filter((r): r is Record<string, unknown> => Boolean(r) && typeof r === 'object')
        .slice(0, 4)
        .map((r, idx) => {
          const rawIngs = Array.isArray(r.ingredients) ? r.ingredients : [];
          const cleanedIngs = rawIngs
            .filter((ing): ing is Record<string, unknown> => Boolean(ing) && typeof ing === 'object')
            .slice(0, 24)
            .map((ing) => ({
              item: String(ing.item || '').trim().slice(0, 120),
              amount: String(ing.amount || '').trim().slice(0, 60),
              isPlantBased: Boolean(ing.isPlantBased),
              vegetarianSwap: String(ing.vegetarianSwap || '').trim().slice(0, 140),
              veganSwap: String(ing.veganSwap || '').trim().slice(0, 140),
            }))
            .filter((ing) => ing.item.length > 0);

          const rawSteps = Array.isArray(r.steps) ? r.steps : [];
          const cleanedSteps = rawSteps
            .filter((s): s is string => typeof s === 'string')
            .map((s) => s.trim().slice(0, 400))
            .filter((s) => s.length > 0)
            .slice(0, 15);

          const rawMatched = Array.isArray(r.matchedUserIngredients)
            ? r.matchedUserIngredients
            : [];
          const cleanedMatched = rawMatched
            .filter((m): m is string => typeof m === 'string')
            .map((m) => m.trim().slice(0, 80))
            .filter(Boolean)
            .slice(0, 20);

          const prep = Number(r.prepTimeMinutes);
          const cook = Number(r.cookTimeMinutes);
          const servings = Number(r.servings);

          return {
            id: `recipe_${Date.now()}_${idx}`,
            title: String(r.title || 'Untitled Recipe').trim().slice(0, 120),
            summary: String(r.summary || '').trim().slice(0, 220),
            prepTimeMinutes: Number.isFinite(prep) && prep >= 0 ? Math.min(240, Math.round(prep)) : 10,
            cookTimeMinutes: Number.isFinite(cook) && cook >= 0 ? Math.min(360, Math.round(cook)) : 20,
            servings: Number.isFinite(servings) && servings >= 1 ? Math.min(24, Math.round(servings)) : 2,
            matchedUserIngredients: cleanedMatched,
            ingredients: cleanedIngs,
            steps: cleanedSteps,
          };
        })
        .filter((r) => r.ingredients.length > 0 && r.steps.length > 0);

      res.json({ recipes });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to generate recipes';
      res.status(502).json({
        error: 'Could not generate allergy-safe recipes right now. Please try again.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // GEMINI AI: HOMEMADE COPYCAT RECIPE FROM SCANNED PRODUCT
  // ============================================================================
  app.post('/api/recipes/copycat', async (req, res) => {
    const rawProduct =
      req.body?.product && typeof req.body.product === 'object' ? req.body.product : {};
    const productName = String(rawProduct.name || '').trim().slice(0, 140);
    const brand = String(rawProduct.brand || '').trim().slice(0, 80);
    const quantity = String(rawProduct.quantity || '').trim().slice(0, 60);
    const categories = String(rawProduct.categories || '').trim().slice(0, 180);
    const ingredientsText = String(rawProduct.ingredientsText || '').trim().slice(0, 1200);
    const allergensText = String(rawProduct.allergensText || '').trim().slice(0, 300);
    const nutritionSummary = String(rawProduct.nutritionSummary || '').trim().slice(0, 300);

    if (productName.length < 2) {
      res.status(400).json({ error: 'Product name is required to create a copycat recipe.' });
      return;
    }

    const customTypeStr = String(rawProduct.customProductType || '').trim();
    const dbStr = String(rawProduct.openFactsDatabase || '').trim();
    const isNonFoodCopycatTarget =
      rawProduct.isNonFood === true ||
      dbStr === 'openbeautyfacts' ||
      dbStr === 'openproductsfacts' ||
      customTypeStr === 'Toiletries & Skincare' ||
      customTypeStr === 'Oral Care & Lip Balm' ||
      customTypeStr === 'Medicines & Supplements' ||
      NON_FOOD_RECIPE_BLOCK_PATTERN.test(`${productName} ${categories}`);

    if (isNonFoodCopycatTarget) {
      res.json({
        feasible: false,
        unfeasibleReason: 'Copycat recipes are only available for food and drink products.',
      });
      return;
    }

    const dietaryFlag = String(req.body?.dietaryFlag || 'none').toLowerCase();

    interface TriggerInput {
      name: string;
      kind: string;
      keywords: string[];
    }
    const rawTriggers: unknown[] = Array.isArray(req.body?.triggers) ? req.body.triggers : [];
    const triggers: TriggerInput[] = rawTriggers
      .filter((t: unknown): t is Record<string, unknown> => Boolean(t) && typeof t === 'object')
      .slice(0, 20)
      .map((t) => ({
        name: String(t.name || '').trim().slice(0, 60),
        kind: String(t.kind || 'allergen'),
        keywords: Array.isArray(t.keywords)
          ? t.keywords
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.trim())
              .filter(Boolean)
              .slice(0, 18)
          : [],
      }))
      .filter((t: TriggerInput) => t.name.length > 0);

    const forceRefresh = req.body?.forceRefresh === true;
    const triggerKey = triggers
      .map((t) => `${t.name}:${t.kind}`)
      .sort()
      .join('|');
    const cacheKey = `${productName.toLowerCase()}::${brand.toLowerCase()}::${dietaryFlag}::${triggerKey}::${ingredientsText.slice(0, 200).toLowerCase()}`;

    if (!forceRefresh) {
      const cached = copycatCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        res.json(cached.data);
        return;
      }
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Copycat recipe service is unavailable right now.',
      });
      return;
    }

    const exclusionSummary =
      triggers.length > 0
        ? triggers
            .map(
              (t: TriggerInput) =>
                `- ${t.name} (${t.kind}): NEVER include in safe swaps${t.keywords.length > 0 ? ` (${t.keywords.slice(0, 10).join(', ')})` : ''}`
            )
            .join('\n')
        : '- No specific allergen triggers active.';

    const dietaryContext =
      dietaryFlag === 'vegan'
        ? 'Vegan mode active: include clear vegan swaps separately in safeSwapsNote/veganSwap.'
        : dietaryFlag === 'vegetarian'
          ? 'Vegetarian mode active: include clear vegetarian swaps separately in safeSwapsNote/vegetarianSwap.'
          : 'Provide vegetarian swaps for any meat, fish, gelatine, or animal stock.';

    const prompt = `UK chef creating an authentic homemade copycat recipe.

PRODUCT: ${productName}${brand ? ` (${brand})` : ''}${quantity ? `, ${quantity}` : ''}
${categories ? `Categories: ${categories}` : ''}
${ingredientsText ? `Ingredients: ${ingredientsText}` : 'Ingredients: Recreate authentic supermarket version'}
${allergensText ? `Allergens: ${allergensText}` : ''}
${nutritionSummary ? `Nutrition: ${nutritionSummary}` : ''}

ALLERGY TRIGGERS (FOR SAFE SWAPS ONLY):
${exclusionSummary}
${dietaryContext}

RULES:
1. feasible=false ONLY for single raw uncookable staples (plain water, table salt, plain sugar, ice, infant formula). Set feasible=true for snacks, biscuits, cakes, sauces, meals, dips, sweets, drinks, cereals.
2. Match the shop-bought product authentically in main ingredients and flavour/texture.
3. Put allergy & dietary swaps SEPARATELY in safeSwapsNote (and vegetarianSwap/veganSwap). NEVER suggest any allergen trigger listed above inside swaps.
4. Use UK English, UK weights (g/ml/tbsp/tsp), and °C oven temps. Keep summary concise with approximate homemade yield (e.g. "Makes ~12 biscuits...").
5. isPlantBased=true if vegetarian; "Already vegetarian" in swaps when true. Keep steps concise and practical.`;

    const copycatSchema = {
      type: Type.OBJECT,
      properties: {
        feasible: { type: Type.BOOLEAN },
        unfeasibleReason: { type: Type.STRING },
        summary: { type: Type.STRING },
        prepTimeMinutes: { type: Type.INTEGER },
        cookTimeMinutes: { type: Type.INTEGER },
        servings: { type: Type.INTEGER },
        ingredients: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              item: { type: Type.STRING },
              amount: { type: Type.STRING },
              isPlantBased: { type: Type.BOOLEAN },
              vegetarianSwap: { type: Type.STRING },
              veganSwap: { type: Type.STRING },
            },
            required: ['item', 'amount', 'isPlantBased', 'vegetarianSwap', 'veganSwap'],
          },
        },
        steps: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
        },
        safeSwapsNote: { type: Type.STRING },
      },
      required: [
        'feasible',
        'unfeasibleReason',
        'summary',
        'prepTimeMinutes',
        'cookTimeMinutes',
        'servings',
        'ingredients',
        'steps',
        'safeSwapsNote',
      ],
    };

    const runCopycat = (model: string, thinkingLevel: ThinkingLevel) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: copycatSchema,
        },
      });

    const generateCopycatResult = async () => {
      let response;
      try {
        response = await runCopycat('gemini-3.1-flash-lite', ThinkingLevel.MINIMAL);
      } catch {
        response = await runCopycat('gemini-4-hydrogen', ThinkingLevel.LOW);
      }

      const parsed = JSON.parse(response.text || '{}') as Record<string, unknown>;
      const feasible = parsed.feasible !== false;
      const unfeasibleReason = String(parsed.unfeasibleReason || '').trim().slice(0, 220);

      if (!feasible) {
        const unfeasiblePayload = {
          feasible: false,
          unfeasibleReason:
            unfeasibleReason || 'This product cannot be recreated as a homemade copycat recipe.',
        };
        setBoundedCache(copycatCache, cacheKey, {
          expiresAt: Date.now() + COPYCAT_CACHE_TTL_MS,
          data: unfeasiblePayload,
        });
        return { status: 200, body: unfeasiblePayload };
      }

      const rawIngs = Array.isArray(parsed.ingredients) ? parsed.ingredients : [];
      const cleanedIngs = rawIngs
        .filter((ing): ing is Record<string, unknown> => Boolean(ing) && typeof ing === 'object')
        .slice(0, 30)
        .map((ing) => ({
          item: String(ing.item || '').trim().slice(0, 120),
          amount: String(ing.amount || '').trim().slice(0, 60),
          isPlantBased: Boolean(ing.isPlantBased),
          vegetarianSwap: String(ing.vegetarianSwap || '').trim().slice(0, 140),
          veganSwap: String(ing.veganSwap || '').trim().slice(0, 140),
        }))
        .filter((ing) => ing.item.length > 0);

      const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
      const cleanedSteps = rawSteps
        .filter((s): s is string => typeof s === 'string')
        .map((s) => s.trim().slice(0, 400))
        .filter((s) => s.length > 0)
        .slice(0, 20);

      if (cleanedIngs.length === 0 || cleanedSteps.length === 0) {
        return {
          status: 502,
          body: {
            error: 'Could not generate a complete copycat recipe for this product.',
          },
        };
      }

      const prep = Number(parsed.prepTimeMinutes);
      const cook = Number(parsed.cookTimeMinutes);
      const servings = Number(parsed.servings);
      const cleanProductName =
        productName
          .replace(
            /^(?:(?:homemade|diy)\s+)?copycat(?:\s+(?:recipe|version))?(?:\s+of|\s*[:\-–—])?\s+/i,
            ''
          )
          .replace(/\s*\((?:(?:homemade|diy)\s+)?copycat(?:\s+(?:recipe|version))?\)\s*$/i, '')
          .replace(
            /\s*(?:[-–—:]\s*)?(?:(?:homemade|diy)\s+)?copycat(?:\s+(?:recipe|version))?\s*$/i,
            ''
          )
          .trim() || productName;
      const copycatSuffix = ' (Copycat)';
      const title = `${cleanProductName.slice(0, 120 - copycatSuffix.length).trim()}${copycatSuffix}`;
      const safeSwapsNote = String(parsed.safeSwapsNote || '').trim().slice(0, 400);

      const successPayload = {
        feasible: true,
        unfeasibleReason: '',
        recipe: {
          id: `copycat_${Date.now()}`,
          title,
          summary: String(parsed.summary || '').trim().slice(0, 220),
          category: 'Copycat Recipes',
          source: 'copycat',
          prepTimeMinutes:
            Number.isFinite(prep) && prep >= 0 ? Math.min(240, Math.round(prep)) : 15,
          cookTimeMinutes:
            Number.isFinite(cook) && cook >= 0 ? Math.min(360, Math.round(cook)) : 20,
          servings:
            Number.isFinite(servings) && servings >= 1 ? Math.min(24, Math.round(servings)) : 4,
          matchedUserIngredients: [],
          ingredients: cleanedIngs,
          steps: cleanedSteps,
          notes: safeSwapsNote,
        },
      };

      setBoundedCache(copycatCache, cacheKey, {
        expiresAt: Date.now() + COPYCAT_CACHE_TTL_MS,
        data: successPayload,
      });

      return { status: 200, body: successPayload };
    };

    try {
      const outcome = forceRefresh
        ? await generateCopycatResult()
        : await withInFlightDedup(`copycat:${cacheKey}`, generateCopycatResult);
      res.status(outcome.status).json(outcome.body);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to create copycat recipe';
      res.status(502).json({
        error: 'Could not create a copycat recipe right now. Please try again.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // GEMINI AI: ON-DEMAND HIDDEN ANIMAL & BRAND-DEPENDENT DIETARY CHECK
  // ============================================================================
  function trimAtWordBoundary(raw: unknown, maxLen: number): string {
    const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length <= maxLen) return cleaned;
    const slice = cleaned.slice(0, maxLen).trimEnd();
    const lastSentenceEnd = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? ')
    );
    if (lastSentenceEnd >= Math.floor(maxLen * 0.55)) {
      return slice.slice(0, lastSentenceEnd + 1).trim();
    }
    const lastSpace = slice.lastIndexOf(' ');
    const safeCut = lastSpace >= Math.floor(maxLen * 0.5) ? slice.slice(0, lastSpace) : slice;
    return `${safeCut.replace(/[,;:\s-]+$/, '')}…`;
  }

  app.post('/api/recipes/dietary-check', async (req, res) => {
    const title = String(req.body?.title || '').trim().slice(0, 140);
    const rawIngredients: unknown[] = Array.isArray(req.body?.ingredients)
      ? req.body.ingredients
      : [];
    const ingredients: string[] = rawIngredients
      .filter((i: unknown): i is string => typeof i === 'string')
      .map((i: string) => i.trim().slice(0, 160))
      .filter((i: string) => i.length >= 2)
      .slice(0, 60);

    if (ingredients.length === 0) {
      res.status(400).json({ error: 'Please provide at least one ingredient to check.' });
      return;
    }

    const rawTriggers: unknown[] = Array.isArray(req.body?.triggers) ? req.body.triggers : [];
    const parsedTriggers = rawTriggers
      .filter(
        (t: unknown): t is { name?: unknown; kind?: unknown; keywords?: unknown } =>
          Boolean(t) && typeof t === 'object'
      )
      .slice(0, 25)
      .map((t) => {
        const name = String(t.name || '').trim().slice(0, 60);
        const kind = String(t.kind || 'allergen').trim().slice(0, 24);
        const keywords = Array.isArray(t.keywords)
          ? t.keywords
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.trim())
              .filter(Boolean)
              .slice(0, 14)
          : [];
        return { name, kind, keywords };
      })
      .filter((t) => t.name.length > 0);

    const triggerSummary = parsedTriggers
      .map(
        (t) =>
          `- ${t.name} [${t.kind}]${t.keywords.length > 0 ? ` (keywords: ${t.keywords.join(', ')})` : ''}`
      )
      .join('\n');

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'AI dietary check service is unavailable right now.' });
      return;
    }

    try {
      const prompt = `You are a UK food-labelling, allergen safety, and culinary dietary expert checking BOTH:
(A) Hidden or unstated user ALLERGENS / INTOLERANCES in compound, baked, pre-made, or spiced ingredients (critical for safety!), AND
(B) Whether the recipe/ingredient list is truly vegetarian and/or vegan, including hidden animal-derived ingredients.

RECIPE / ITEM TITLE: ${title || 'Ingredient List'}

INGREDIENTS TO CHECK:
${ingredients.map((ing) => `- ${ing}`).join('\n')}

ACTIVE USER ALLERGEN / INTOLERANCE TRIGGERS TO CHECK FOR (AND NEVER suggest inside any alternative):
${triggerSummary || '- None specified'}

RULES FOR ALLERGEN CHECK (CRITICAL — DO NOT SKIP):
1. Check EVERY ingredient AND the dish title for direct OR hidden/typical culinary sources of the user's active triggers above, even when the trigger word is NOT written explicitly:
   - Example (Cinnamon): Standard UK "hot cross buns", "spiced buns", "mince pies", "mincemeat", "gingerbread", "speculoos" / "Biscoff", "stollen", "lebkuchen", "churros", "carrot cake", "apple pie/strudel", "pumpkin pie", "chai", "mulled wine/cider", "spiced rum", "mixed spice", "Chinese five spice", "garam masala", "ras el hanout", "jerk seasoning", "baharat", "curry powder", "BBQ rub" typically or frequently contain cinnamon/cassia! Flag "hot cross buns" as "contains_trigger" or "possible_trigger" for Cinnamon.
   - Example (Gluten/Wheat): soy sauce, Worcestershire sauce, brioche, breadcrumbs, couscous, beer, malt vinegar, stock cubes, puff pastry, hot cross buns, seitan.
   - Example (Milk/Dairy): butter, cream, cheese, pesto, brioche, milk chocolate, dark chocolate, naan, ghee, whey, caramel.
   - Example (Egg): mayonnaise, brioche, fresh pasta, meringue, lemon curd, glazing on pastries/buns, hollandaise.
   - Example (Nuts/Peanuts): pesto (pine nuts/cashews), satay, marzipan, praline, amaretti, dukkah, mole, Nutella, baklava.
   - Example (Fish/Crustaceans/Molluscs): Worcestershire sauce, Caesar dressing, Thai curry paste, kimchi, oyster sauce, fish sauce, dashi/miso soup.
   - Example (Soya): tofu, miso, soy sauce, teriyaki, edamame, vegetable oil blends, chocolate lecithin.
   - Example (Sesame): tahini, hummus, za'atar, dukkah, halvah, burger buns.
   - Apply the same culinary knowledge to ANY active trigger listed by the user.
2. For each flagged allergen item, return an object in "allergenFindings":
   - "ingredient": ingredient name from the list
   - "matchedTriggers": array of exact trigger name(s) from the user's active trigger list above
   - "status": "contains_trigger" (standard recipe/product normally contains it, e.g. hot cross buns -> Cinnamon, cream -> Milk) OR "possible_trigger" (brand/spice-blend dependent or commonly contains it, e.g. curry powder, fruit teacakes)
   - "reason": clear plain-English UK explanation under 160 characters
   - "safeAlternative": practical swap or label-check advice that NEVER contains any of the user's active triggers.
3. Set "allergenStatus": "contains_trigger" if any allergenFinding is "contains_trigger", "possible_trigger" if any is "possible_trigger", or "clear" if none apply (or no triggers specified).

RULES FOR VEGETARIAN / VEGAN CHECK:
4. Evaluate culinary reality even when unstated:
   - Standard "marshmallows", "gummy sweets", "packet jelly", "panna cotta" -> pork/beef gelatine -> "not_vegetarian".
   - Standard "Worcestershire sauce", "Caesar dressing", "oyster sauce", "fish sauce", "prawn crackers", "suet", "lard" -> "not_vegetarian".
   - Brand/prep-dependent items (pesto, Thai curry paste, cheese/Parmesan, pastry, stock cubes, gravy, wine/beer/cider, kimchi, miso, refried beans, hot cross buns glazing/fats, dark chocolate, fresh pasta) -> "maybe_not_vegetarian" or "maybe_not_vegan".
   - Explicitly vegetarian dairy/eggs/honey (butter, milk, cream, eggs, honey, milk chocolate, brioche) -> "not_vegan".
   - Explicitly labelled vegan/vegetarian or naturally plant-based -> "suitable".
5. Only include non-suitable findings in "findings". Keep each reason concise and plain English (under 180 chars).
6. Keep "summary" to 2-3 complete, concise sentences (max 380 characters total) covering BOTH any hidden allergen alerts FIRST (if any!) and vegetarian/vegan suitability. Do NOT leave sentences unfinished.`;

      const schema = {
        type: Type.OBJECT,
        properties: {
          vegetarianStatus: { type: Type.STRING },
          veganStatus: { type: Type.STRING },
          allergenStatus: { type: Type.STRING },
          summary: { type: Type.STRING },
          allergenFindings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                ingredient: { type: Type.STRING },
                matchedTriggers: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                status: { type: Type.STRING },
                reason: { type: Type.STRING },
                safeAlternative: { type: Type.STRING },
              },
              required: ['ingredient', 'matchedTriggers', 'status', 'reason', 'safeAlternative'],
            },
          },
          findings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                ingredient: { type: Type.STRING },
                status: { type: Type.STRING },
                reason: { type: Type.STRING },
                vegetarianAlternative: { type: Type.STRING },
              },
              required: ['ingredient', 'status', 'reason', 'vegetarianAlternative'],
            },
          },
        },
        required: [
          'vegetarianStatus',
          'veganStatus',
          'allergenStatus',
          'summary',
          'allergenFindings',
          'findings',
        ],
      };

      const runDietaryCheck = (model: string) =>
        withTimeoutPromise(
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: schema,
            },
          }),
          24_000,
          model
        );

      let response;
      try {
        response = await runDietaryCheck('gemini-4-hydrogen');
      } catch {
        response = await runDietaryCheck('gemini-3.1-flash-lite');
      }

      const parsed = JSON.parse((response.text || '{}').trim()) as {
        vegetarianStatus?: unknown;
        veganStatus?: unknown;
        allergenStatus?: unknown;
        summary?: unknown;
        allergenFindings?: unknown[];
        findings?: unknown[];
      };

      const validStatuses = new Set([
        'not_vegetarian',
        'not_vegan',
        'maybe_not_vegetarian',
        'maybe_not_vegan',
        'suitable',
      ]);

      const rawFindings = Array.isArray(parsed.findings) ? parsed.findings : [];
      const findings = rawFindings
        .filter(
          (f): f is {
            ingredient?: unknown;
            status?: unknown;
            reason?: unknown;
            vegetarianAlternative?: unknown;
          } => Boolean(f) && typeof f === 'object'
        )
        .slice(0, 45)
        .map((f) => {
          const statusRaw = String(f.status || 'suitable').trim();
          const status = validStatuses.has(statusRaw) ? statusRaw : 'suitable';
          const alt = trimAtWordBoundary(f.vegetarianAlternative, 180);
          return {
            ingredient: trimAtWordBoundary(f.ingredient, 120),
            status,
            reason: trimAtWordBoundary(f.reason, 260),
            vegetarianAlternative:
              status === 'not_vegetarian' || status === 'maybe_not_vegetarian'
                ? alt || undefined
                : undefined,
          };
        })
        .filter((f) => f.ingredient.length > 0);

      const rawAllergenFindings = Array.isArray(parsed.allergenFindings)
        ? parsed.allergenFindings
        : [];
      const allergenFindings =
        parsedTriggers.length === 0
          ? []
          : rawAllergenFindings
              .filter(
                (f): f is {
                  ingredient?: unknown;
                  matchedTriggers?: unknown;
                  status?: unknown;
                  reason?: unknown;
                  safeAlternative?: unknown;
                } => Boolean(f) && typeof f === 'object'
              )
              .slice(0, 45)
              .map((f) => {
                const statusRaw = String(f.status || 'possible_trigger').trim();
                const status: 'contains_trigger' | 'possible_trigger' =
                  statusRaw === 'contains_trigger' ? 'contains_trigger' : 'possible_trigger';
                const matchedTriggers = Array.isArray(f.matchedTriggers)
                  ? f.matchedTriggers
                      .filter((m): m is string => typeof m === 'string')
                      .map((m) => m.trim().slice(0, 60))
                      .filter(Boolean)
                      .slice(0, 8)
                  : [];
                const safeAlt = trimAtWordBoundary(f.safeAlternative, 180);
                return {
                  ingredient: trimAtWordBoundary(f.ingredient, 120),
                  matchedTriggers,
                  status,
                  reason: trimAtWordBoundary(f.reason, 260),
                  safeAlternative: safeAlt || undefined,
                };
              })
              .filter((f) => f.ingredient.length > 0 && f.matchedTriggers.length > 0);

      let allergenStatus: 'clear' | 'possible_trigger' | 'contains_trigger' = 'clear';
      if (allergenFindings.some((f) => f.status === 'contains_trigger')) {
        allergenStatus = 'contains_trigger';
      } else if (allergenFindings.some((f) => f.status === 'possible_trigger')) {
        allergenStatus = 'possible_trigger';
      } else if (
        parsedTriggers.length > 0 &&
        (parsed.allergenStatus === 'contains_trigger' ||
          parsed.allergenStatus === 'possible_trigger')
      ) {
        allergenStatus = parsed.allergenStatus;
      }

      let vegetarianStatus =
        parsed.vegetarianStatus === 'non_vegetarian' ||
        parsed.vegetarianStatus === 'maybe_vegetarian'
          ? parsed.vegetarianStatus
          : 'vegetarian';
      if (findings.some((f) => f.status === 'not_vegetarian')) {
        vegetarianStatus = 'non_vegetarian';
      } else if (
        vegetarianStatus === 'vegetarian' &&
        findings.some((f) => f.status === 'maybe_not_vegetarian')
      ) {
        vegetarianStatus = 'maybe_vegetarian';
      }

      let veganStatus =
        parsed.veganStatus === 'non_vegan' || parsed.veganStatus === 'maybe_vegan'
          ? parsed.veganStatus
          : 'vegan';
      if (
        vegetarianStatus === 'non_vegetarian' ||
        findings.some((f) => f.status === 'not_vegan')
      ) {
        veganStatus = 'non_vegan';
      } else if (
        veganStatus === 'vegan' &&
        (vegetarianStatus === 'maybe_vegetarian' ||
          findings.some(
            (f) => f.status === 'maybe_not_vegetarian' || f.status === 'maybe_not_vegan'
          ))
      ) {
        veganStatus = 'maybe_vegan';
      }

      res.json({
        vegetarianStatus,
        veganStatus,
        allergenStatus,
        allergenFindings,
        summary: trimAtWordBoundary(parsed.summary, 520),
        findings,
        checkedAt: new Date().toISOString(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to run dietary check';
      res.status(502).json({
        error: 'Could not run the AI dietary check right now. Please try again.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // GEMINI AI (FREE TIER): PARSE WHATSAPP / TEXT MESSAGES & SCREENSHOTS TO LIST
  // ============================================================================
  const SHOP_IMPORT_ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
  const MAX_SHOP_SCREENSHOT_COUNT = 3;
  const MAX_SHOP_SCREENSHOT_BYTES = 5 * 1024 * 1024; // 5 MB decoded per image

  function sanitizeShopImportTriggers(raw: unknown): Array<{ name: string; keywords: string[] }> {
    const list: unknown[] = Array.isArray(raw) ? raw : [];
    return list
      .filter(
        (t: unknown): t is { name?: unknown; kind?: unknown; keywords?: unknown } =>
          Boolean(t) && typeof t === 'object'
      )
      .slice(0, 20)
      .map((t) => {
        const name = String(t.name || '').trim().slice(0, 60);
        const keywords = Array.isArray(t.keywords)
          ? t.keywords
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.trim().slice(0, 40))
              .filter(Boolean)
              .slice(0, 10)
          : [];
        return { name, keywords };
      })
      .filter((t) => t.name.length > 0);
  }

  const SHOP_IMPORT_RESPONSE_SCHEMA = {
    type: Type.OBJECT,
    properties: {
      items: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING },
            correctedFrom: { type: Type.STRING },
            quantityCount: { type: Type.INTEGER },
            packSize: { type: Type.STRING },
            note: { type: Type.STRING },
            matchedTriggers: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            allergenWarning: { type: Type.STRING },
          },
          required: [
            'name',
            'correctedFrom',
            'quantityCount',
            'packSize',
            'note',
            'matchedTriggers',
            'allergenWarning',
          ],
        },
      },
    },
    required: ['items'],
  };

  function buildShopImportRules(triggerSummary: string, mode: 'text' | 'screenshot'): string {
    const ignoreLine =
      mode === 'screenshot'
        ? '1. Ignore all phone and chat app interface elements: status bar clock, battery, signal, header contact/group name, message timestamps, read receipts/ticks, reply input bars, reaction emojis, wallpapers, avatars, greetings ("Hey can you grab..."), and sign-offs ("thanks x"). Also skip items that are clearly crossed out (strikethrough) or already ticked off (e.g. checked boxes / green ticks meaning already bought).'
        : '1. Ignore chat timestamps (e.g. "[12:40] Sam:", "04/12, 12:40 - Alex:"), greetings ("Hey can you grab..."), emojis, sign-offs ("thanks x"), and unrelated chatter. Skip items clearly crossed out (~milk~) or marked already bought (✓ / [x]).';

    return `ACTIVE USER ALLERGEN / INTOLERANCE TRIGGERS TO CHECK AGAINST:
${triggerSummary || '- None specified'}

RULES:
${ignoreLine}
2. Fix everyday spelling mistakes, typos, phonetic misspellings, and common UK text shorthand (e.g. "oat mlk" -> "Oat milk", "pasat" -> "Pasta", "bannas" -> "Bananas", "chiken brest" -> "Chicken breast", "tomatos" -> "Tomatoes", "hot cros buns" -> "Hot cross buns", "loo rol" -> "Toilet roll", "semiskim" -> "Semi-skimmed milk", "spag" -> "Spaghetti", "brocoli" -> "Broccoli", "yoghut" -> "Yoghurt"). NEVER alter intentional real brand names (e.g. Biscoff, Lurpak, Weetabix, Marmite, Hovis, Quorn, Oatly, Alpro) or deliberate product varieties/cultural foods.
3. For each distinct shopping item:
   - "name": clean, properly spelled UK supermarket item name (e.g. "Oat milk", "Hot cross buns", "Coriander", "Toilet roll"). Capitalise the first letter.
   - "correctedFrom": if you fixed a genuine typo or expanded shorthand in the item name, put the original short misspelled fragment here (e.g. "bannas" or "oat mlk", max 60 chars). If only capitalisation, punctuation, or quantity/pack-size removal changed, return "".
   - "quantityCount": integer count to buy (default 1, e.g. "2 oat milks" -> 2, "x3" -> 3, max 99). Put weight/volume in "packSize" instead (e.g. "500g pasta" -> quantityCount: 1, packSize: "500g").
   - "packSize": weight, volume, or pack size if mentioned (e.g. "1L", "500g", "6 pack", "4 pints"), else "".
   - "note": any shopper note from the message (e.g. "unsweetened", "if on offer", "organic", "brand X"), else "".
   - "matchedTriggers": array of user trigger names from the active trigger list if this item directly OR commonly/typically contains that trigger in standard UK recipes/products (e.g. "hot cross buns" normally contain cinnamon/mixed spice -> ["Cinnamon"] if Cinnamon is active; "gingerbread"/"Biscoff"/"mince pies"/"chai"/"garam masala" -> ["Cinnamon"]; "pesto" -> Dairy/Nuts; "soy sauce" -> Soya/Gluten). Empty [] if safe.
   - "allergenWarning": short plain-English warning under 110 chars explaining why it may contain the trigger (e.g. "Normally contains cinnamon / mixed spice — check label."), else "".
4. Merge exact duplicates (same item & packSize) by summing quantityCount (max 99). Return at most 50 items.`;
  }

  function normalizeParsedShopItems(
    rawItems: unknown[],
    parsedTriggers: Array<{ name: string; keywords: string[] }>
  ) {
    const allowedTriggerMap = new Map<string, string>();
    for (const t of parsedTriggers) {
      allowedTriggerMap.set(t.name.toLowerCase(), t.name);
    }

    return rawItems
      .filter(
        (item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object'
      )
      .slice(0, 50)
      .map((item) => {
        const name = trimAtWordBoundary(item.name, 140);
        const rawCorrected = trimAtWordBoundary(item.correctedFrom, 60);
        const correctedFrom =
          rawCorrected &&
          rawCorrected.toLowerCase().replace(/\s+/g, ' ') !==
            name.toLowerCase().replace(/\s+/g, ' ')
            ? rawCorrected
            : '';
        const qtyRaw = Number(item.quantityCount);
        const quantityCount = Number.isFinite(qtyRaw)
          ? Math.min(99, Math.max(1, Math.round(qtyRaw)))
          : 1;
        const matchedTriggers =
          parsedTriggers.length === 0 || !Array.isArray(item.matchedTriggers)
            ? []
            : [
                ...new Set(
                  item.matchedTriggers
                    .filter((m): m is string => typeof m === 'string')
                    .map((m) => {
                      const clean = m.trim().slice(0, 60);
                      return allowedTriggerMap.get(clean.toLowerCase()) || clean;
                    })
                    .filter(Boolean)
                ),
              ].slice(0, 6);
        return {
          name,
          correctedFrom,
          quantityCount,
          packSize: trimAtWordBoundary(item.packSize, 50),
          note: trimAtWordBoundary(item.note, 160),
          matchedTriggers,
          allergenWarning:
            matchedTriggers.length > 0
              ? trimAtWordBoundary(item.allergenWarning, 140)
              : '',
        };
      })
      .filter((item) => item.name.length > 0);
  }

  function parseValidatedShopImage(
    entry: unknown
  ): { mimeType: string; data: string } | { error: string; status: number } {
    if (!entry || typeof entry !== 'object') {
      return { error: 'Each screenshot must be a valid image object.', status: 400 };
    }
    const rawInput = (entry as { imageBase64?: unknown }).imageBase64;
    const rawMime = (entry as { mimeType?: unknown }).mimeType;
    if (typeof rawInput !== 'string' || !rawInput.trim()) {
      return { error: 'Screenshot data is missing or empty.', status: 400 };
    }

    const trimmed = rawInput.trim();
    let detectedMime = typeof rawMime === 'string' ? rawMime.trim().toLowerCase() : '';
    let base64Body = trimmed;

    if (trimmed.startsWith('data:')) {
      const dataUrlMatch = trimmed.match(/^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,([\s\S]+)$/i);
      if (!dataUrlMatch) {
        return { error: 'Unsupported screenshot format. Please use JPEG, PNG, or WebP.', status: 400 };
      }
      detectedMime = dataUrlMatch[1].toLowerCase();
      base64Body = dataUrlMatch[2];
    }

    if (detectedMime === 'image/jpg') {
      detectedMime = 'image/jpeg';
    }
    if (!SHOP_IMPORT_ALLOWED_IMAGE_MIMES.has(detectedMime)) {
      return {
        error: 'Unsupported image type. Please upload JPEG, PNG, or WebP screenshots.',
        status: 400,
      };
    }

    const compactBase64 = base64Body.replace(/\s+/g, '');
    if (compactBase64.length < 32 || !/^[A-Za-z0-9+/]+={0,2}$/.test(compactBase64)) {
      return { error: 'One of the selected screenshots could not be read.', status: 400 };
    }

    const approxDecodedBytes = Math.floor((compactBase64.length * 3) / 4);
    if (approxDecodedBytes > MAX_SHOP_SCREENSHOT_BYTES) {
      return {
        error: 'One screenshot is too large (max 5 MB per image). Try cropping or picking a smaller photo.',
        status: 413,
      };
    }

    return { mimeType: detectedMime, data: compactBase64 };
  }

  app.post('/api/shop/parse-message', async (req, res) => {
    const rawText = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (rawText.length < 2) {
      res.status(400).json({ error: 'Please enter or paste a message containing shopping items.' });
      return;
    }
    const text = rawText.slice(0, 4000);

    const parsedTriggers = sanitizeShopImportTriggers(req.body?.triggers);
    const triggerSummary = parsedTriggers
      .map((t) => `- ${t.name}${t.keywords.length > 0 ? ` (${t.keywords.join(', ')})` : ''}`)
      .join('\n');

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'AI message parser is unavailable right now.' });
      return;
    }

    try {
      const prompt = `You are a helpful UK supermarket shopping assistant. Extract every distinct shopping item from the message or quick list below (such as WhatsApp, SMS, Notes, or rapidly typed text with typos).

MESSAGE:
"""
${text}
"""

${buildShopImportRules(triggerSummary, 'text')}`;

      const response = await withTimeoutPromise(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: SHOP_IMPORT_RESPONSE_SCHEMA,
          },
        }),
        22_000,
        'gemini-4-hydrogen (shop-parse-message)'
      );

      const parsed = JSON.parse((response.text || '{}').trim()) as { items?: unknown[] };
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const items = normalizeParsedShopItems(rawItems, parsedTriggers);

      res.json({ items });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Failed to parse shopping message';
      res.status(502).json({
        error: 'Could not parse that message with AI right now. Try Quick Split instead.',
        detail,
      });
    }
  });

  app.post('/api/shop/parse-screenshot', async (req, res) => {
    const rawImages: unknown = req.body?.images;
    if (!Array.isArray(rawImages) || rawImages.length === 0) {
      res.status(400).json({ error: 'Please select at least 1 screenshot or photo of a list.' });
      return;
    }
    if (rawImages.length > MAX_SHOP_SCREENSHOT_COUNT) {
      res.status(400).json({
        error: `Please upload up to ${MAX_SHOP_SCREENSHOT_COUNT} screenshots at a time.`,
      });
      return;
    }

    const validatedImages: Array<{ mimeType: string; data: string }> = [];
    for (const entry of rawImages) {
      const checked = parseValidatedShopImage(entry);
      if ('error' in checked) {
        res.status(checked.status).json({ error: checked.error });
        return;
      }
      validatedImages.push(checked);
    }

    const parsedTriggers = sanitizeShopImportTriggers(req.body?.triggers);
    const triggerSummary = parsedTriggers
      .map((t) => `- ${t.name}${t.keywords.length > 0 ? ` (${t.keywords.join(', ')})` : ''}`)
      .join('\n');

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'AI screenshot reader is unavailable right now.' });
      return;
    }

    try {
      const prompt = `You are a helpful UK supermarket shopping assistant. Read the attached ${
        validatedImages.length === 1 ? 'image' : `${validatedImages.length} images`
      } (which may be WhatsApp/SMS chat screenshots, notes app lists, scrolling screenshots, or handwritten paper shopping lists) and extract every distinct shopping item across all images.

${buildShopImportRules(triggerSummary, 'screenshot')}`;

      const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [
        ...validatedImages.map((img) => ({
          inlineData: {
            mimeType: img.mimeType,
            data: img.data,
          },
        })),
        { text: prompt },
      ];

      const response = await withTimeoutPromise(
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: { parts },
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: SHOP_IMPORT_RESPONSE_SCHEMA,
          },
        }),
        28_000,
        'gemini-4-hydrogen (shop-parse-screenshot)'
      );

      const parsed = JSON.parse((response.text || '{}').trim()) as { items?: unknown[] };
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const items = normalizeParsedShopItems(rawItems, parsedTriggers);

      res.json({ items });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Failed to read shopping screenshot';
      res.status(502).json({
        error: 'Could not read that screenshot right now. Please try a clearer image or paste the text.',
        detail,
      });
    }
  });

  // ============================================================================
  // UPGRADED RECIPE DISH PHOTO SEARCH (Google Search Grounding + Open Fallback)
  // ============================================================================
  type WebPhotoSourceKind = 'saved_page' | 'recipe_site' | 'open_photo' | 'pasted_url';

  interface StoredWebPhotoCandidate {
    token: string;
    imageUrl: string;
    pageUrl?: string;
    refererUrl?: string;
    title: string;
    sourceDomain: string;
    sourceKind: WebPhotoSourceKind;
    expiresAt: number;
  }

  interface PublicWebPhotoCandidate {
    token: string;
    previewUrl: string;
    title: string;
    sourceDomain: string;
    sourceKind: WebPhotoSourceKind;
    pageUrl?: string;
  }

  const WEB_PHOTO_CACHE_TTL_MS = 20 * 60 * 1000; // 20 minutes
  const MAX_WEB_PHOTO_TOKENS = 600;
  const MAX_WEB_PHOTO_BYTES = 4_000_000; // 4 MB
  const webPhotoCandidateCache = new Map<string, StoredWebPhotoCandidate>();
  const webPhotoUrlToToken = new Map<string, string>();
  const publicDnsCache = new Map<string, { ok: boolean; expiresAt: number }>();

  const NON_LINKABLE_SOURCE_HOSTS = new Set([
    'commons.wikimedia.org',
    'upload.wikimedia.org',
    'en.wikipedia.org',
    'www.wikipedia.org',
    'www.themealdb.com',
    'themealdb.com',
    'vertexaisearch.cloud.google.com',
    'www.google.com',
    'google.com',
    'www.google.co.uk',
    'google.co.uk',
    'www.pinterest.com',
    'www.pinterest.co.uk',
    'pinterest.com',
    'pin.it',
    'www.facebook.com',
    'facebook.com',
    'm.facebook.com',
    'www.instagram.com',
    'instagram.com',
    'www.tiktok.com',
    'tiktok.com',
    'www.youtube.com',
    'youtube.com',
    'youtu.be',
  ]);

  const SKIP_SEARCH_DOMAINS = [
    'reddit.com',
    'quora.com',
    'twitter.com',
    'x.com',
    'tiktok.com',
    'facebook.com',
    'instagram.com',
    'amazon.co.uk',
    'amazon.com',
    'ebay.co.uk',
    'ebay.com',
    'youtube.com',
    'youtu.be',
  ];

  const JUNK_IMAGE_URL_PATTERN =
    /(?:^|[\/_.\-?])(logo|icon|favicon|sprite|avatar|author|headshot|profile|placeholder|default[-_]?image|blank|spacer|pixel|tracking|beacon|badge|rating|star|pinterest|pinit|facebook|twitter|instagram|share[-_]?btn|ad[-_]?banner|advert|subscribe|newsletter|print[-_]?icon|loading|spinner)(?:[\/_.\-?=&]|$)|\.(?:svg|ico|cur)(?:[?#]|$)/i;

  const BROWSER_HTML_HEADERS: Record<string, string> = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9',
  };

  function isPrivateOrReservedIpv4(ip: string): boolean {
    const parts = ip.split('.').map((p) => Number(p));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // Private RFC1918
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 168) return true; // Private RFC1918
    if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  function isPrivateOrReservedIp(ip: string): boolean {
    const trimmed = ip.trim().toLowerCase();
    const version = net.isIP(trimmed);
    if (version === 4) return isPrivateOrReservedIpv4(trimmed);
    if (version === 6) {
      if (trimmed === '::' || trimmed === '::1') return true;
      if (trimmed.startsWith('::ffff:')) {
        const mapped = trimmed.slice('::ffff:'.length);
        if (net.isIP(mapped) === 4) return isPrivateOrReservedIpv4(mapped);
        return true;
      }
      const firstHextet = parseInt(trimmed.split(':')[0] || '0', 16);
      if (Number.isNaN(firstHextet)) return true;
      if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
      if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
      if ((firstHextet & 0xffc0) === 0xfec0) return true; // fec0::/10 site-local
      if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8 multicast
      if (firstHextet === 0) return true;
      return false;
    }
    return true;
  }

  async function isHostnamePublicRoutable(hostname: string): Promise<boolean> {
    const key = hostname.toLowerCase();
    const now = Date.now();
    const cached = publicDnsCache.get(key);
    if (cached && cached.expiresAt > now) return cached.ok;

    if (publicDnsCache.size > 400) {
      for (const [k, v] of publicDnsCache) {
        if (v.expiresAt <= now) publicDnsCache.delete(k);
      }
      if (publicDnsCache.size > 400) publicDnsCache.clear();
    }

    try {
      const records = await withTimeoutPromise(
        dns.lookup(key, { all: true, verbatim: true }),
        2_500,
        'dns.lookup'
      );
      const ok =
        Array.isArray(records) &&
        records.length > 0 &&
        records.every((rec) => !isPrivateOrReservedIp(rec.address));
      publicDnsCache.set(key, { ok, expiresAt: now + 5 * 60 * 1000 });
      return ok;
    } catch {
      publicDnsCache.set(key, { ok: false, expiresAt: now + 30 * 1000 });
      return false;
    }
  }

  async function validatePublicWebUrl(rawUrl: string, requireHttps = false): Promise<URL | null> {
    const parsed = isSafePublicRecipeUrl(rawUrl);
    if (!parsed) return null;
    if (requireHttps && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443' && !(parsed.port === '80' && !requireHttps)) {
      return null;
    }
    const routable = await isHostnamePublicRoutable(parsed.hostname);
    return routable ? parsed : null;
  }

  async function safeFetchPublic(
    rawUrl: string,
    opts: {
      timeoutMs: number;
      headers?: Record<string, string>;
      requireHttps?: boolean;
      maxRedirects?: number;
      method?: 'GET' | 'HEAD';
    }
  ): Promise<{ response: globalThis.Response; finalUrl: URL } | null> {
    const maxRedirects = opts.maxRedirects ?? 5;
    let current = await validatePublicWebUrl(rawUrl, Boolean(opts.requireHttps));
    if (!current) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
    try {
      for (let hop = 0; hop <= maxRedirects; hop++) {
        const resp = await fetch(current.toString(), {
          method: opts.method || 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: opts.headers,
        });

        if (resp.status >= 300 && resp.status < 400) {
          const location = resp.headers.get('location');
          try {
            await resp.body?.cancel();
          } catch {
            // ignore cancellation errors
          }
          if (!location || hop === maxRedirects) return null;
          let nextRaw: string;
          try {
            nextRaw = new URL(location, current.toString()).toString();
          } catch {
            return null;
          }
          const nextSafe = await validatePublicWebUrl(nextRaw, Boolean(opts.requireHttps));
          if (!nextSafe) return null;
          current = nextSafe;
          continue;
        }

        return { response: resp, finalUrl: current };
      }
      return null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function readResponseBufferCapped(
    resp: globalThis.Response,
    maxBytes: number
  ): Promise<Buffer | null> {
    const declaredLen = Number(resp.headers.get('content-length') || '0');
    if (Number.isFinite(declaredLen) && declaredLen > maxBytes) {
      try {
        await resp.body?.cancel();
      } catch {
        // ignore
      }
      return null;
    }
    if (!resp.body) {
      const ab = await resp.arrayBuffer();
      if (ab.byteLength === 0 || ab.byteLength > maxBytes) return null;
      return Buffer.from(ab);
    }
    const reader = resp.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          return null;
        }
        chunks.push(Buffer.from(value));
      }
    } catch {
      return null;
    }
    if (total === 0) return null;
    return Buffer.concat(chunks, total);
  }

  async function readResponseHtmlPrefix(
    resp: globalThis.Response,
    maxBytes: number
  ): Promise<string> {
    if (!resp.body) {
      const txt = await resp.text().catch(() => '');
      return txt.slice(0, maxBytes);
    }
    const reader = resp.body.getReader();
    const chunks: Buffer[] = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value || value.byteLength === 0) continue;
        const remaining = maxBytes - total;
        if (value.byteLength >= remaining) {
          chunks.push(Buffer.from(value.subarray(0, remaining)));
          total = maxBytes;
          try {
            await reader.cancel();
          } catch {
            // ignore
          }
          break;
        }
        chunks.push(Buffer.from(value));
        total += value.byteLength;
      }
    } catch {
      // Return whatever prefix we successfully decoded
    }
    return total > 0 ? Buffer.concat(chunks, total).toString('utf8') : '';
  }

  function detectBitmapMime(buf: Buffer): string | null {
    if (buf.length < 12) return null;
    // JPEG: FF D8 FF
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a
    ) {
      return 'image/png';
    }
    // WebP: RIFF....WEBP
    if (
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x45 &&
      buf[10] === 0x42 &&
      buf[11] === 0x50
    ) {
      return 'image/webp';
    }
    // GIF: GIF87a or GIF89a
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) {
      return 'image/gif';
    }
    return null;
  }

  function cleanDisplayDomain(rawUrl: string): string {
    try {
      return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      return 'web';
    }
  }

  function sanitizeCanonicalSourceUrl(rawUrl: string | undefined): string | undefined {
    if (!rawUrl) return undefined;
    const parsed = isSafePublicRecipeUrl(rawUrl);
    if (!parsed) return undefined;
    const host = parsed.hostname.toLowerCase();
    if (NON_LINKABLE_SOURCE_HOSTS.has(host)) return undefined;
    if (host.endsWith('.googleusercontent.com') || host.endsWith('.gstatic.com')) return undefined;
    parsed.protocol = 'https:';
    parsed.hash = '';
    const stripParams = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'fbclid',
      'gclid',
      'mc_cid',
      'mc_eid',
      'ref',
      'srsltid',
    ];
    for (const p of stripParams) parsed.searchParams.delete(p);
    const cleaned = parsed.toString();
    return cleaned.length <= 500 ? cleaned : undefined;
  }

  function normalizeImageDedupeKey(rawUrl: string): string {
    try {
      const u = new URL(rawUrl);
      return `${u.hostname.toLowerCase()}${u.pathname}`.replace(/\/preview$/i, '');
    } catch {
      return rawUrl.trim().toLowerCase();
    }
  }

  function isLikelyDishImageUrl(url: string): boolean {
    if (!url || url.length > 600) return false;
    if (JUNK_IMAGE_URL_PATTERN.test(url)) return false;
    // Skip obviously tiny resize parameters like ?w=80 or /50x50/
    const tinyPath = url.match(/\/(\d{1,3})x(\d{1,3})\//);
    if (tinyPath && (Number(tinyPath[1]) < 180 || Number(tinyPath[2]) < 180)) return false;
    return true;
  }

  function resolveCandidateImageUrl(raw: unknown, baseUrl?: string): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const cleaned = decodeHtmlEntities(raw).trim();
    if (!cleaned || cleaned.startsWith('data:') || cleaned.startsWith('blob:')) return undefined;
    try {
      const candidate = cleaned.startsWith('//')
        ? `https:${cleaned}`
        : baseUrl
          ? new URL(cleaned, baseUrl).toString()
          : cleaned;
      const safe = isSafePublicRecipeUrl(candidate);
      if (!safe) return undefined;
      if (safe.protocol === 'http:') safe.protocol = 'https:';
      if (safe.protocol !== 'https:') return undefined;
      const finalStr = safe.toString();
      if (finalStr.length > 600 || !isLikelyDishImageUrl(finalStr)) return undefined;
      return finalStr;
    } catch {
      return undefined;
    }
  }

  function extractAllSchemaNodeImages(node: Record<string, unknown>, baseUrl?: string): string[] {
    const scored: Array<{ url: string; score: number }> = [];
    const seen = new Set<string>();

    const pushUrl = (raw: unknown, widthHint?: number, heightHint?: number) => {
      const resolved = resolveCandidateImageUrl(raw, baseUrl);
      if (!resolved) return;
      const key = normalizeImageDedupeKey(resolved);
      if (seen.has(key)) return;
      seen.add(key);
      let score = 0;
      if (widthHint && widthHint >= 400) score += Math.min(widthHint, 1600);
      if (widthHint && heightHint && widthHint > 0 && heightHint > 0) {
        const ratio = widthHint / heightHint;
        // Prefer 4:3 / 16:9 / 1:1 hero shots over ultra-tall or skinny strips
        if (ratio >= 0.85 && ratio <= 1.85) score += 600;
      }
      scored.push({ url: resolved, score });
    };

    const walk = (val: unknown) => {
      if (!val) return;
      if (typeof val === 'string') {
        pushUrl(val);
        return;
      }
      if (Array.isArray(val)) {
        for (const item of val) walk(item);
        return;
      }
      if (typeof val === 'object') {
        const obj = val as Record<string, unknown>;
        const w = typeof obj.width === 'number' ? obj.width : Number(obj.width) || undefined;
        const h = typeof obj.height === 'number' ? obj.height : Number(obj.height) || undefined;
        const rawUrl = obj.url || obj.contentUrl || obj['@id'];
        if (typeof rawUrl === 'string') {
          pushUrl(rawUrl, w, h);
        } else {
          walk(rawUrl);
        }
      }
    };

    walk(node.image);
    walk(node.thumbnailUrl);
    scored.sort((a, b) => b.score - a.score);
    return scored.map((s) => s.url);
  }

  function extractDishImagesFromHtml(
    html: string,
    pageUrl: string,
    opts?: { includeBodyImgs?: boolean; maxImages?: number; fallbackTitle?: string }
  ): {
    canonicalUrl: string;
    title: string;
    hasRecipeSchema: boolean;
    images: string[];
  } {
    const maxImages = opts?.maxImages ?? 2;
    const includeBodyImgs = Boolean(opts?.includeBodyImgs);

    // Canonical URL
    let canonicalUrl = pageUrl;
    const canonicalMatch = html.match(
      /<link\s+[^>]*rel\s*=\s*["']canonical["'][^>]*href\s*=\s*["']([^"']+)["'][^>]*>/i
    ) || html.match(
      /<link\s+[^>]*href\s*=\s*["']([^"']+)["'][^>]*rel\s*=\s*["']canonical["'][^>]*>/i
    );
    if (canonicalMatch?.[1]) {
      try {
        const resolvedCanon = new URL(decodeHtmlEntities(canonicalMatch[1].trim()), pageUrl);
        const origHost = new URL(pageUrl).hostname.toLowerCase().replace(/^www\./, '');
        const canonHost = resolvedCanon.hostname.toLowerCase().replace(/^www\./, '');
        if (
          isSafePublicRecipeUrl(resolvedCanon.toString()) &&
          (canonHost === origHost || canonHost.endsWith(`.${origHost}`) || origHost.endsWith(`.${canonHost}`))
        ) {
          canonicalUrl = resolvedCanon.toString();
        }
      } catch {
        // keep pageUrl
      }
    }

    const schemaNodes = extractSchemaOrgRecipeNodes(html);
    const hasRecipeSchema = schemaNodes.length > 0;

    // Title priority: Schema Recipe.name -> og:title -> <title> -> fallback
    let title = '';
    for (const node of schemaNodes) {
      if (typeof node.name === 'string' && node.name.trim().length >= 2) {
        title = decodeHtmlEntities(node.name).trim();
        break;
      }
    }
    if (!title) {
      const ogTitle =
        html.match(/<meta\s+[^>]*property\s*=\s*["']og:title["'][^>]*content\s*=\s*["']([^"']+)["'][^>]*>/i) ||
        html.match(/<meta\s+[^>]*content\s*=\s*["']([^"']+)["'][^>]*property\s*=\s*["']og:title["'][^>]*>/i);
      if (ogTitle?.[1]) title = decodeHtmlEntities(ogTitle[1]).trim();
    }
    if (!title) {
      const titleTag = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      if (titleTag?.[1]) title = decodeHtmlEntities(titleTag[1].replace(/\s+/g, ' ')).trim();
    }
    if (!title && opts?.fallbackTitle) {
      title = opts.fallbackTitle.trim();
    }
    // Trim common site-name suffixes ("Lemon Drizzle Cake | BBC Good Food")
    title = title
      .replace(/\s+(?:\||—|–|-)\s+[^|—–-]{2,45}$/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 95);

    const images: string[] = [];
    const seen = new Set<string>();
    const addImg = (raw: string | undefined) => {
      if (!raw || images.length >= maxImages) return;
      const key = normalizeImageDedupeKey(raw);
      if (seen.has(key)) return;
      seen.add(key);
      images.push(raw);
    };

    for (const node of schemaNodes) {
      for (const img of extractAllSchemaNodeImages(node, canonicalUrl)) {
        addImg(img);
        if (images.length >= maxImages) break;
      }
    }

    // OpenGraph / Twitter meta images
    const metaTags = html.match(/<meta\s+[^>]*>/gi) || [];
    const metaByKey = new Map<string, string[]>();
    const preferredMeta = ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'];
    for (const tag of metaTags) {
      const keyMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
      const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
      if (!keyMatch || !contentMatch) continue;
      const key = keyMatch[1].trim().toLowerCase();
      if (!preferredMeta.includes(key)) continue;
      const resolved = resolveCandidateImageUrl(contentMatch[1], canonicalUrl);
      if (!resolved) continue;
      const list = metaByKey.get(key) || [];
      list.push(resolved);
      metaByKey.set(key, list);
    }
    for (const key of preferredMeta) {
      for (const img of metaByKey.get(key) || []) {
        addImg(img);
      }
    }

    // For explicit pasted URLs, also collect large <img> tags from page content
    if (includeBodyImgs && images.length < maxImages) {
      const bodyOnly = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<(?:header|nav|footer)[\s\S]*?<\/(?:header|nav|footer)>/gi, ' ');
      const imgTags = bodyOnly.match(/<img\s+[^>]*>/gi) || [];
      for (const tag of imgTags.slice(0, 120)) {
        if (images.length >= maxImages) break;
        const widthAttr = tag.match(/\bwidth\s*=\s*["']?(\d{1,4})/i);
        const heightAttr = tag.match(/\bheight\s*=\s*["']?(\d{1,4})/i);
        const w = widthAttr ? Number(widthAttr[1]) : 0;
        const h = heightAttr ? Number(heightAttr[1]) : 0;
        if ((w > 0 && w < 220) || (h > 0 && h < 160)) continue;

        let chosenSrc: string | undefined;
        const srcsetMatch = tag.match(/\b(?:data-srcset|srcset)\s*=\s*["']([^"']+)["']/i);
        if (srcsetMatch?.[1]) {
          // Pick largest width candidate up to ~1200w
          const entries = srcsetMatch[1]
            .split(',')
            .map((part) => part.trim().split(/\s+/))
            .filter((p) => p[0])
            .map((p) => ({
              url: p[0],
              width: p[1] && p[1].endsWith('w') ? parseInt(p[1], 10) || 0 : 0,
            }))
            .sort((a, b) => b.width - a.width);
          const ideal = entries.find((e) => e.width >= 400 && e.width <= 1400) || entries[0];
          if (ideal) chosenSrc = ideal.url;
        }
        if (!chosenSrc) {
          const srcMatch =
            tag.match(/\b(?:data-lazy-src|data-src|data-original|src)\s*=\s*["']([^"']+)["']/i);
          if (srcMatch?.[1]) chosenSrc = srcMatch[1];
        }
        const resolved = resolveCandidateImageUrl(chosenSrc, canonicalUrl);
        if (resolved) addImg(resolved);
      }
    }

    return {
      canonicalUrl,
      title: title || cleanDisplayDomain(canonicalUrl),
      hasRecipeSchema,
      images,
    };
  }

  function registerWebPhotoCandidate(entry: {
    imageUrl: string;
    pageUrl?: string;
    refererUrl?: string;
    title: string;
    sourceDomain: string;
    sourceKind: WebPhotoSourceKind;
  }): PublicWebPhotoCandidate {
    const now = Date.now();
    // Prune expired / oldest entries when hitting cap
    if (webPhotoCandidateCache.size >= MAX_WEB_PHOTO_TOKENS) {
      for (const [tok, val] of webPhotoCandidateCache) {
        if (val.expiresAt <= now) {
          webPhotoCandidateCache.delete(tok);
          webPhotoUrlToToken.delete(`${val.imageUrl}|${val.pageUrl || ''}`);
        }
      }
      while (webPhotoCandidateCache.size >= MAX_WEB_PHOTO_TOKENS) {
        const oldestKey = webPhotoCandidateCache.keys().next().value;
        if (!oldestKey) break;
        const oldVal = webPhotoCandidateCache.get(oldestKey);
        webPhotoCandidateCache.delete(oldestKey);
        if (oldVal) webPhotoUrlToToken.delete(`${oldVal.imageUrl}|${oldVal.pageUrl || ''}`);
      }
    }

    const dedupeKey = `${entry.imageUrl}|${entry.pageUrl || ''}`;
    const existingTok = webPhotoUrlToToken.get(dedupeKey);
    if (existingTok) {
      const existing = webPhotoCandidateCache.get(existingTok);
      if (existing && existing.expiresAt > now) {
        existing.expiresAt = now + WEB_PHOTO_CACHE_TTL_MS;
        return {
          token: existing.token,
          previewUrl: `/api/recipes/photo-preview?token=${encodeURIComponent(existing.token)}`,
          title: entry.title || existing.title,
          sourceDomain: entry.sourceDomain || existing.sourceDomain,
          sourceKind: existing.sourceKind,
          ...(existing.pageUrl ? { pageUrl: existing.pageUrl } : {}),
        };
      }
    }

    const token = crypto.randomBytes(12).toString('base64url');
    const cleanPageUrl =
      entry.sourceKind === 'recipe_site' || entry.sourceKind === 'saved_page'
        ? sanitizeCanonicalSourceUrl(entry.pageUrl)
        : undefined;

    const stored: StoredWebPhotoCandidate = {
      token,
      imageUrl: entry.imageUrl,
      pageUrl: cleanPageUrl,
      refererUrl: entry.refererUrl || cleanPageUrl,
      title: entry.title.slice(0, 95),
      sourceDomain: entry.sourceDomain.slice(0, 70),
      sourceKind: entry.sourceKind,
      expiresAt: now + WEB_PHOTO_CACHE_TTL_MS,
    };
    webPhotoCandidateCache.set(token, stored);
    webPhotoUrlToToken.set(dedupeKey, token);

    return {
      token,
      previewUrl: `/api/recipes/photo-preview?token=${encodeURIComponent(token)}`,
      title: stored.title,
      sourceDomain: stored.sourceDomain,
      sourceKind: stored.sourceKind,
      ...(stored.pageUrl ? { pageUrl: stored.pageUrl } : {}),
    };
  }

  async function downloadVerifiedBitmap(
    imageUrl: string,
    refererUrl?: string,
    timeoutMs = 7_500
  ): Promise<{ buffer: Buffer; mimeType: string } | null> {
    const attempt = async (sendReferer: boolean) => {
      const headers: Record<string, string> = {
        'User-Agent': BROWSER_HTML_HEADERS['User-Agent'],
        Accept: 'image/jpeg,image/png,image/webp;q=0.9,*/*;q=0.1',
        'Accept-Language': 'en-GB,en;q=0.9',
      };
      if (sendReferer && refererUrl) {
        try {
          headers.Referer = `${new URL(refererUrl).origin}/`;
        } catch {
          // skip invalid referer
        }
      }
      const fetched = await safeFetchPublic(imageUrl, {
        timeoutMs,
        headers,
        requireHttps: true,
        maxRedirects: 5,
      });
      if (!fetched) return null;
      if (!fetched.response.ok) {
        try {
          await fetched.response.body?.cancel();
        } catch {
          // ignore
        }
        return { status: fetched.response.status, buffer: null, mimeType: null };
      }
      const rawCt = String(fetched.response.headers.get('content-type') || '')
        .toLowerCase()
        .split(';')[0]
        .trim();
      if (rawCt && (!rawCt.startsWith('image/') || rawCt.includes('svg'))) {
        try {
          await fetched.response.body?.cancel();
        } catch {
          // ignore
        }
        return null;
      }
      const buf = await readResponseBufferCapped(fetched.response, MAX_WEB_PHOTO_BYTES);
      if (!buf) return null;
      const magicMime = detectBitmapMime(buf);
      if (!magicMime) return null;
      return { status: fetched.response.status, buffer: buf, mimeType: magicMime };
    };

    const first = await attempt(Boolean(refererUrl));
    if (first?.buffer && first.mimeType) {
      return { buffer: first.buffer, mimeType: first.mimeType };
    }
    // Retry once with toggled Referer when a CDN responds 403/401
    if (refererUrl && first && (first.status === 403 || first.status === 401)) {
      const retry = await attempt(false);
      if (retry?.buffer && retry.mimeType) {
        return { buffer: retry.buffer, mimeType: retry.mimeType };
      }
    }
    return null;
  }

  function buildSuggestedBroadQuery(raw: string): string | undefined {
    const cleaned = raw
      .replace(/\b(bbc\s+good\s+food|good\s+food|pinch\s+of\s+nom|bored\s+of\s+lunch|recipetin\s+eats|allrecipes|sally'?s\s+baking|jamie\s+oliver|mary\s+berry|nigella|gordon\s+ramsay|delia|tesco|sainsbury'?s|waitrose|asda|morrisons|m&s|aldi|lidl|mob\s+kitchen)\b/gi, ' ')
      .replace(/\(([^)]{1,30})\)/g, ' ')
      .replace(/\b(recipe|recipes|uk|copycat|cinnamon[- ]?free|gluten[- ]?free|dairy[- ]?free|air\s+fryer|slow\s+cooker|instant\s+pot|best\s+ever|ultimate|homemade|mam'?s|mum'?s|nan'?s)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length >= 3 && cleaned.toLowerCase() !== raw.trim().toLowerCase()) {
      return cleaned.slice(0, 70);
    }
    const words = raw.trim().split(/\s+/).filter(Boolean);
    if (words.length >= 4) {
      return words.slice(-3).join(' ').slice(0, 70);
    }
    return undefined;
  }

  app.get('/api/recipes/web-photos', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const rawQuery = typeof req.query.q === 'string' ? req.query.q : '';
    const exactQuery = rawQuery.replace(/\s+/g, ' ').trim().slice(0, 140);
    if (exactQuery.length < 2) {
      res.status(400).json({ error: 'Please enter a dish name to search photos.' });
      return;
    }

    const rawIngredients =
      typeof req.query.ingredients === 'string' ? req.query.ingredients : '';
    const ingredientHints = rawIngredients
      .split(',')
      .map((s) => s.replace(/\s+/g, ' ').trim())
      .filter((s) => s.length >= 2 && s.length <= 40)
      .slice(0, 4);

    const rawSourceUrl =
      typeof req.query.sourceUrl === 'string' ? req.query.sourceUrl.trim().slice(0, 500) : '';

    const fetchPageCandidates = async (
      targetUrl: string,
      sourceKind: 'saved_page' | 'recipe_site',
      fallbackTitle?: string,
      maxImages = 1
    ): Promise<Array<{
      imageUrl: string;
      pageUrl?: string;
      refererUrl: string;
      title: string;
      sourceDomain: string;
      sourceKind: WebPhotoSourceKind;
      hasRecipeSchema: boolean;
    }>> => {
      const fetched = await safeFetchPublic(targetUrl, {
        timeoutMs: 4_800,
        headers: BROWSER_HTML_HEADERS,
        requireHttps: false,
        maxRedirects: 5,
      });
      if (!fetched || !fetched.response.ok) {
        try {
          await fetched?.response.body?.cancel();
        } catch {
          // ignore
        }
        return [];
      }
      const ct = String(fetched.response.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('text/html') && !ct.includes('application/xhtml')) {
        try {
          await fetched.response.body?.cancel();
        } catch {
          // ignore
        }
        return [];
      }
      const finalStr = fetched.finalUrl.toString();
      const finalHost = fetched.finalUrl.hostname.toLowerCase();
      if (
        sourceKind === 'recipe_site' &&
        SKIP_SEARCH_DOMAINS.some((d) => finalHost === d || finalHost.endsWith(`.${d}`))
      ) {
        try {
          await fetched.response.body?.cancel();
        } catch {
          // ignore
        }
        return [];
      }

      const html = await readResponseHtmlPrefix(fetched.response, 550_000);
      if (html.length < 200) return [];

      const extracted = extractDishImagesFromHtml(html, finalStr, {
        includeBodyImgs: false,
        maxImages,
        fallbackTitle,
      });
      if (extracted.images.length === 0) return [];

      const canonHost = cleanDisplayDomain(extracted.canonicalUrl);
      const isWikiOrOpen =
        canonHost.endsWith('wikipedia.org') || canonHost.endsWith('wikimedia.org');
      const effectiveKind: WebPhotoSourceKind =
        sourceKind === 'saved_page'
          ? 'saved_page'
          : isWikiOrOpen
            ? 'open_photo'
            : 'recipe_site';

      return extracted.images.map((imageUrl) => ({
        imageUrl,
        pageUrl: effectiveKind === 'open_photo' ? undefined : extracted.canonicalUrl,
        refererUrl: extracted.canonicalUrl,
        title: extracted.title || fallbackTitle || exactQuery,
        sourceDomain: isWikiOrOpen ? 'Wikipedia' : canonHost,
        sourceKind: effectiveKind,
        hasRecipeSchema: extracted.hasRecipeSchema,
      }));
    };

    const discoverViaGoogleSearch = async (): Promise<Array<{ uri: string; title: string }>> => {
      const ai = getGeminiClient();
      if (!ai) return [];

      const searchLine =
        ingredientHints.length > 0
          ? `${exactQuery} (key ingredients: ${ingredientHints.join(', ')})`
          : exactQuery;

      const prompt = `Find 8 to 10 distinct public recipe webpages on Google Search that closely match this exact dish: "${searchLine}".
Prioritise exact title, chef, brand, or website matches (including UK recipe sites if relevant, such as BBC Good Food, Pinch of Nom, Bored of Lunch, RecipeTin Eats, Delicious, Olive, supermarket recipe pages, or the exact author mentioned).
List the matching recipe titles briefly in plain text.`;

      const runGrounded = async (model: string, useLowThinking: boolean, timeoutMs: number) =>
        withTimeoutPromise(
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              tools: [{ googleSearch: {} }],
              ...(useLowThinking
                ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                : {}),
            },
          }),
          timeoutMs,
          `web-photos:${model}`
        );

      let response;
      try {
        response = await runGrounded('gemini-4-hydrogen', true, 7_500);
      } catch {
        try {
          response = await runGrounded('gemini-3.1-flash-lite', false, 7_500);
        } catch {
          return [];
        }
      }

      const chunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks;
      if (!Array.isArray(chunks)) return [];

      const seenUris = new Set<string>();
      const hits: Array<{ uri: string; title: string }> = [];
      for (const chunk of chunks) {
        const web = (chunk as { web?: { uri?: string; title?: string } })?.web;
        const uri = typeof web?.uri === 'string' ? web.uri.trim() : '';
        if (!uri || seenUris.has(uri)) continue;
        const parsed = isSafePublicRecipeUrl(uri);
        if (!parsed) continue;
        const host = parsed.hostname.toLowerCase();
        if (SKIP_SEARCH_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) continue;
        seenUris.add(uri);
        hits.push({
          uri: parsed.toString(),
          title: typeof web?.title === 'string' ? web.title.trim().slice(0, 95) : exactQuery,
        });
        if (hits.length >= 10) break;
      }
      return hits;
    };

    const searchMealDbExact = async (term: string) => {
      const fetched = await safeFetchPublic(
        `https://www.themealdb.com/api/json/v1/1/search.php?s=${encodeURIComponent(term)}`,
        {
          timeoutMs: 4_500,
          headers: { 'User-Agent': 'aistudio-build', Accept: 'application/json' },
          requireHttps: true,
        }
      );
      if (!fetched || !fetched.response.ok) return [];
      const json = (await fetched.response.json().catch(() => null)) as {
        meals?: Array<{ strMeal?: string; strMealThumb?: string }> | null;
      } | null;
      const meals = Array.isArray(json?.meals) ? json.meals : [];
      const out: Array<{
        imageUrl: string;
        title: string;
        sourceDomain: string;
        sourceKind: WebPhotoSourceKind;
      }> = [];
      for (const m of meals.slice(0, 4)) {
        const rawUrl = String(m.strMealThumb || '').trim();
        const safe = isSafePublicRecipeUrl(rawUrl);
        if (!safe || safe.protocol !== 'https:') continue;
        out.push({
          imageUrl: safe.toString(),
          title: String(m.strMeal || term).trim().slice(0, 90),
          sourceDomain: 'TheMealDB',
          sourceKind: 'open_photo',
        });
      }
      return out;
    };

    const searchWikimediaExact = async (term: string) => {
      const apiUrl = new URL('https://commons.wikimedia.org/w/api.php');
      apiUrl.searchParams.set('action', 'query');
      apiUrl.searchParams.set('generator', 'search');
      apiUrl.searchParams.set('gsrnamespace', '6');
      apiUrl.searchParams.set('gsrlimit', '12');
      apiUrl.searchParams.set('gsrsearch', `${term} filetype:bitmap`);
      apiUrl.searchParams.set('prop', 'imageinfo');
      apiUrl.searchParams.set('iiprop', 'url|mime|size');
      apiUrl.searchParams.set('iiurlwidth', '640');
      apiUrl.searchParams.set('format', 'json');

      const fetched = await safeFetchPublic(apiUrl.toString(), {
        timeoutMs: 5_000,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        requireHttps: true,
      });
      if (!fetched || !fetched.response.ok) return [];
      const json = (await fetched.response.json().catch(() => null)) as {
        query?: {
          pages?: Record<
            string,
            {
              title?: string;
              imageinfo?: Array<{
                url?: string;
                thumburl?: string;
                mime?: string;
                width?: number;
                height?: number;
              }>;
            }
          >;
        };
      } | null;
      const pages = json?.query?.pages ? Object.values(json.query.pages) : [];
      const queryTokens = term
        .toLowerCase()
        .split(/\s+/)
        .map((w) => w.replace(/[^a-z0-9]/g, ''))
        .filter((w) => w.length >= 3);

      const scored: Array<{
        imageUrl: string;
        title: string;
        score: number;
      }> = [];

      for (const page of pages) {
        const info = page.imageinfo?.[0];
        if (!info) continue;
        const mime = String(info.mime || '').toLowerCase();
        if (mime !== 'image/jpeg' && mime !== 'image/png' && mime !== 'image/webp') continue;
        const rawThumb = String(info.thumburl || info.url || '').trim();
        const safe = isSafePublicRecipeUrl(rawThumb);
        if (!safe || safe.hostname.toLowerCase() !== 'upload.wikimedia.org') continue;
        const titleClean = String(page.title || term)
          .replace(/^File:/i, '')
          .replace(/\.(jpe?g|png|webp)$/i, '')
          .replace(/[_]+/g, ' ')
          .trim();
        if (
          /\b(logo|icon|map|flag|diagram|nutrition|barcode|screenshot|poster|advert|menu|sign|coat of arms|portrait|building|statue|stamp|book cover)\b/i.test(
            titleClean
          )
        ) {
          continue;
        }
        const lower = titleClean.toLowerCase();
        let score = 0;
        for (const tok of queryTokens) {
          if (lower.includes(tok)) score += 2;
        }
        if (queryTokens.length >= 2 && score === 0) continue;
        scored.push({
          imageUrl: safe.toString(),
          title: titleClean.slice(0, 90) || term,
          score,
        });
      }

      scored.sort((a, b) => b.score - a.score);
      return scored.slice(0, 6).map((item) => ({
        imageUrl: item.imageUrl,
        title: item.title,
        sourceDomain: 'Wikimedia Commons',
        sourceKind: 'open_photo' as WebPhotoSourceKind,
      }));
    };

    const searchOpenverse = async (term: string) => {
      const apiUrl = new URL('https://api.openverse.org/v1/images/');
      apiUrl.searchParams.set('q', term);
      apiUrl.searchParams.set('page_size', '8');
      apiUrl.searchParams.set('mature', 'false');
      apiUrl.searchParams.set('extension', 'jpg,png,webp');

      const fetched = await safeFetchPublic(apiUrl.toString(), {
        timeoutMs: 4_800,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        requireHttps: true,
      });
      if (!fetched || !fetched.response.ok) return [];
      const json = (await fetched.response.json().catch(() => null)) as {
        results?: Array<{
          title?: string;
          url?: string;
          thumbnail?: string;
          source?: string;
          width?: number;
          height?: number;
        }>;
      } | null;
      const rows = Array.isArray(json?.results) ? json.results : [];
      const out: Array<{
        imageUrl: string;
        title: string;
        sourceDomain: string;
        sourceKind: WebPhotoSourceKind;
      }> = [];
      for (const row of rows) {
        if ((row.width && row.width < 260) || (row.height && row.height < 180)) continue;
        const candidateUrl = resolveCandidateImageUrl(row.url || row.thumbnail);
        if (!candidateUrl) continue;
        const titleClean = String(row.title || term).replace(/\s+/g, ' ').trim();
        if (
          /\b(logo|icon|map|flag|diagram|nutrition|barcode|screenshot|poster|advert|menu|sign|book cover|portrait)\b/i.test(
            titleClean
          )
        ) {
          continue;
        }
        const sourceName =
          row.source === 'flickr'
            ? 'Openverse · Flickr'
            : row.source === 'wikimedia'
              ? 'Wikimedia Commons'
              : 'Openverse';
        out.push({
          imageUrl: candidateUrl,
          title: titleClean.slice(0, 90) || term,
          sourceDomain: sourceName,
          sourceKind: 'open_photo',
        });
        if (out.length >= 6) break;
      }
      return out;
    };

    // Fast parallel discovery across popular UK & home-cooking recipe websites
    // Honors explicit site mentions (e.g. "BBC Good Food", "Pinch of Nom", "Bored of Lunch", "RecipeTin Eats")
    // and keeps real recipe photos & canonical links fast even if Google grounding hits temporary high demand.
    const searchDirectRecipeSites = async (
      query: string,
      maxPerSite = 2
    ): Promise<Array<{ uri: string; title: string; priority: number }>> => {
      const lower = query.toLowerCase();
      const siteDefs: Array<{
        id: string;
        mentionPattern: RegExp;
        buildSearchUrl: (q: string) => string;
        extractUrls: (html: string) => string[];
      }> = [
        {
          id: 'bbcgoodfood',
          mentionPattern: /\b(bbc\s+good\s+food|bbcgoodfood|good\s+food)\b/gi,
          buildSearchUrl: (q) =>
            `https://www.bbcgoodfood.com/search?q=${encodeURIComponent(q)}`,
          extractUrls: (html) => {
            const fullMatches =
              html.match(/https:\/\/www\.bbcgoodfood\.com\/recipes\/[a-z0-9][a-z0-9-]+/gi) || [];
            const body = html.replace(
              /<(?:header|nav|footer)[\s\S]*?<\/(?:header|nav|footer)>/gi,
              ' '
            );
            const relMatches = (
              body.match(/href=["'](\/recipes\/[a-z0-9][a-z0-9-]+)["']/gi) || []
            ).map((m) => `https://www.bbcgoodfood.com${m.replace(/^href=["']|["']$/gi, '')}`);
            return [...fullMatches, ...relMatches].filter(
              (u) => !/\/recipes\/(category|collection|occasion|cuisine|amp)\b/i.test(u)
            );
          },
        },
        {
          id: 'bbcfood',
          mentionPattern: /\b(bbc\s+food|bbc\.co\.uk\/food)\b/gi,
          buildSearchUrl: (q) =>
            `https://www.bbc.co.uk/food/search?q=${encodeURIComponent(q)}`,
          extractUrls: (html) => {
            const body = html
              .replace(/<(?:header|nav|footer)[\s\S]*?<\/(?:header|nav|footer)>/gi, ' ');
            const matches = body.match(/href=["'](\/food\/recipes\/[a-z0-9_]+)["']/gi) || [];
            return matches
              .map((m) => m.replace(/^href=["']|["']$/gi, ''))
              .map((p) => `https://www.bbc.co.uk${p}`);
          },
        },
        {
          id: 'pinchofnom',
          mentionPattern: /\b(pinch\s+of\s+nom|pinchofnom)\b/gi,
          buildSearchUrl: (q) => `https://pinchofnom.com/?s=${encodeURIComponent(q)}`,
          extractUrls: (html) => {
            const body = html
              .replace(/<(?:header|nav|footer)[\s\S]*?<\/(?:header|nav|footer)>/gi, ' ');
            return body.match(/https:\/\/pinchofnom\.com\/recipes\/[a-z0-9-]+\//gi) || [];
          },
        },
        {
          id: 'boredoflunch',
          mentionPattern: /\b(bored\s+of\s+lunch|boredoflunch)\b/gi,
          buildSearchUrl: (q) => `https://boredoflunch.com/?s=${encodeURIComponent(q)}`,
          extractUrls: (html) => {
            const body = html
              .replace(/<(?:header|nav|footer)[\s\S]*?<\/(?:header|nav|footer)>/gi, ' ');
            return body.match(/https:\/\/boredoflunch\.com\/recipes\/[a-z0-9-]+\//gi) || [];
          },
        },
        {
          id: 'recipetineats',
          mentionPattern: /\b(recipetin\s*eats|recipe\s+tin\s+eats|nagi)\b/gi,
          buildSearchUrl: (q) =>
            `https://www.recipetineats.com/?s=${encodeURIComponent(q)}`,
          extractUrls: (html) => {
            const found: string[] = [];
            const rx =
              /<h2[^>]*class=["'][^"']*entry-title[^"']*["'][^>]*>\s*<a[^>]*href=["'](https:\/\/www\.recipetineats\.com\/[a-z0-9-]+\/)["']/gi;
            let m: RegExpExecArray | null;
            while ((m = rx.exec(html)) !== null) {
              if (m[1]) found.push(m[1]);
            }
            return found;
          },
        },
      ];

      const explicitIds = new Set<string>();
      for (const s of siteDefs) {
        s.mentionPattern.lastIndex = 0;
        if (s.mentionPattern.test(lower)) explicitIds.add(s.id);
      }

      const activeSites =
        explicitIds.size > 0
          ? siteDefs.filter((s) => explicitIds.has(s.id))
          : siteDefs.slice(0, 4); // BBC Good Food, BBC Food, Pinch of Nom, Bored of Lunch + RecipeTin below

      const targetSites = explicitIds.size > 0 ? activeSites : siteDefs;

      const results = await Promise.all(
        targetSites.map(async (site) => {
          const isExplicit = explicitIds.has(site.id);
          const siteQuery = isExplicit
            ? query.replace(site.mentionPattern, ' ').replace(/\s+/g, ' ').trim() || query
            : query;
          const queryWords = siteQuery
            .toLowerCase()
            .split(/\s+/)
            .map((w) => w.replace(/[^a-z0-9]/g, ''))
            .filter((w) => w.length >= 3 && w !== 'recipe' && w !== 'recipes' && w !== 'with');

          const fetched = await safeFetchPublic(site.buildSearchUrl(siteQuery), {
            timeoutMs: 4_200,
            headers: BROWSER_HTML_HEADERS,
            requireHttps: true,
            maxRedirects: 3,
          });
          if (!fetched || !fetched.response.ok) {
            try {
              await fetched?.response.body?.cancel();
            } catch {
              // ignore
            }
            return [];
          }
          const html = await readResponseHtmlPrefix(fetched.response, 420_000);
          const rawUrls = [...new Set(site.extractUrls(html))];
          const limit = isExplicit ? Math.max(maxPerSite, 4) : maxPerSite;

          const ranked = rawUrls
            .map((uri) => {
              const slug = uri.toLowerCase();
              let score = 0;
              for (const w of queryWords) {
                if (slug.includes(w)) score += 2;
              }
              return { uri, score };
            })
            .filter((item) => queryWords.length === 0 || item.score > 0 || isExplicit)
            .sort((a, b) => b.score - a.score)
            .slice(0, limit);

          return ranked.map((item) => ({
            uri: item.uri,
            title: siteQuery,
            priority: (isExplicit ? 20 : 0) + item.score,
          }));
        })
      );

      return results.flat().sort((a, b) => b.priority - a.priority);
    };

    try {
      const savedPageTask = rawSourceUrl
        ? fetchPageCandidates(rawSourceUrl, 'saved_page', exactQuery, 2)
        : Promise.resolve([]);

      const directSitesQuery =
        ingredientHints.length > 0
          ? `${exactQuery} ${ingredientHints.slice(0, 2).join(' ')}`.slice(0, 140)
          : exactQuery;

      const [savedPageHits, groundingHits, directSiteHits] = await Promise.all([
        savedPageTask,
        discoverViaGoogleSearch(),
        searchDirectRecipeSites(directSitesQuery, 2),
      ]);

      // Combine Google Search grounding hits + direct recipe site hits (deduped by URL)
      const seenPageUris = new Set<string>();
      const pagesToInspect: Array<{ uri: string; title: string; priority: number }> = [];
      for (const hit of groundingHits) {
        const key = hit.uri.toLowerCase();
        if (seenPageUris.has(key)) continue;
        seenPageUris.add(key);
        pagesToInspect.push({ uri: hit.uri, title: hit.title, priority: 15 });
      }
      for (const hit of directSiteHits) {
        const key = hit.uri.toLowerCase();
        if (seenPageUris.has(key)) continue;
        seenPageUris.add(key);
        pagesToInspect.push(hit);
      }
      pagesToInspect.sort((a, b) => b.priority - a.priority);

      // Fetch discovered recipe webpages in parallel
      const pageResultsNested = await Promise.all(
        pagesToInspect.slice(0, 10).map((hit) =>
          fetchPageCandidates(hit.uri, 'recipe_site', hit.title, 1)
        )
      );

      // Rank structured Schema.org Recipe pages and query-token title matches ahead of loose hits
      const queryTokensForRank = exactQuery
        .toLowerCase()
        .split(/\s+/)
        .map((w) => w.replace(/[^a-z0-9]/g, ''))
        .filter((w) => w.length >= 3 && w !== 'recipe' && w !== 'recipes');

      const scoreSiteHit = (h: { title: string; sourceDomain: string; hasRecipeSchema: boolean }) => {
        const hay = `${h.title} ${h.sourceDomain}`.toLowerCase();
        let s = h.hasRecipeSchema ? 5 : 0;
        for (const tok of queryTokensForRank) {
          if (hay.includes(tok)) s += 3;
        }
        return s;
      };

      const flatSiteHits = pageResultsNested
        .flat()
        .sort((a, b) => scoreSiteHit(b) - scoreSiteHit(a));

      const seenImg = new Set<string>();
      const domainCounts = new Map<string, number>();
      const recipeSitePhotos: PublicWebPhotoCandidate[] = [];
      const openPhotos: PublicWebPhotoCandidate[] = [];

      // Allow up to 4 per domain if user explicitly named that site, otherwise diversify (up to 2)
      const explicitDomainMatch =
        /\b(bbc\s+good\s+food|bbc\s+food|pinch\s+of\s+nom|bored\s+of\s+lunch|recipetin|recipe\s+tin)\b/i.test(
          exactQuery
        );

      for (const hit of [...savedPageHits, ...flatSiteHits]) {
        const imgKey = normalizeImageDedupeKey(hit.imageUrl);
        if (seenImg.has(imgKey)) continue;
        const count = domainCounts.get(hit.sourceDomain) || 0;
        const maxPerDomain =
          hit.sourceKind === 'saved_page' ? 2 : explicitDomainMatch ? 4 : 2;
        if (count >= maxPerDomain) continue;

        seenImg.add(imgKey);
        domainCounts.set(hit.sourceDomain, count + 1);
        const registered = registerWebPhotoCandidate({
          imageUrl: hit.imageUrl,
          pageUrl: hit.pageUrl,
          refererUrl: hit.refererUrl,
          title: hit.title,
          sourceDomain: hit.sourceDomain,
          sourceKind: hit.sourceKind,
        });
        if (hit.sourceKind === 'open_photo') {
          openPhotos.push(registered);
        } else {
          recipeSitePhotos.push(registered);
        }
        if (recipeSitePhotos.length >= 10) break;
      }

      // Open-photo fallback ONLY when recipe website matches yield fewer than 6 photos
      // Uses exact query (zero silent word-stripping or last-2-words fallback)
      if (recipeSitePhotos.length < 6) {
        const [openverseHits, mealExact, wikiExact] = await Promise.all([
          searchOpenverse(exactQuery),
          searchMealDbExact(exactQuery),
          searchWikimediaExact(exactQuery),
        ]);
        for (const item of [...openverseHits, ...mealExact, ...wikiExact]) {
          if (recipeSitePhotos.length + openPhotos.length >= 12) break;
          const imgKey = normalizeImageDedupeKey(item.imageUrl);
          if (seenImg.has(imgKey)) continue;
          seenImg.add(imgKey);
          openPhotos.push(
            registerWebPhotoCandidate({
              imageUrl: item.imageUrl,
              title: item.title,
              sourceDomain: item.sourceDomain,
              sourceKind: 'open_photo',
            })
          );
        }
      }

      const combined = [...recipeSitePhotos, ...openPhotos].slice(0, 12);
      const suggestedBroadQuery =
        combined.length < 3 ? buildSuggestedBroadQuery(exactQuery) : undefined;

      res.json({
        query: exactQuery,
        googleMatchedCount: recipeSitePhotos.length,
        fallbackCount: openPhotos.length,
        usedGoogleSearch: Boolean(getGeminiClient()),
        ...(suggestedBroadQuery ? { suggestedBroadQuery } : {}),
        photos: combined,
      });
    } catch {
      res.status(502).json({ error: 'Could not search web recipe photos right now.' });
    }
  });

  // Safe token-backed thumbnail preview proxy (prevents hotlink breakage without open-proxy abuse)
  app.get('/api/recipes/photo-preview', async (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!token || !/^[A-Za-z0-9_-]{8,64}$/.test(token)) {
      res.status(400).end();
      return;
    }
    const stored = webPhotoCandidateCache.get(token);
    if (!stored || stored.expiresAt <= Date.now()) {
      webPhotoCandidateCache.delete(token);
      res.status(404).end();
      return;
    }

    const result = await downloadVerifiedBitmap(stored.imageUrl, stored.refererUrl, 6_500);
    if (!result) {
      res.status(502).end();
      return;
    }

    res.setHeader('Content-Type', result.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'private, max-age=900');
    res.send(result.buffer);
  });

  // Manual backup: inspect a user-pasted direct image URL OR full recipe webpage URL
  app.post('/api/recipes/inspect-photo-url', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim().slice(0, 1000) : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Paste a public image link or recipe webpage URL first.' });
      return;
    }

    const initialSafe = await validatePublicWebUrl(rawUrl, false);
    if (!initialSafe) {
      res.status(400).json({
        error: 'Please enter a valid public web address starting with https://.',
      });
      return;
    }

    const fetched = await safeFetchPublic(initialSafe.toString(), {
      timeoutMs: 8_500,
      headers: {
        'User-Agent': BROWSER_HTML_HEADERS['User-Agent'],
        Accept: 'image/jpeg,image/png,image/webp,text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'Accept-Language': 'en-GB,en;q=0.9',
      },
      requireHttps: false,
      maxRedirects: 5,
    });

    if (!fetched || !fetched.response.ok) {
      try {
        await fetched?.response.body?.cancel();
      } catch {
        // ignore
      }
      const statusNote = fetched ? ` (HTTP ${fetched.response.status})` : '';
      res.status(502).json({
        error: `That website blocked automatic loading${statusNote}. Try saving the image to your device or picking another link.`,
      });
      return;
    }

    const finalStr = fetched.finalUrl.toString();
    const domain = cleanDisplayDomain(finalStr);
    const ct = String(fetched.response.headers.get('content-type') || '')
      .toLowerCase()
      .split(';')[0]
      .trim();

    if (ct.startsWith('image/')) {
      if (ct.includes('svg')) {
        try {
          await fetched.response.body?.cancel();
        } catch {
          // ignore
        }
        res.status(415).json({ error: 'SVG icons cannot be used as dish photos. Please paste a JPG, PNG, or WebP photo link.' });
        return;
      }
      const buf = await readResponseBufferCapped(fetched.response, MAX_WEB_PHOTO_BYTES);
      if (!buf) {
        res.status(413).json({ error: 'That image is empty or larger than 4 MB.' });
        return;
      }
      const magicMime = detectBitmapMime(buf);
      if (!magicMime) {
        res.status(415).json({ error: 'That link did not return a valid JPG, PNG, or WebP photo.' });
        return;
      }
      const httpsImgUrl = finalStr.replace(/^http:\/\//i, 'https://');
      const candidate = registerWebPhotoCandidate({
        imageUrl: httpsImgUrl,
        title: `Pasted photo (${domain})`,
        sourceDomain: domain,
        sourceKind: 'pasted_url',
      });
      res.json({
        kind: 'image',
        photos: [candidate],
        mimeType: magicMime,
        imageBase64: `data:${magicMime};base64,${buf.toString('base64')}`,
      });
      return;
    }

    if (ct.includes('text/html') || ct.includes('application/xhtml') || ct === '') {
      const html = await readResponseHtmlPrefix(fetched.response, 800_000);
      const extracted = extractDishImagesFromHtml(html, finalStr, {
        includeBodyImgs: true,
        maxImages: 12,
      });
      if (extracted.images.length === 0) {
        res.status(404).json({
          error: 'No dish photos were found on that webpage. Try copying the direct image address instead.',
        });
        return;
      }
      const cleanPage = sanitizeCanonicalSourceUrl(extracted.canonicalUrl);
      const photos = extracted.images.map((imageUrl, idx) =>
        registerWebPhotoCandidate({
          imageUrl,
          pageUrl: cleanPage,
          refererUrl: extracted.canonicalUrl,
          title: idx === 0 ? extracted.title : `${extracted.title} (${idx + 1})`,
          sourceDomain: cleanDisplayDomain(extracted.canonicalUrl),
          sourceKind: cleanPage ? 'recipe_site' : 'pasted_url',
        })
      );
      res.json({
        kind: 'page',
        pageTitle: extracted.title,
        ...(cleanPage ? { pageUrl: cleanPage } : {}),
        photos,
      });
      return;
    }

    try {
      await fetched.response.body?.cancel();
    } catch {
      // ignore
    }
    res.status(415).json({
      error: 'Unsupported link type. Paste a recipe webpage link or a direct JPG/PNG/WebP image URL.',
    });
  });

  app.post('/api/recipes/fetch-photo', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const rawUrl = typeof req.body?.url === 'string' ? req.body.url.trim().slice(0, 1000) : '';

    let targetImageUrl = '';
    let refererUrl: string | undefined;
    let pageUrl: string | undefined;
    let sourceDomain: string | undefined;

    if (token) {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(token)) {
        res.status(400).json({ error: 'Invalid photo selection.' });
        return;
      }
      const stored = webPhotoCandidateCache.get(token);
      if (!stored || stored.expiresAt <= Date.now()) {
        webPhotoCandidateCache.delete(token);
        res.status(410).json({ error: 'That photo search expired. Tap Search to refresh results.' });
        return;
      }
      targetImageUrl = stored.imageUrl;
      refererUrl = stored.refererUrl;
      pageUrl = stored.pageUrl;
      sourceDomain = stored.sourceDomain;
    } else if (rawUrl) {
      const safe = await validatePublicWebUrl(rawUrl, true);
      if (!safe) {
        res.status(400).json({ error: 'Please provide a valid public https:// photo link.' });
        return;
      }
      targetImageUrl = safe.toString();
      sourceDomain = cleanDisplayDomain(targetImageUrl);
    } else {
      res.status(400).json({ error: 'Missing photo selection.' });
      return;
    }

    const result = await downloadVerifiedBitmap(targetImageUrl, refererUrl, 8_500);
    if (!result) {
      res.status(502).json({
        error:
          'That website blocked automatic photo download. Try another match or save the photo from Google Images.',
      });
      return;
    }

    res.json({
      mimeType: result.mimeType,
      imageBase64: `data:${result.mimeType};base64,${result.buffer.toString('base64')}`,
      ...(pageUrl ? { pageUrl } : {}),
      ...(sourceDomain ? { sourceDomain } : {}),
    });
  });

  // ============================================================================
  // GEMINI AI: IMPORT RECIPE FROM URL OR PHOTO OCR WITH US->UK CONVERSION
  // ============================================================================
  const importedRecipeSchema = {
    type: Type.OBJECT,
    properties: {
      title: { type: Type.STRING },
      summary: { type: Type.STRING },
      prepTimeMinutes: { type: Type.INTEGER },
      cookTimeMinutes: { type: Type.INTEGER },
      servings: { type: Type.INTEGER },
      category: { type: Type.STRING },
      hasNonUkOrigin: { type: Type.BOOLEAN },
      originalTemperatureNote: { type: Type.STRING },
      ingredients: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            item: { type: Type.STRING },
            amount: { type: Type.STRING },
            section: { type: Type.STRING },
            variation: { type: Type.STRING },
            originalItem: { type: Type.STRING },
            originalAmount: { type: Type.STRING },
            ukEquivalentNote: { type: Type.STRING },
            isUkConverted: { type: Type.BOOLEAN },
            isPlantBased: { type: Type.BOOLEAN },
            vegetarianSwap: { type: Type.STRING },
            veganSwap: { type: Type.STRING },
          },
          required: [
            'item',
            'amount',
            'section',
            'variation',
            'originalItem',
            'originalAmount',
            'ukEquivalentNote',
            'isUkConverted',
            'isPlantBased',
            'vegetarianSwap',
            'veganSwap',
          ],
        },
      },
      steps: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      stepVariations: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
      originalSteps: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
      },
    },
    required: [
      'title',
      'summary',
      'prepTimeMinutes',
      'cookTimeMinutes',
      'servings',
      'category',
      'hasNonUkOrigin',
      'originalTemperatureNote',
      'ingredients',
      'steps',
      'stepVariations',
      'originalSteps',
    ],
  };

  function parseTriggerInputs(raw: unknown): Array<{ name: string; kind: string; keywords: string[] }> {
    const arr: unknown[] = Array.isArray(raw) ? raw : [];
    return arr
      .filter(
        (t: unknown): t is { name?: unknown; kind?: unknown; keywords?: unknown } =>
          Boolean(t) && typeof t === 'object'
      )
      .slice(0, 20)
      .map((t) => ({
        name: String(t.name || '').trim().slice(0, 60),
        kind: t.kind === 'allergy' ? 'allergy' : 'intolerance',
        keywords: Array.isArray(t.keywords)
          ? t.keywords
              .filter((k: unknown): k is string => typeof k === 'string')
              .map((k: string) => k.trim())
              .filter(Boolean)
              .slice(0, 18)
          : [],
      }))
      .filter((t) => t.name.length > 0);
  }

  function buildUkConversionInstruction(
    triggers: Array<{ name: string; kind: string; keywords: string[] }>
  ): string {
    const triggerText =
      triggers.length > 0
        ? triggers
            .map(
              (t) =>
                `- ${t.name} (${t.kind}): NEVER suggest ${t.name}${
                  t.keywords.length > 0 ? ` or ${t.keywords.join(', ')}` : ''
                } inside vegetarianSwap or veganSwap.`
            )
            .join('\n')
        : '- No specific allergen triggers active.';

    return `TASKS & STRICT RULES:
1. Extract the recipe cleanly (title, 1-sentence summary, prepTimeMinutes, cookTimeMinutes, servings as integer >= 1, ingredients, steps, and stepVariations).
   - Ignore mobile/website UI chrome (status bars, time/battery icons, navigation bars, "Scale & Convert", "NUTRITION", "EDIT", tab labels like "Ingredients" / "Directions").
   - PRESERVE INGREDIENT PREPARATION & CUTTING NOTES IN 'item': Always keep all preparation, cutting, peeling, slicing, or state notes attached to each ingredient inside 'item' (for example: "3 garlic cloves, thinly sliced" -> amount: "3", item: "garlic cloves, thinly sliced"; "350g Swede, cut into 2 cm cubes" -> amount: "350g", item: "swede, cut into 2 cm cubes"; "300g parsnips, cut lengthways into 4" -> amount: "300g", item: "parsnips, cut lengthways into 4"; "3tbsp fresh parsley, chopped" -> amount: "3tbsp", item: "fresh parsley, chopped"). NEVER drop preparation phrases like "thinly sliced", "cut into cubes", "cut lengthways", "halved", "cleaned", "chopped", "diced", "peeled", "crushed", or "grated".
   - If the uploaded screenshots/files show ONLY ingredients or ONLY method steps, extract everything present cleanly and leave the missing list as [] without inventing missing items or steps.
   - If the top edge of a screenshot slightly clips a few characters of the first visible sentence, reconstruct the clipped kitchen text conservatively from context without fabricating extra steps.
2. INGREDIENT SUB-SECTIONS ('section'):
   - When ingredients have sub-headings like "For the frosting:", "For the casserole:", "For the dumplings:", "For the topping:", set 'section' on every ingredient below that sub-heading to the clean heading without trailing colon (e.g. "For the casserole"). For main/unheaded ingredients, set 'section' = "".
   - If structured JSON-LD omits sub-headings that appear in the webpage visible excerpt, use the webpage excerpt to assign accurate 'section' values.
   - NEVER include a sub-heading line itself (e.g. "For the frosting:") as an ingredient item.
3. MEAT vs VEGETARIAN VARIATIONS ('variation' & 'stepVariations'):
   - Set 'variation' on each ingredient to "all", "meat", or "veg":
     * Use "all" for ingredients shared by both tracks (e.g. onion, garlic, chopped tomatoes, carrots).
     * When an ingredient specifies a Meat vs Vegetarian choice (e.g. "250g mince of choice (meat or vegetarian alternative)", "1 beef or vegetable stock cube", "2 tsp Hendersons Relish (or Worcestershire sauce if using meat mince)"), ALWAYS split it into explicit track-specific rows instead of leaving ambiguous phrasing like "mince of choice":
       - "250g beef mince" (variation: "meat", isPlantBased: false, vegetarianSwap: "vegetarian mince", veganSwap: "vegetarian mince") + "250g vegetarian mince" (variation: "veg", isPlantBased: true, vegetarianSwap: "Already vegetarian", veganSwap: "Already vegetarian").
       - "1 beef stock cube" (variation: "meat", isPlantBased: false, vegetarianSwap: "vegetable stock cube", veganSwap: "vegetable stock cube") + "1 vegetable stock cube" (variation: "veg", isPlantBased: true, vegetarianSwap: "Already vegetarian", veganSwap: "Already vegetarian").
       - "2 tsp Worcestershire sauce" (variation: "meat", isPlantBased: false, vegetarianSwap: "Henderson's Relish", veganSwap: "Henderson's Relish") + "2 tsp Henderson's Relish" (variation: "veg", isPlantBased: true, vegetarianSwap: "Already vegetarian", veganSwap: "Already vegetarian").
   - For 'steps' and 'stepVariations':
     * 'stepVariations' MUST be the exact same length as 'steps', with each entry "all", "meat", or "veg".
     * If a method step contains conditional branches like "If using Meat Mince: ..." and "If using a Vegetarian Alternative: ...", keep any shared lead-in as its own step ("all"), and emit each conditional branch as its own clean step without the opposite track's instructions (e.g. brown the beef mince -> "meat", brown the vegetarian mince -> "veg").
4. UK MEASUREMENT & INGREDIENT LOCALIZATION:
   - Convert US / non-UK measurements into standard UK kitchen metrics in 'amount' and 'steps':
     * Cups / oz / lb / fl oz / sticks of butter -> accurate UK g, kg, or ml (e.g. "1 cup all-purpose flour" -> amount: "125g", item: "plain flour"; "1 stick butter" -> amount: "115g", item: "butter"; "1 cup milk" -> amount: "240ml"; "1 lb mince" -> amount: "450g"). Keep tbsp/tsp as tbsp/tsp (1 tbsp = 15ml, 1 tsp = 5ml).
     * Fahrenheit temperatures -> Celsius & UK fan equivalent in 'steps' (e.g. "350°F" -> "180°C (160°C fan)", "400°F" -> "200°C (180°C fan)"), and summarize in 'originalTemperatureNote' if converted. Note: standard UK notations like "180C/fan160C/gas 4" can be tidied to "180°C (160°C fan / gas 4)" with isUkConverted = false.
   - Convert US/foreign ingredient names into UK supermarket equivalents in 'item' (and in 'steps'):
     * cilantro -> fresh coriander, zucchini -> courgette, eggplant -> aubergine, arugula -> rocket, scallions -> spring onions, bell pepper -> pepper, all-purpose flour -> plain flour, powdered/confectioners sugar -> icing sugar, granulated sugar -> caster sugar (for baking) or granulated sugar, heavy cream -> double cream, half-and-half -> single cream, cornstarch -> cornflour, baking soda -> bicarbonate of soda, shrimp -> prawns, ground beef -> beef mince, graham crackers -> digestive biscuits, golden raisins -> sultanas, broiler -> grill.
   - Set 'originalItem' and 'originalAmount' ONLY when the item or amount actually changed during conversion.
   - NEVER set 'isUkConverted' = true or write explanatory notes (like "UK term for cornstarch" or "British name for zucchini") when the source recipe ALREADY uses British ingredient names (e.g. cornflour, courgette, swede, plain flour, self-raising flour, caster sugar, double cream, spring onions, bicarbonate of soda) or metric amounts (g, kg, ml, l, tbsp, tsp, °C). If already standard UK, set 'isUkConverted' = false, 'ukEquivalentNote' = "", 'originalItem' = "", and 'originalAmount' = "".
   - Set 'isUkConverted' = true ONLY when a measurement or ingredient name was genuinely changed from US/non-UK to UK, and write 'ukEquivalentNote' as the source conversion (e.g. "Converted from zucchini" or "Metric for 1 cup"), never "UK term for ...".
   - Set 'hasNonUkOrigin' = true ONLY if at least one unit, temperature, or ingredient name was actually changed from US/non-UK to UK.
   - Preserve the source steps verbatim (trimmed cleanly) in 'originalSteps' ONLY when at least one step changed, otherwise return [].
5. VEGETARIAN ALTERNATIVES (keep original recipe ingredients intact so allergy checks stay truthful!):
   - Refer to everything as vegetarian (never label swaps as "vegan" or "plant-based").
   - Do NOT silently remove allergens from the imported recipe's own 'item' list — keep the real recipe ingredients so the user sees accurate allergy warnings.
   - NEVER suggest a replacement for any ingredient that is already vegan or already vegetarian (e.g. vegetables, herbs, oils, pasta, pulses, oat milk, vegetable stock, vegetarian mince, vegetarian marshmallows, cheese, butter, milk, eggs):
     * isPlantBased = true whenever the ingredient contains no meat, poultry, fish, seafood, gelatine (including standard marshmallows), or animal stock; set BOTH vegetarianSwap and veganSwap to "Already vegetarian".
     * isPlantBased = false ONLY for meat, poultry, fish, seafood, gelatine (including regular/mini marshmallows), lard, suet, or animal stock: set BOTH vegetarianSwap and veganSwap to a concise, allergen-safe UK vegetarian alternative (e.g. "Vegetarian mince", "Vegetarian chicken pieces or halloumi", "Vegetarian marshmallows (gelatine-free)", "Vegetable stock cube"). Do NOT restrict suggestions to vegan-only products if dairy/eggs are permitted.
   - STRICT SWAP EXCLUSIONS:
${triggerText}
6. RECIPE CATEGORY ('category'):
   - Set 'category' to the single best matching label from this exact list:
     "Mains & Dinners", "Pasta & Rice", "Breakfast & Brunch", "Soups & Salads", "Light Bites & Sides", "Baking & Desserts", "Drinks & Smoothies", "Sauces & Basics", "Other".`;
  }

  const VALID_RECIPE_CATEGORIES = [
    'Mains & Dinners',
    'Pasta & Rice',
    'Breakfast & Brunch',
    'Soups & Salads',
    'Light Bites & Sides',
    'Baking & Desserts',
    'Drinks & Smoothies',
    'Sauces & Basics',
    'Other',
  ] as const;

  function inferRecipeCategoryServer(
    rawCat: unknown,
    title: string,
    summary: string,
    ingredients: Array<{ item: string }>
  ): string {
    if (typeof rawCat === 'string') {
      const lower = rawCat.trim().toLowerCase();
      const matched = VALID_RECIPE_CATEGORIES.find((c) => c.toLowerCase() === lower);
      if (matched) return matched;
    }
    const hay = `${title} ${summary}`.toLowerCase();
    const ingHay = ingredients.map((i) => i.item).join(' ').toLowerCase();
    if (/\b(smoothie|milkshake|latte|chai|juice|cocktail|mocktail|lemonade|hot chocolate)\b/.test(hay)) {
      return 'Drinks & Smoothies';
    }
    if (/\b(cake|cupcake|brownie|blondie|cookie|biscuit|shortbread|tart|crumble|pudding|cheesecake|muffin|scone|flapjack|frosting|icing|dessert|pavlova|fudge|truffle|toffee|caramel|rocky road|traybake|meringue|marzipan)\b/.test(hay)) {
      return 'Baking & Desserts';
    }
    if (/\b(pancake|waffle|porridge|overnight oats|granola|omelette|frittata|breakfast|brunch|shakshuka)\b/.test(hay)) {
      return 'Breakfast & Brunch';
    }
    if (/\b(soup|broth|chowder|bisque|salad|slaw|coleslaw)\b/.test(hay)) {
      return 'Soups & Salads';
    }
    if (/\b(spaghetti|bolognese|pasta|penne|lasagne|lasagna|risotto|paella|biryani|fried rice|noodle|ramen|gnocchi|orzo)\b/.test(hay)) {
      return 'Pasta & Rice';
    }
    if (/\b(sauce|gravy|pesto|salsa|chutney|relish|marinade|dressing|hummus|dip)\b/.test(title.toLowerCase())) {
      return 'Sauces & Basics';
    }
    if (/\b(starter|side|chips|wedges|garlic bread|sandwich|wrap|panini|toastie|quesadilla|taco|tapas|snack)\b/.test(hay)) {
      return 'Light Bites & Sides';
    }
    if (/\b(curry|stew|casserole|roast|chilli|chili|burger|meatball|fajita|stir-?fry|chicken|beef|pork|lamb|salmon|tofu|lentil|chickpea|dinner|main)\b/.test(`${hay} ${ingHay}`)) {
      return 'Mains & Dinners';
    }
    return 'Mains & Dinners';
  }

  function normalizeVariationValue(raw: unknown): 'all' | 'meat' | 'veg' {
    const val = String(raw || '').trim().toLowerCase();
    if (val === 'meat') return 'meat';
    if (val === 'veg' || val === 'vegetarian') return 'veg';
    return 'all';
  }

  const SERVER_UNICODE_FRACTION_MAP: Record<string, string> = {
    '½': '1/2',
    '¼': '1/4',
    '¾': '3/4',
    '⅓': '1/3',
    '⅔': '2/3',
    '⅛': '1/8',
    '⅜': '3/8',
    '⅝': '5/8',
    '⅞': '7/8',
  };

  function normalizeServerConversionCompareText(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    let text = raw.trim().toLowerCase();
    if (!text) return '';
    text = text.replace(/[½¼¾⅓⅔⅛⅜⅝⅞]/g, (ch) => ` ${SERVER_UNICODE_FRACTION_MAP[ch] || ch} `);
    return text
      .replace(/×/g, 'x')
      .replace(/\s+/g, ' ')
      .replace(/[.,;:!?]+$/g, '')
      .trim();
  }

  function isGlossOnlyServerConversionNote(note: string): boolean {
    const cleaned = normalizeServerConversionCompareText(note);
    if (!cleaned) return false;
    return (
      /^(?:uk\s+|british\s+)?(?:term|word|name)\s+for\b/i.test(cleaned) ||
      /\bis\s+(?:the\s+)?(?:uk|british)\s+(?:term|word|name|spelling)\s+for\b/i.test(cleaned) ||
      /^(?:already\s+(?:uk|metric)|same\s+(?:as|in\s+uk))\b/i.test(cleaned)
    );
  }

  function sanitizeImportedRecipeResponse(
    raw: Record<string, unknown>,
    source: 'url' | 'ocr',
    sourceUrl?: string,
    mergeMeta?: {
      id?: string;
      bookStatus?: 'saved' | 'favourite' | 'try_later';
      rating?: number;
      savedAt?: string;
      notes?: string;
    }
  ) {
    interface RawImportedIng {
      item?: unknown;
      amount?: unknown;
      section?: unknown;
      variation?: unknown;
      originalItem?: unknown;
      originalAmount?: unknown;
      ukEquivalentNote?: unknown;
      isUkConverted?: unknown;
      isPlantBased?: unknown;
      vegetarianSwap?: unknown;
      veganSwap?: unknown;
    }

    const rawIngs = Array.isArray(raw.ingredients) ? raw.ingredients : [];
    const ingredients = rawIngs
      .filter((i: unknown): i is RawImportedIng => Boolean(i) && typeof i === 'object')
      .map((ing: RawImportedIng) => {
        const cleanItem = String(ing.item || '').trim().slice(0, 180);
        const cleanAmount = String(ing.amount || '').trim().slice(0, 60);
        const rawOrigItem = String(ing.originalItem || '').trim().slice(0, 180);
        const rawOrigAmount = String(ing.originalAmount || '').trim().slice(0, 60);
        const rawNote = String(ing.ukEquivalentNote || '').trim().slice(0, 140);

        const curItemNorm = normalizeServerConversionCompareText(cleanItem);
        const origItemNorm = normalizeServerConversionCompareText(rawOrigItem);
        const curAmountNorm = normalizeServerConversionCompareText(cleanAmount);
        const origAmountNorm = normalizeServerConversionCompareText(rawOrigAmount);

        const hasItemDiff = Boolean(origItemNorm) && origItemNorm !== curItemNorm;
        const hasAmountDiff = Boolean(origAmountNorm) && origAmountNorm !== curAmountNorm;
        const isNoOpConversion =
          (Boolean(origItemNorm || origAmountNorm) && !hasItemDiff && !hasAmountDiff) ||
          (isGlossOnlyServerConversionNote(rawNote) && !hasItemDiff && !hasAmountDiff);

        const isMeaningfulUkConverted = Boolean(ing.isUkConverted) && !isNoOpConversion;

        return {
          item: cleanItem,
          amount: cleanAmount,
          section:
            String(ing.section || '')
              .replace(/:+$/, '')
              .trim()
              .slice(0, 80) || undefined,
          variation: normalizeVariationValue(ing.variation),
          originalItem: isMeaningfulUkConverted && rawOrigItem ? rawOrigItem : undefined,
          originalAmount: isMeaningfulUkConverted && rawOrigAmount ? rawOrigAmount : undefined,
          ukEquivalentNote: isMeaningfulUkConverted && rawNote ? rawNote : undefined,
          isUkConverted: isMeaningfulUkConverted,
          isPlantBased: Boolean(ing.isPlantBased),
          vegetarianSwap: String(ing.vegetarianSwap || '').trim().slice(0, 140),
          veganSwap: String(ing.veganSwap || '').trim().slice(0, 140),
        };
      })
      .filter((ing) => {
        if (!ing.item) return false;
        // Strip stray section headers mistakenly emitted as ingredients (e.g. "For the frosting:")
        if (!ing.amount && /:\s*$/.test(ing.item)) return false;
        if (!ing.amount && /^for the\s+/i.test(ing.item) && ing.item.length < 40) return false;
        return true;
      })
      .slice(0, 35);

    const rawStepsArr = Array.isArray(raw.steps) ? raw.steps : [];
    const rawStepVarsArr = Array.isArray(raw.stepVariations) ? raw.stepVariations : [];
    const steps: string[] = [];
    const stepVariations: Array<'all' | 'meat' | 'veg'> = [];

    for (let idx = 0; idx < rawStepsArr.length && steps.length < 30; idx++) {
      const s = rawStepsArr[idx];
      if (typeof s !== 'string') continue;
      const trimmed = s.trim().slice(0, 800);
      if (!trimmed) continue;
      steps.push(trimmed);
      stepVariations.push(normalizeVariationValue(rawStepVarsArr[idx]));
    }

    const originalSteps = (Array.isArray(raw.originalSteps) ? raw.originalSteps : [])
      .filter((s: unknown): s is string => typeof s === 'string')
      .map((s: string) => s.trim().slice(0, 800))
      .filter((s: string) => s.length > 0)
      .slice(0, 30);

    const curStepsNorm = steps.map((s) => normalizeServerConversionCompareText(s));
    const origStepsNorm = originalSteps.map((s) => normalizeServerConversionCompareText(s));
    const hasRealStepDiff =
      origStepsNorm.length > 0 &&
      (origStepsNorm.length !== curStepsNorm.length ||
        origStepsNorm.some((s, idx) => s !== curStepsNorm[idx]));

    const rawTempNote = String(raw.originalTemperatureNote || '').trim().slice(0, 140) || undefined;
    const hasRealTempConv = Boolean(rawTempNote && /\b\d+\s*°?\s*F\b/i.test(rawTempNote));
    const hasMeaningfulOrigin =
      ingredients.some((i) => i.isUkConverted) || hasRealStepDiff || hasRealTempConv;

    const prep = Number(raw.prepTimeMinutes);
    const cook = Number(raw.cookTimeMinutes);
    const servings = Number(raw.servings);
    const nowIso = new Date().toISOString();

    const cleanTitle = String(raw.title || 'Imported Recipe').trim().slice(0, 120);
    const cleanSummary = String(raw.summary || '').trim().slice(0, 240);

    return {
      id: mergeMeta?.id || `book_${source}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: cleanTitle,
      summary: cleanSummary,
      prepTimeMinutes: Number.isFinite(prep) && prep >= 0 ? Math.min(360, Math.round(prep)) : 15,
      cookTimeMinutes: Number.isFinite(cook) && cook >= 0 ? Math.min(480, Math.round(cook)) : 25,
      servings: Number.isFinite(servings) && servings >= 1 ? Math.min(24, Math.round(servings)) : 4,
      category: inferRecipeCategoryServer(raw.category, cleanTitle, cleanSummary, ingredients),
      matchedUserIngredients: [],
      ingredients,
      steps,
      stepVariations:
        steps.length > 0 && stepVariations.some((v) => v !== 'all')
          ? stepVariations
          : undefined,
      originalSteps: hasRealStepDiff ? originalSteps : undefined,
      hasNonUkOrigin: hasMeaningfulOrigin,
      originalTemperatureNote: hasMeaningfulOrigin ? rawTempNote : undefined,
      source,
      sourceUrl,
      bookStatus: mergeMeta?.bookStatus || ('saved' as const),
      rating:
        typeof mergeMeta?.rating === 'number' &&
        Number.isFinite(mergeMeta.rating) &&
        Math.round(mergeMeta.rating) >= 1 &&
        Math.round(mergeMeta.rating) <= 5
          ? Math.round(mergeMeta.rating)
          : undefined,
      notes: mergeMeta?.notes,
      savedAt: mergeMeta?.savedAt || nowIso,
      updatedAt: nowIso,
    };
  }

  function parseGeminiJsonSafe(rawText: string | undefined): Record<string, unknown> {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) return {};
    try {
      const direct = JSON.parse(trimmed);
      return direct && typeof direct === 'object' && !Array.isArray(direct)
        ? (direct as Record<string, unknown>)
        : {};
    } catch {
      const unfenced = trimmed
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      try {
        const parsed = JSON.parse(unfenced);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : {};
      } catch {
        const firstBrace = unfenced.indexOf('{');
        const lastBrace = unfenced.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
          const sliced = JSON.parse(unfenced.slice(firstBrace, lastBrace + 1));
          return sliced && typeof sliced === 'object' && !Array.isArray(sliced)
            ? (sliced as Record<string, unknown>)
            : {};
        }
        throw new Error('Received incomplete structured recipe response.');
      }
    }
  }

  function isGeminiCreditsOrBillingError(err: unknown): boolean {
    const status =
      err && typeof err === 'object' && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
    if (status === 402) return true;
    const msg = err instanceof Error ? err.message : String(err || '');
    return /"code"\s*:\s*402\b|prepayment credits|credits are depleted|credit balance|aistudio\.google\.com\/billing/i.test(
      msg
    );
  }

  function classifyGeminiOcrError(
    err: unknown,
    context: 'recipe' | 'label'
  ): { status: number; error: string; detail: string } {
    const status =
      err && typeof err === 'object' && 'status' in err
        ? (err as { status?: unknown }).status
        : undefined;
    const detail = err instanceof Error ? err.message : String(err || 'OCR failed');
    const lower = detail.toLowerCase();
    if (lower.includes('timed out') || lower.includes('timeout') || lower.includes('deadline')) {
      return {
        status: 504,
        error:
          context === 'recipe'
            ? 'Scanning took longer than expected. Tap Try Again or switch on AI Deep Scan for styled recipe cards.'
            : 'Label scanning timed out. Please try again with a closer photo.',
        detail,
      };
    }
    if (isGeminiCreditsOrBillingError(err)) {
      return {
        status: 402,
        error:
          'AI scanning credits are depleted right now. Add funds or select a billing-enabled API key in Settings > Secrets, then try again.',
        detail,
      };
    }
    if (
      status === 429 ||
      /\b429\b/.test(lower) ||
      lower.includes('resource_exhausted') ||
      lower.includes('quota') ||
      lower.includes('rate limit')
    ) {
      return {
        status: 429,
        error: 'The scanner is busy right now. Wait a few seconds and tap Try Again.',
        detail,
      };
    }
    if (
      lower.includes('unsupported mime') ||
      lower.includes('invalid image') ||
      lower.includes('unable to process input image') ||
      lower.includes('corrupt')
    ) {
      return {
        status: 400,
        error: 'That image format could not be read. Try saving or taking a JPEG, PNG, WebP, or PDF.',
        detail,
      };
    }
    return {
      status: 502,
      error:
        context === 'recipe'
          ? 'Could not extract the recipe from those files right now. Tap Try Again or try AI Deep Scan.'
          : 'Could not read the packaging label from that photo. Please try a clearer close-up.',
      detail,
    };
  }

  async function withTimeoutPromise<T>(
    promise: Promise<T>,
    timeoutMs: number,
    label: string
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
            timeoutMs
          );
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function generateImportedRecipeWithFallback(
    ai: GoogleGenAI,
    contents: unknown,
    systemInstruction: string,
    options?: { primaryTimeoutMs?: number; fallbackTimeoutMs?: number }
  ) {
    const primaryTimeoutMs = options?.primaryTimeoutMs ?? 32_000;
    const fallbackTimeoutMs = options?.fallbackTimeoutMs ?? 26_000;

    const runModel = (model: string, thinkingLevel: ThinkingLevel, timeoutMs: number) =>
      withTimeoutPromise(
        ai.models.generateContent({
          model,
          contents: contents as Parameters<typeof ai.models.generateContent>[0]['contents'],
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: importedRecipeSchema,
          },
        }),
        timeoutMs,
        model
      );

    try {
      return await runModel('gemini-4-hydrogen', ThinkingLevel.LOW, primaryTimeoutMs);
    } catch (primaryErr) {
      if (isGeminiCreditsOrBillingError(primaryErr)) {
        throw primaryErr;
      }
      const msg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      console.warn('Recipe import primary model failed, trying fallback:', msg);
      if (/\b429\b|resource_exhausted|quota/i.test(msg)) {
        // Brief pause before lite fallback on rate-limit spikes
        await new Promise((r) => setTimeout(r, 400));
      }
      return await runModel('gemini-3.1-flash-lite', ThinkingLevel.LOW, fallbackTimeoutMs);
    }
  }

  async function runTwoStepRecipeAgentOcr(
    ai: GoogleGenAI,
    sourceParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }>,
    extraContextBlocks: string[],
    conversionInstruction: string,
    fileCount: number
  ): Promise<Record<string, unknown>> {
    // Pass 1: Pure verbatim visual reading without strict JSON schema pressure
    // Handles pastel/low-contrast backgrounds, white-on-pink graphics, inverted B&W photos,
    // two-column social cards, handwriting, and watermarked titles reliably.
    const transcribePrompt = `Perform a careful, complete verbatim transcription of all recipe text visible across the ${fileCount} provided file(s)/image(s).

VISUAL READING RULES:
- Read ALL columns carefully (for example, side-by-side 2-column recipe cards with INGREDIENTS on the left and method bullets on the right).
- Handle low-contrast styled graphics (such as white or cream text on pastel pink/coloured backgrounds), dark-mode screenshots, and inverted high-contrast black-and-white images.
- If a small watermark, sticker, or baker's logo slightly overlaps a letter in a display title (e.g. "JAMMIE DODGER FUDGE" or "BATTENBERG FUDGE"), read the full word naturally without dropping letters.
- Preserve every exact weight, number, fraction, tin size, chill/bake time, and preparation note (e.g. "chopped into small chunks", "for swirling", "topping").
- Ignore phone status bars, browser buttons, and decorative social-media icons.
- If NO recipe text is visible anywhere, respond strictly with: NO_RECIPE_TEXT

Output clean plain text grouped under:
TITLE:
SERVINGS / TIMES:
INGREDIENTS:
- ...
METHOD:
1. ...
NOTES:`;

    const runTranscribe = (model: string, timeoutMs: number) =>
      withTimeoutPromise(
        ai.models.generateContent({
          model,
          contents: {
            parts: [...sourceParts, { text: transcribePrompt }],
          },
          config: {
            systemInstruction:
              'You are a specialist visual recipe transcription agent. Read styled, low-contrast, inverted, handwritten, and multi-column recipe images verbatim with high precision. Never invent ingredients or steps that are not visible.',
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        }),
        timeoutMs,
        `${model} (transcribe)`
      );

    let transcribeResponse;
    try {
      transcribeResponse = await runTranscribe('gemini-4-hydrogen', 26_000);
    } catch (transcribeErr) {
      if (isGeminiCreditsOrBillingError(transcribeErr)) {
        throw transcribeErr;
      }
      console.warn(
        '[import-ocr] deep transcribe primary failed, trying lite fallback:',
        transcribeErr instanceof Error ? transcribeErr.message : transcribeErr
      );
      transcribeResponse = await runTranscribe('gemini-3.1-flash-lite', 22_000);
    }

    const transcript = String(transcribeResponse.text || '').trim();
    if (!transcript || transcript === 'NO_RECIPE_TEXT' || transcript.length < 18) {
      return { ingredients: [], steps: [] };
    }

    // Pass 2: Verify, merge (if appending), convert US->UK units, and output strict recipe JSON
    const verifyBlocks = [
      ...extraContextBlocks,
      `VERIFIED VISUAL TRANSCRIPTION FROM ${fileCount} FILE(S):\n${transcript.slice(0, 28_000)}`,
      `Convert the verified transcription above into a complete, structured recipe JSON. Double-check that EVERY transcribed ingredient, exact amount, tin size, and method step is preserved (do not omit short bullet points or final chill/slice lines). Localize any US/foreign units or names for a UK kitchen without fabricating unstated ingredients.\n\n${conversionInstruction}`,
    ];

    const structuredResponse = await generateImportedRecipeWithFallback(
      ai,
      verifyBlocks.join('\n\n'),
      'You are a precise recipe verification and UK culinary structuring agent. Preserve every ingredient, quantity, and method step from the provided visual transcription accurately.',
      { primaryTimeoutMs: 24_000, fallbackTimeoutMs: 20_000 }
    );

    return parseGeminiJsonSafe(structuredResponse.text);
  }

  function isSafePublicRecipeUrl(rawUrl: string): URL | null {
    try {
      const trimmed = rawUrl.trim();
      if (!trimmed) return null;
      const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      const parsed = new URL(withScheme);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        !host.includes('.') ||
        host === 'localhost' ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host === '0.0.0.0' ||
        host.startsWith('127.') ||
        host.startsWith('10.') ||
        host.startsWith('192.168.') ||
        host.startsWith('169.254.') ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
        host.includes(':') ||
        /^\d+\.\d+\.\d+\.\d+$/.test(host)
      ) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  function extractSchemaOrgRecipeNodes(html: string): Record<string, unknown>[] {
    const found: Record<string, unknown>[] = [];
    const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m: RegExpExecArray | null;

    const findRecipeNodes = (node: unknown): Record<string, unknown>[] => {
      if (!node || typeof node !== 'object') return [];
      if (Array.isArray(node)) {
        return node.flatMap(findRecipeNodes);
      }
      const obj = node as Record<string, unknown>;
      const typeVal = obj['@type'];
      const isRecipe =
        typeVal === 'Recipe' ||
        (Array.isArray(typeVal) && typeVal.includes('Recipe'));
      if (isRecipe) return [obj];
      if (Array.isArray(obj['@graph'])) {
        return findRecipeNodes(obj['@graph']);
      }
      return [];
    };

    while ((m = ldRegex.exec(html)) !== null) {
      try {
        const parsed = JSON.parse(m[1].trim());
        found.push(...findRecipeNodes(parsed));
      } catch {
        // Ignore malformed JSON-LD script block
      }
    }

    return found;
  }

  function resolveSafePublicHttpsImageUrl(raw: unknown, baseUrl?: string): string | undefined {
    if (typeof raw !== 'string') return undefined;
    const cleaned = decodeHtmlEntities(raw).trim();
    if (!cleaned || cleaned.startsWith('data:')) return undefined;
    try {
      const candidate = cleaned.startsWith('//')
        ? `https:${cleaned}`
        : baseUrl
          ? new URL(cleaned, baseUrl).toString()
          : cleaned;
      const safe = isSafePublicRecipeUrl(candidate);
      if (!safe || safe.protocol !== 'https:') return undefined;
      const finalUrl = safe.toString();
      if (finalUrl.length > 500) return undefined;
      return finalUrl;
    } catch {
      return undefined;
    }
  }

  function extractSchemaNodeImageUrl(node: Record<string, unknown>, baseUrl?: string): string | undefined {
    const inspect = (val: unknown): string | undefined => {
      if (!val) return undefined;
      if (typeof val === 'string') return resolveSafePublicHttpsImageUrl(val, baseUrl);
      if (Array.isArray(val)) {
        for (const item of val) {
          const found = inspect(item);
          if (found) return found;
        }
        return undefined;
      }
      if (typeof val === 'object') {
        const obj = val as Record<string, unknown>;
        return inspect(obj.url) || inspect(obj.contentUrl) || inspect(obj['@id']);
      }
      return undefined;
    };
    return inspect(node.image) || inspect(node.thumbnailUrl);
  }

  function extractMetaImageUrlFromHtml(html: string, baseUrl?: string): string | undefined {
    const metaTags = html.match(/<meta\s+[^>]*>/gi) || [];
    const preferredKeys = ['og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src'];
    const foundByKey = new Map<string, string>();
    for (const tag of metaTags) {
      const keyMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
      const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
      if (!keyMatch || !contentMatch) continue;
      const key = keyMatch[1].trim().toLowerCase();
      if (!preferredKeys.includes(key) || foundByKey.has(key)) continue;
      const resolved = resolveSafePublicHttpsImageUrl(contentMatch[1], baseUrl);
      if (resolved) foundByKey.set(key, resolved);
    }
    for (const key of preferredKeys) {
      const hit = foundByKey.get(key);
      if (hit) return hit;
    }
    return undefined;
  }

  function extractRecipeContextFromHtml(
    html: string,
    baseUrl?: string
  ): {
    contextText: string;
    schemaNodes: Record<string, unknown>[];
    coverPhotoUrl?: string;
  } {
    const schemaNodes = extractSchemaOrgRecipeNodes(html);
    let coverPhotoUrl: string | undefined;
    for (const node of schemaNodes) {
      coverPhotoUrl = extractSchemaNodeImageUrl(node, baseUrl);
      if (coverPhotoUrl) break;
    }
    if (!coverPhotoUrl) {
      coverPhotoUrl = extractMetaImageUrlFromHtml(html, baseUrl);
    }

    const stripped = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<(?:nav|footer|aside)[\s\S]*?<\/(?:nav|footer|aside)>/gi, ' ')
      .replace(/<\/?(?:p|div|li|h1|h2|h3|h4|br|tr)[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' ');

    const decoded = decodeHtmlEntities(stripped)
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    if (schemaNodes.length > 0) {
      const schemaText = schemaNodes
        .map((n) => JSON.stringify(n))
        .join('\n')
        .slice(0, 10000);
      const ingStart = decoded.search(/\bingredients?\b/i);
      const visibleSlice =
        ingStart >= 0
          ? decoded.slice(Math.max(0, ingStart - 150), ingStart + 5850)
          : decoded.slice(0, 6000);
      return {
        contextText: visibleSlice
          ? `SCHEMA.ORG RECIPE JSON-LD:\n${schemaText}\n\nWEBPAGE RECIPE TEXT EXCERPT:\n${visibleSlice}`
          : `SCHEMA.ORG RECIPE JSON-LD:\n${schemaText}`,
        schemaNodes,
        coverPhotoUrl,
      };
    }

    return {
      contextText: `WEBPAGE TEXT:\n${decoded.slice(0, 16000)}`,
      schemaNodes: [],
      coverPhotoUrl,
    };
  }

  function parseIsoDurationMinutes(raw: unknown): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      return Math.round(raw);
    }
    const str = String(raw || '').trim();
    if (!str) return null;
    const m = str.match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?/i);
    if (!m || (!m[1] && !m[2] && !m[3])) {
      const num = parseInt(str, 10);
      return Number.isFinite(num) && num >= 0 ? num : null;
    }
    const days = parseInt(m[1] || '0', 10);
    const hours = parseInt(m[2] || '0', 10);
    const mins = parseInt(m[3] || '0', 10);
    return days * 24 * 60 + hours * 60 + mins;
  }

  function parseSchemaOrgRecipeFallback(
    node: Record<string, unknown>,
    sourceUrl: string
  ) {
    const rawIngredients = Array.isArray(node.recipeIngredient)
      ? node.recipeIngredient.map((x) => decodeHtmlEntities(String(x || '')).trim()).filter(Boolean)
      : [];

    const flattenInstructions = (inst: unknown): string[] => {
      if (!inst) return [];
      if (typeof inst === 'string') {
        return inst
          .split(/\n+/)
          .map((s) => decodeHtmlEntities(s.replace(/<[^>]+>/g, ' ')).trim())
          .filter(Boolean);
      }
      if (Array.isArray(inst)) {
        return inst.flatMap(flattenInstructions);
      }
      if (typeof inst === 'object') {
        const obj = inst as Record<string, unknown>;
        if (Array.isArray(obj.itemListElement)) {
          return flattenInstructions(obj.itemListElement);
        }
        if (typeof obj.text === 'string') {
          return flattenInstructions(obj.text);
        }
        if (typeof obj.name === 'string' && !obj.itemListElement) {
          return flattenInstructions(obj.name);
        }
      }
      return [];
    };

    const rawSteps = flattenInstructions(node.recipeInstructions).slice(0, 30);
    if (rawIngredients.length === 0 || rawSteps.length === 0) return null;

    let hasNonUkOrigin = false;
    const tempNotes: string[] = [];

    const convertUsStepToUk = (step: string): string => {
      let out = step.replace(/(\d{3})\s*°?\s*F\b/gi, (_m, fStr) => {
        const f = parseInt(fStr, 10);
        const c = Math.round(((f - 32) * 5) / 9 / 5) * 5;
        const fan = Math.max(100, c - 20);
        hasNonUkOrigin = true;
        const note = `${f}°F → ${c}°C (${fan}°C fan)`;
        if (!tempNotes.includes(note)) tempNotes.push(note);
        return `${c}°C (${fan}°C fan)`;
      });
      const wordSwaps: Array<[RegExp, string]> = [
        [/\bcilantro\b/gi, 'fresh coriander'],
        [/\bzucchini\b/gi, 'courgette'],
        [/\beggplant\b/gi, 'aubergine'],
        [/\barugula\b/gi, 'rocket'],
        [/\bscallions?\b/gi, 'spring onions'],
        [/\ball-purpose flour\b/gi, 'plain flour'],
        [/\bheavy cream\b/gi, 'double cream'],
        [/\bcornstarch\b/gi, 'cornflour'],
        [/\bbaking soda\b/gi, 'bicarbonate of soda'],
        [/\bbroiler\b/gi, 'grill'],
      ];
      for (const [re, rep] of wordSwaps) {
        if (re.test(out)) {
          hasNonUkOrigin = true;
          out = out.replace(re, rep);
        }
      }
      return out;
    };

    const steps = rawSteps.map(convertUsStepToUk);

    const ingredients = rawIngredients.slice(0, 35).map((line) => {
      const m = line.match(
        /^((?:(?:\d+(?:\s+\d+\s*\/\s*\d+|\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\/\d+|\.\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞])(?:\s*[-–]\s*(?:\d+(?:\s+\d+\s*\/\s*\d+|\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\/\d+|\.\d+)?|[¼½¾⅓⅔⅛⅜⅝⅞]))?)\s*(?:x\s*\d+\s*(?:kg|g|ml|l|oz|lb)?\s*(?:tins?|cans?|packs?|packets?|jars?|bottles?)?|(?:kg|g|grams?|ml|cl|l|litres?|oz|lb|lbs|cups?|tbsp|tablespoons?|tsp|teaspoons?|tins?|cans?|packs?|packets?|jars?|bottles?|cloves?|bunches?|slices?|pinch(?:es)?|sticks?)\b)?)\s+(.+)$/i
      );
      const originalAmount = (m?.[1] || '').trim();
      const originalItem = (m?.[2] || line).trim();
      let amount = originalAmount;
      let item = originalItem;
      let isUkConverted = false;
      const notes: string[] = [];

      const cupMatch = originalAmount.match(/^(\d+(?:\.\d+)?)\s*cups?$/i);
      if (cupMatch) {
        const cups = parseFloat(cupMatch[1]);
        const isLiquid = /\b(water|milk|stock|broth|cream|oil|juice|wine)\b/i.test(originalItem);
        amount = isLiquid ? `${Math.round(cups * 240)}ml` : `${Math.round(cups * 125)}g`;
        isUkConverted = true;
        hasNonUkOrigin = true;
        notes.push(`Metric for ${originalAmount}`);
      }

      const ozMatch = originalAmount.match(/^(\d+(?:\.\d+)?)\s*oz$/i);
      if (ozMatch) {
        amount = `${Math.round(parseFloat(ozMatch[1]) * 28.35)}g`;
        isUkConverted = true;
        hasNonUkOrigin = true;
        notes.push(`Metric for ${originalAmount}`);
      }

      const lbMatch = originalAmount.match(/^(\d+(?:\.\d+)?)\s*lbs?$/i);
      if (lbMatch) {
        amount = `${Math.round(parseFloat(lbMatch[1]) * 454)}g`;
        isUkConverted = true;
        hasNonUkOrigin = true;
        notes.push(`Metric for ${originalAmount}`);
      }

      const itemSwaps: Array<[RegExp, string]> = [
        [/\bcilantro\b/gi, 'fresh coriander'],
        [/\bzucchini\b/gi, 'courgette'],
        [/\beggplant\b/gi, 'aubergine'],
        [/\barugula\b/gi, 'rocket'],
        [/\bscallions?\b/gi, 'spring onions'],
        [/\ball-purpose flour\b/gi, 'plain flour'],
        [/\bpowdered sugar\b|\bconfectioners'? sugar\b/gi, 'icing sugar'],
        [/\bheavy cream\b/gi, 'double cream'],
        [/\bcornstarch\b/gi, 'cornflour'],
        [/\bbaking soda\b/gi, 'bicarbonate of soda'],
        [/\bground beef\b/gi, 'beef mince'],
      ];
      for (const [re, rep] of itemSwaps) {
        if (re.test(item)) {
          item = item.replace(re, rep);
          isUkConverted = true;
          hasNonUkOrigin = true;
          notes.push(`Converted from ${originalItem}`);
        }
      }

      const cleanedForVegCheck = item
        .replace(/\b(?:mini\s+)?(?:vegetarian|vegan|veggie|plant-?based|gelatine?-?free)\s+marshmallows?\b/gi, ' ')
        .replace(/\bmarshmallow\s+root\b/gi, ' ')
        .replace(/\b(?:vegetarian|vegan|meat-?free)\s+(?:mince|bacon|chicken|sausages?|chorizo|ham|duck)\b/gi, ' ');
      const vegLikely = !/\b(beef|pork|lamb|chicken|turkey|duck|bacon|ham|prosciutto|pancetta|chorizo|salami|pepperoni|sausage|fish|salmon|cod|tuna|prawn|shrimp|gelatin|gelatine|marshmallows?|lard|suet|tallow|worcestershire\s+sauce|fish\s+sauce|oyster\s+sauce|beef\s+stock|chicken\s+stock)\b/i.test(
        cleanedForVegCheck
      );
      const swapHint = /\bmarshmallows?\b/i.test(cleanedForVegCheck)
        ? 'Vegetarian marshmallows (gelatine-free)'
        : 'Vegetarian alternative';

      return {
        item,
        amount,
        originalItem: isUkConverted ? originalItem : undefined,
        originalAmount: isUkConverted ? originalAmount : undefined,
        ukEquivalentNote: notes.join(' · ') || undefined,
        isUkConverted,
        isPlantBased: vegLikely,
        vegetarianSwap: vegLikely ? 'Already vegetarian' : swapHint,
        veganSwap: vegLikely ? 'Already vegetarian' : swapHint,
      };
    });

    const yieldStr = Array.isArray(node.recipeYield)
      ? String(node.recipeYield[0] || '')
      : String(node.recipeYield || '');
    const yieldNum = parseInt(yieldStr.replace(/[^\d]/g, ''), 10);

    return sanitizeImportedRecipeResponse(
      {
        title: decodeHtmlEntities(String(node.name || 'Imported Recipe')),
        summary: decodeHtmlEntities(String(node.description || '')).slice(0, 240),
        prepTimeMinutes: parseIsoDurationMinutes(node.prepTime) ?? 15,
        cookTimeMinutes: parseIsoDurationMinutes(node.cookTime) ?? 25,
        servings: Number.isFinite(yieldNum) && yieldNum >= 1 ? yieldNum : 4,
        hasNonUkOrigin,
        originalTemperatureNote: tempNotes.join(', '),
        ingredients,
        steps,
        originalSteps: hasNonUkOrigin ? rawSteps : [],
      },
      'url',
      sourceUrl
    );
  }

  function inflateRawBounded(
    compressed: Buffer,
    maxBytes = MAX_DOCX_XML_BYTES
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const inflater = zlib.createInflateRaw();
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;

      const finish = (err?: Error | null) => {
        if (settled) return;
        settled = true;
        if (err) {
          inflater.destroy();
          reject(err);
        } else {
          resolve(Buffer.concat(chunks, total));
        }
      };

      inflater.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          finish(new Error('Word document exceeds maximum extracted XML size.'));
          return;
        }
        chunks.push(chunk);
      });
      inflater.on('end', () => finish(null));
      inflater.on('error', (err) => finish(err));
      inflater.end(compressed);
    });
  }

  async function extractTextFromDocxBuffer(buf: Buffer): Promise<string> {
    const decodeWordXml = (xmlBuf: Buffer): string => {
      const xml = xmlBuf.toString('utf8');
      return decodeHtmlEntities(
        xml
          .replace(/<\/w:p>/g, '\n')
          .replace(/<w:br[^>]*\/>/g, '\n')
          .replace(/<w:tab[^>]*\/>/g, ' ')
          .replace(/<[^>]+>/g, '')
      )
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    };

    const extractEntryText = async (
      compression: number,
      compressed: Buffer
    ): Promise<string> => {
      if (compression === 8) {
        const xmlBuf = await inflateRawBounded(compressed);
        return decodeWordXml(xmlBuf);
      }
      if (compression === 0) {
        if (compressed.length > MAX_DOCX_XML_BYTES) {
          throw new Error('Word document exceeds maximum extracted XML size.');
        }
        return decodeWordXml(compressed);
      }
      return '';
    };

    // 1. Central Directory lookup (handles data-descriptor .docx files from Google Docs / macOS)
    for (let i = Math.max(0, buf.length - 65558); i <= buf.length - 22; i++) {
      if (buf.readUInt32LE(i) !== 0x06054b50) continue;
      const cdOffset = buf.readUInt32LE(i + 16);
      const totalEntries = buf.readUInt16LE(i + 10);
      let cdPos = cdOffset;
      for (let e = 0; e < totalEntries && cdPos + 46 <= buf.length; e++) {
        if (buf.readUInt32LE(cdPos) !== 0x02014b50) break;
        const compression = buf.readUInt16LE(cdPos + 10);
        const compSize = buf.readUInt32LE(cdPos + 20);
        const nameLen = buf.readUInt16LE(cdPos + 28);
        const extraLen = buf.readUInt16LE(cdPos + 30);
        const commentLen = buf.readUInt16LE(cdPos + 32);
        const localHeaderOffset = buf.readUInt32LE(cdPos + 42);
        const fileName = buf.toString('utf8', cdPos + 46, cdPos + 46 + nameLen);

        if (fileName === 'word/document.xml' && localHeaderOffset + 30 <= buf.length) {
          const lhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
          const lhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
          const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
          const compressed = buf.subarray(dataStart, Math.min(buf.length, dataStart + compSize));
          const text = await extractEntryText(compression, compressed);
          if (text) return text;
        }
        cdPos += 46 + nameLen + extraLen + commentLen;
      }
      break;
    }

    // 2. Fallback: sequential local file header scan
    let offset = 0;
    while (offset + 30 <= buf.length) {
      const sig = buf.readUInt32LE(offset);
      if (sig !== 0x04034b50) break;
      const compression = buf.readUInt16LE(offset + 8);
      const compSize = buf.readUInt32LE(offset + 18);
      const nameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const nameStart = offset + 30;
      const dataStart = nameStart + nameLen + extraLen;
      if (dataStart > buf.length) break;
      const fileName = buf.toString('utf8', nameStart, nameStart + nameLen);
      const compEnd = compSize > 0 ? Math.min(buf.length, dataStart + compSize) : buf.length;

      if (fileName === 'word/document.xml') {
        const compressed = buf.subarray(dataStart, compEnd);
        const text = await extractEntryText(compression, compressed);
        if (text) return text;
        break;
      }

      if (compSize === 0) break;
      offset = dataStart + compSize;
    }
    return '';
  }

  function stripRtfToText(rtf: string): string {
    return rtf
      .replace(/\{\\[^{}]*\}/g, ' ')
      .replace(/\\par[d]?\b/g, '\n')
      .replace(/\\[a-z]+-?\d*\s?/gi, ' ')
      .replace(/[{}]/g, ' ')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  app.post('/api/recipes/import-url', async (req, res) => {
    const rawUrl = String(req.body?.url || '').trim();
    const validUrl = isSafePublicRecipeUrl(rawUrl);
    if (!validUrl) {
      res.status(400).json({ error: 'Please enter a valid public recipe webpage URL (e.g. https://...).' });
      return;
    }

    const triggers = parseTriggerInputs(req.body?.triggers);
    let contextText = '';
    let schemaNodes: Record<string, unknown>[] = [];

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      let html = '';
      try {
        const pageResp = await fetch(validUrl.toString(), {
          redirect: 'follow',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'en-GB,en;q=0.9',
            'Cache-Control': 'no-cache',
          },
          signal: controller.signal,
        });
        if (!pageResp.ok) {
          throw new Error(`Website returned HTTP ${pageResp.status}`);
        }
        const rawText = await pageResp.text();
        html = rawText.slice(0, 1_500_000);
      } finally {
        clearTimeout(timer);
      }

      const extracted = extractRecipeContextFromHtml(html, validUrl.toString());
      contextText = extracted.contextText;
      schemaNodes = extracted.schemaNodes;
      const autoPhotoUrl = extracted.coverPhotoUrl;

      if (contextText.length < 40) {
        res.status(422).json({
          error: 'Could not read recipe details from that page. Try saving the page as a PDF or taking a screenshot and uploading it.',
        });
        return;
      }

      const ai = getGeminiClient();
      if (ai) {
        try {
          const prompt = `Extract the recipe from the webpage content below and localize measurements and ingredient names for a UK kitchen.

SOURCE URL: ${validUrl.toString()}

${contextText}

${buildUkConversionInstruction(triggers)}`;

          const response = await generateImportedRecipeWithFallback(
            ai,
            prompt,
            'You are a precise recipe extractor and UK culinary converter. Never invent steps or ingredients not present in the source recipe.'
          );

          const parsed = parseGeminiJsonSafe(response.text);
          const recipe = sanitizeImportedRecipeResponse(parsed, 'url', validUrl.toString());
          if (recipe.ingredients.length > 0 && recipe.steps.length > 0) {
            res.json({ recipe: autoPhotoUrl ? { ...recipe, photoUrl: autoPhotoUrl } : recipe });
            return;
          }
        } catch (aiErr) {
          console.warn(
            'Gemini URL recipe extraction failed, checking Schema.org fallback:',
            aiErr instanceof Error ? aiErr.message : aiErr
          );
        }
      }

      for (const node of schemaNodes) {
        const fallbackRecipe = parseSchemaOrgRecipeFallback(node, validUrl.toString());
        if (fallbackRecipe) {
          const nodePhoto = extractSchemaNodeImageUrl(node, validUrl.toString()) || autoPhotoUrl;
          res.json({
            recipe: nodePhoto ? { ...fallbackRecipe, photoUrl: nodePhoto } : fallbackRecipe,
          });
          return;
        }
      }

      res.status(422).json({
        error: 'Could not extract structured ingredients and steps from that link. Try printing/saving the page as a PDF or uploading a screenshot.',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to import recipe URL';
      res.status(502).json({
        error:
          'That website blocked automated fetching or timed out. Save the page as a PDF or take a screenshot and upload it under Photo / PDF.',
        detail: message,
      });
    }
  });

  function parseBase64DataInput(
    rawInput: string,
    fallbackMime = ''
  ): { mimeType: string; base64Data: string } {
    const trimmed = rawInput.trim();
    let mimeType = fallbackMime.trim().toLowerCase();
    let base64Data = trimmed;

    if (/^data:/i.test(trimmed)) {
      const commaIdx = trimmed.indexOf(',');
      if (commaIdx !== -1) {
        const header = trimmed.slice(5, commaIdx);
        const mimePart = header.split(';')[0]?.trim().toLowerCase();
        if (mimePart) {
          mimeType = mimePart;
        }
        base64Data = trimmed.slice(commaIdx + 1);
      } else {
        base64Data = '';
      }
    }

    base64Data = base64Data.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!base64Data || /^data:/i.test(base64Data) || !/^[A-Za-z0-9+/=]+$/.test(base64Data)) {
      base64Data = '';
    }
    return { mimeType, base64Data };
  }

  app.post('/api/recipes/import-ocr', async (req, res) => {
    interface IncomingImportFile {
      imageBase64?: unknown;
      fileBase64?: unknown;
      mimeType?: unknown;
      fileName?: unknown;
      textContent?: unknown;
    }

    const rawFilesList: IncomingImportFile[] = Array.isArray(req.body?.files)
      ? (req.body.files as IncomingImportFile[]).slice(0, 15)
      : [
          {
            imageBase64: req.body?.imageBase64,
            fileBase64: req.body?.fileBase64,
            mimeType: req.body?.mimeType,
            fileName: req.body?.fileName,
            textContent: req.body?.textContent,
          },
        ];

    const normalizedFiles = rawFilesList
      .map((f, idx) => {
        const rawBase64 = String(f?.imageBase64 || f?.fileBase64 || '').trim();
        const rawMime = String(f?.mimeType || '').trim().toLowerCase();
        const fileName = String(f?.fileName || `page_${idx + 1}`).trim();
        const lowerName = fileName.toLowerCase();
        const rawTextContent = typeof f?.textContent === 'string' ? f.textContent.trim() : '';

        const parsedData = parseBase64DataInput(rawBase64, rawMime);
        let mimeType = parsedData.mimeType;
        const base64Data = parsedData.base64Data;

        if (!mimeType) {
          if (lowerName.endsWith('.pdf')) mimeType = 'application/pdf';
          else if (lowerName.endsWith('.png')) mimeType = 'image/png';
          else if (lowerName.endsWith('.webp')) mimeType = 'image/webp';
          else if (lowerName.endsWith('.heic')) mimeType = 'image/heic';
          else if (lowerName.endsWith('.heif')) mimeType = 'image/heif';
          else if (lowerName.endsWith('.txt') || lowerName.endsWith('.md')) mimeType = 'text/plain';
          else if (lowerName.endsWith('.html') || lowerName.endsWith('.htm')) mimeType = 'text/html';
          else if (lowerName.endsWith('.rtf')) mimeType = 'application/rtf';
          else if (lowerName.endsWith('.docx')) {
            mimeType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
          } else {
            mimeType = 'image/jpeg';
          }
        }

        const byteLength = base64Data ? Buffer.from(base64Data, 'base64').length : 0;

        return {
          fileName,
          lowerName,
          mimeType,
          base64Data,
          byteLength,
          rawTextContent,
        };
      })
      .filter((f) => f.byteLength >= 8 || Boolean(f.rawTextContent));

    if (normalizedFiles.length === 0) {
      res.status(400).json({
        error:
          'No readable content was found in the selected file(s). If uploading from cloud storage, make sure the file is downloaded onto your device first.',
      });
      return;
    }

    const totalBase64Chars = normalizedFiles.reduce((acc, f) => acc + f.base64Data.length, 0);
    if (
      normalizedFiles.some((f) => f.base64Data.length > 16_000_000) ||
      totalBase64Chars > 24_000_000
    ) {
      res.status(413).json({
        error: 'The selected files are too large together (max ~18 MB). Please upload fewer or smaller files.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({ error: 'Recipe importer is unavailable right now.' });
      return;
    }

    const triggers = parseTriggerInputs(req.body?.triggers);
    const conversionInstruction = buildUkConversionInstruction(triggers);
    const customTitle = String(req.body?.customTitle || '').trim().slice(0, 120);

    const existingRaw =
      req.body?.existingRecipe && typeof req.body.existingRecipe === 'object'
        ? (req.body.existingRecipe as Record<string, unknown>)
        : null;

    try {
      const parts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];

      for (let i = 0; i < normalizedFiles.length; i++) {
        const f = normalizedFiles[i];
        const isDocx =
          f.mimeType ===
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          f.lowerName.endsWith('.docx');
        const isPlainTextDoc =
          Boolean(f.rawTextContent) ||
          f.mimeType.startsWith('text/') ||
          f.mimeType === 'application/rtf' ||
          f.lowerName.endsWith('.txt') ||
          f.lowerName.endsWith('.md') ||
          f.lowerName.endsWith('.html') ||
          f.lowerName.endsWith('.htm') ||
          f.lowerName.endsWith('.rtf');

        if (isDocx && f.base64Data) {
          const docText = await extractTextFromDocxBuffer(Buffer.from(f.base64Data, 'base64'));
          if (docText.length < 15) {
            if (normalizedFiles.length === 1) {
              res.status(422).json({
                error:
                  'Could not read readable recipe text from that Word document. Try saving it as a PDF and uploading the PDF.',
              });
              return;
            }
            continue;
          }
          parts.push({
            text: `SOURCE FILE ${i + 1} (${f.fileName}):\n${docText.slice(0, 16000)}`,
          });
        } else if (isPlainTextDoc) {
          let docText = f.rawTextContent;
          if (!docText && f.base64Data) {
            docText = Buffer.from(f.base64Data, 'base64').toString('utf8');
          }
          if (
            f.mimeType === 'text/html' ||
            f.lowerName.endsWith('.html') ||
            f.lowerName.endsWith('.htm')
          ) {
            docText = extractRecipeContextFromHtml(docText).contextText;
          } else if (f.mimeType === 'application/rtf' || f.lowerName.endsWith('.rtf')) {
            docText = stripRtfToText(docText);
          }
          if (docText.trim().length < 15) {
            if (normalizedFiles.length === 1) {
              res.status(422).json({
                error: 'That text file looks empty or did not contain a recipe.',
              });
              return;
            }
            continue;
          }
          parts.push({
            text: `SOURCE FILE ${i + 1} (${f.fileName}):\n${docText.slice(0, 16000)}`,
          });
        } else if (f.mimeType === 'application/pdf' || f.lowerName.endsWith('.pdf')) {
          parts.push({
            text: `SOURCE FILE ${i + 1} (PDF: ${f.fileName}):`,
          });
          parts.push({
            inlineData: {
              mimeType: 'application/pdf',
              data: f.base64Data,
            },
          });
        } else {
          parts.push({
            text: `SOURCE IMAGE ${i + 1} (${f.fileName}):`,
          });
          parts.push({
            inlineData: {
              mimeType: f.mimeType,
              data: f.base64Data,
            },
          });
        }
      }

      if (parts.length === 0) {
        res.status(422).json({
          error: 'Could not read recipe text from the selected files.',
        });
        return;
      }

      const instructionBlocks: string[] = [];

      if (existingRaw) {
        const compactExisting = {
          title: existingRaw.title,
          summary: existingRaw.summary,
          prepTimeMinutes: existingRaw.prepTimeMinutes,
          cookTimeMinutes: existingRaw.cookTimeMinutes,
          servings: existingRaw.servings,
          ingredients: Array.isArray(existingRaw.ingredients)
            ? existingRaw.ingredients.slice(0, 90)
            : [],
          steps: Array.isArray(existingRaw.steps) ? existingRaw.steps.slice(0, 75) : [],
          stepVariations: Array.isArray(existingRaw.stepVariations)
            ? existingRaw.stepVariations.slice(0, 50)
            : [],
        };
        instructionBlocks.push(
          `EXISTING SAVED RECIPE TO MERGE INTO:\n${JSON.stringify(compactExisting).slice(0, 32000)}\n\nMERGE RULES:\n- Combine the existing recipe above with all newly provided source file(s)/image(s) into ONE complete recipe.\n- Keep ALL existing ingredients and steps intact (unless the new page completes/fixes missing pieces); append newly discovered ingredients or method steps cleanly in order without duplicating items already present.\n- Keep the existing title unless it was generic (e.g. "Imported Recipe" or "Saved Recipe") and a clear title is visible in the new files.`
        );
      }

      if (customTitle) {
        instructionBlocks.push(
          `USER-PROVIDED TITLE: "${customTitle}" — use this as 'title' if no clearer full dish title appears in the source files.`
        );
      }

      const requestedMode = req.body?.mode === 'deep' ? 'deep' : 'auto';
      const baseContextBlocks = [...instructionBlocks];
      const ocrStartedAt = Date.now();
      let usedDeepAgent = requestedMode === 'deep';
      let parsed: Record<string, unknown> = {};

      const visualReadingHints =
        'Read ALL columns carefully (including side-by-side 2-column social-media recipe cards with ingredients on the left and method bullets on the right), low-contrast pastel graphics (e.g. white text on pink/coloured backgrounds), dark-mode screenshots, inverted high-contrast black-and-white images, decorative display fonts, and small circular logos/watermarks overlapping header letters.';

      if (requestedMode === 'deep') {
        parsed = await runTwoStepRecipeAgentOcr(
          ai,
          parts,
          baseContextBlocks,
          conversionInstruction,
          normalizedFiles.length
        );
      } else {
        instructionBlocks.push(
          `Read ONLY the recipe content visibly present across the ${normalizedFiles.length} provided file(s)/image(s). ${visualReadingHints} Combine multi-page or split-tab screenshots (such as Ingredients on image 1 and Directions on image 2) into a single cohesive recipe, and localize US/foreign measurements and ingredient names for a UK kitchen. If no readable recipe text is visible at all, return empty ingredients [] and empty steps [] without guessing or inventing anything.\n\n${conversionInstruction}`
        );

        const directParts = [...parts, { text: instructionBlocks.join('\n\n') }];
        let directErr: unknown = null;

        try {
          const response = await generateImportedRecipeWithFallback(
            ai,
            { parts: directParts },
            'You are a strict verbatim recipe OCR & document reader and UK culinary converter. Handle styled pastel cards, inverted B&W images, 2-column layouts, and multi-part screenshots faithfully. Transcribe only text visibly present in the source images/documents (or existing recipe being merged), and NEVER fabricate a recipe.',
            { primaryTimeoutMs: 26_000, fallbackTimeoutMs: 20_000 }
          );
          parsed = parseGeminiJsonSafe(response.text);
        } catch (err) {
          directErr = err;
          console.warn(
            `[import-ocr] direct scan failed after ${Date.now() - ocrStartedAt}ms:`,
            err instanceof Error ? err.message : err
          );
        }

        const directIngCount = Array.isArray(parsed.ingredients) ? parsed.ingredients.length : 0;
        const directStepCount = Array.isArray(parsed.steps) ? parsed.steps.length : 0;
        const isQuotaErr =
          isGeminiCreditsOrBillingError(directErr) ||
          (directErr instanceof Error &&
            /\b429\b|resource_exhausted|quota/i.test(directErr.message));
        const shouldEscalateToDeep =
          !isQuotaErr &&
          Date.now() - ocrStartedAt < 26_000 &&
          ((directIngCount === 0 && directStepCount === 0) || Boolean(directErr));

        if (shouldEscalateToDeep) {
          usedDeepAgent = true;
          try {
            parsed = await runTwoStepRecipeAgentOcr(
              ai,
              parts,
              baseContextBlocks,
              conversionInstruction,
              normalizedFiles.length
            );
          } catch (deepErr) {
            if (directErr) throw deepErr;
            console.warn(
              '[import-ocr] deep agent retry failed:',
              deepErr instanceof Error ? deepErr.message : deepErr
            );
          }
        } else if (directErr) {
          throw directErr;
        }
      }
      const mergeMeta = existingRaw
        ? {
            id: typeof existingRaw.id === 'string' ? existingRaw.id : undefined,
            bookStatus: (existingRaw.bookStatus === 'favourite'
              ? 'favourite'
              : existingRaw.bookStatus === 'try_later'
                ? 'try_later'
                : 'saved') as 'saved' | 'favourite' | 'try_later',
            rating:
              typeof existingRaw.rating === 'number' &&
              Number.isFinite(existingRaw.rating) &&
              Math.round(existingRaw.rating) >= 1 &&
              Math.round(existingRaw.rating) <= 5
                ? Math.round(existingRaw.rating)
                : undefined,
            savedAt: typeof existingRaw.savedAt === 'string' ? existingRaw.savedAt : undefined,
            notes: typeof existingRaw.notes === 'string' ? existingRaw.notes : undefined,
          }
        : undefined;

      const existingSourceUrl =
        existingRaw && typeof existingRaw.sourceUrl === 'string'
          ? existingRaw.sourceUrl
          : undefined;
      const existingSource =
        existingRaw &&
        (existingRaw.source === 'url' ||
          existingRaw.source === 'ocr' ||
          existingRaw.source === 'custom' ||
          existingRaw.source === 'ai')
          ? (existingRaw.source as 'url' | 'ocr')
          : 'ocr';

      const recipe = sanitizeImportedRecipeResponse(
        parsed,
        existingRaw ? existingSource : 'ocr',
        existingSourceUrl,
        mergeMeta
      );

      if (customTitle && (!recipe.title || /^imported recipe$/i.test(recipe.title))) {
        recipe.title = customTitle;
      }

      if (recipe.ingredients.length === 0 && recipe.steps.length === 0) {
        res.status(422).json({
          error: usedDeepAgent
            ? 'Could not find readable recipe text in those files. Try a sharper photo or crop closer to the ingredients and method.'
            : 'Could not read a recipe from those files. Try AI Deep Scan or upload clearer photos.',
        });
        return;
      }

      res.json({
        recipe,
        scanMode: usedDeepAgent ? 'deep' : 'direct',
      });
    } catch (err) {
      const classified = classifyGeminiOcrError(err, 'recipe');
      console.error(`[import-ocr] error (${classified.status}):`, classified.detail);
      res.status(classified.status).json({
        error: classified.error,
        detail: classified.detail,
      });
    }
  });

  // ============================================================================
  // PAPRIKA RECIPE IMPORTER (.paprikarecipe single & .paprikarecipes ZIP bundle)
  // ============================================================================
  const MAX_PAPRIKA_ENTRIES = 50;
  const MAX_PAPRIKA_ENTRY_BYTES = 12 * 1024 * 1024;
  const MAX_PAPRIKA_TOTAL_BYTES = 60 * 1024 * 1024;
  const MAX_PAPRIKA_PHOTO_B64_CHARS = 4_000_000;

  interface UnpackedPaprikaRecipe {
    name: string;
    description: string;
    ingredients: string;
    directions: string;
    notes: string;
    prepTime: string;
    cookTime: string;
    totalTime: string;
    servings: string;
    categories: string[];
    source: string;
    sourceUrl?: string;
    imageUrl?: string;
    photoDataBase64?: string;
    photoMimeType?: string;
    onFavorites: boolean;
    rating: number;
  }

  function gunzipBounded(compressed: Buffer, maxBytes = MAX_PAPRIKA_ENTRY_BYTES): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const gunzip = zlib.createGunzip();
      const chunks: Buffer[] = [];
      let total = 0;
      let settled = false;

      const finish = (err?: Error | null) => {
        if (settled) return;
        settled = true;
        if (err) {
          gunzip.destroy();
          reject(err);
        } else {
          resolve(Buffer.concat(chunks, total));
        }
      };

      gunzip.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          finish(new Error('Paprika recipe file exceeds maximum extracted size.'));
          return;
        }
        chunks.push(chunk);
      });
      gunzip.on('end', () => finish(null));
      gunzip.on('error', (err) => finish(err));
      gunzip.end(compressed);
    });
  }

  async function extractZipEntriesBounded(
    buf: Buffer
  ): Promise<Array<{ name: string; data: Buffer }>> {
    const entries: Array<{ name: string; data: Buffer }> = [];
    let totalExtracted = 0;

    // Locate End of Central Directory (EOCD: PK\x05\x06) searching backwards up to 65KB + 22 bytes
    const minEocdOffset = Math.max(0, buf.length - 65_557);
    let eocdOffset = -1;
    for (let i = buf.length - 22; i >= minEocdOffset; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }

    if (eocdOffset !== -1) {
      const cdEntryCount = buf.readUInt16LE(eocdOffset + 10);
      const cdSize = buf.readUInt32LE(eocdOffset + 12);
      const cdOffset = buf.readUInt32LE(eocdOffset + 16);
      let ptr = cdOffset;
      const cdEnd = Math.min(buf.length, cdOffset + cdSize);

      for (let idx = 0; idx < cdEntryCount && ptr + 46 <= cdEnd; idx++) {
        if (buf.readUInt32LE(ptr) !== 0x02014b50) break;
        const method = buf.readUInt16LE(ptr + 10);
        const compressedSize = buf.readUInt32LE(ptr + 20);
        const uncompressedSize = buf.readUInt32LE(ptr + 24);
        const nameLen = buf.readUInt16LE(ptr + 28);
        const extraLen = buf.readUInt16LE(ptr + 30);
        const commentLen = buf.readUInt16LE(ptr + 32);
        const localHeaderOffset = buf.readUInt32LE(ptr + 42);
        const entryName = buf.subarray(ptr + 46, ptr + 46 + nameLen).toString('utf8');
        ptr += 46 + nameLen + extraLen + commentLen;

        if (
          !entryName ||
          entryName.endsWith('/') ||
          entryName.includes('__MACOSX') ||
          entryName.split('/').some((seg) => seg.startsWith('._') || seg === '..')
        ) {
          continue;
        }
        if (entries.length >= MAX_PAPRIKA_ENTRIES) break;
        if (uncompressedSize > MAX_PAPRIKA_ENTRY_BYTES) continue;
        if (localHeaderOffset + 30 > buf.length) continue;
        if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

        const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
        const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
        const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
        const dataEnd = dataStart + compressedSize;
        if (dataEnd > buf.length) continue;

        const slice = buf.subarray(dataStart, dataEnd);
        let data: Buffer;
        if (method === 0) {
          if (slice.length > MAX_PAPRIKA_ENTRY_BYTES) continue;
          data = Buffer.from(slice);
        } else if (method === 8) {
          try {
            data = await inflateRawBounded(slice, MAX_PAPRIKA_ENTRY_BYTES);
          } catch {
            continue;
          }
        } else {
          continue;
        }

        totalExtracted += data.length;
        if (totalExtracted > MAX_PAPRIKA_TOTAL_BYTES) {
          throw new Error('Archive exceeds maximum extracted size (60 MB).');
        }
        entries.push({ name: entryName, data });
      }
      return entries;
    }

    // Fallback: sequential local file headers (when no data descriptor)
    let offset = 0;
    while (offset + 30 <= buf.length && entries.length < MAX_PAPRIKA_ENTRIES) {
      if (buf.readUInt32LE(offset) !== 0x04034b50) break;
      const flags = buf.readUInt16LE(offset + 6);
      const method = buf.readUInt16LE(offset + 8);
      const compressedSize = buf.readUInt32LE(offset + 18);
      const nameLen = buf.readUInt16LE(offset + 26);
      const extraLen = buf.readUInt16LE(offset + 28);
      const entryName = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8');
      const dataStart = offset + 30 + nameLen + extraLen;
      if ((flags & 0x08) !== 0 || compressedSize === 0 || dataStart + compressedSize > buf.length) {
        break;
      }
      const slice = buf.subarray(dataStart, dataStart + compressedSize);
      offset = dataStart + compressedSize;

      if (
        !entryName ||
        entryName.endsWith('/') ||
        entryName.includes('__MACOSX') ||
        entryName.split('/').some((seg) => seg.startsWith('._') || seg === '..')
      ) {
        continue;
      }

      let data: Buffer;
      if (method === 0) {
        if (slice.length > MAX_PAPRIKA_ENTRY_BYTES) continue;
        data = Buffer.from(slice);
      } else if (method === 8) {
        try {
          data = await inflateRawBounded(slice, MAX_PAPRIKA_ENTRY_BYTES);
        } catch {
          continue;
        }
      } else {
        continue;
      }

      totalExtracted += data.length;
      if (totalExtracted > MAX_PAPRIKA_TOTAL_BYTES) {
        throw new Error('Archive exceeds maximum extracted size (60 MB).');
      }
      entries.push({ name: entryName, data });
    }
    return entries;
  }

  function detectImageMimeFromBase64(b64: string): string {
    const clean = b64.slice(0, 24);
    if (clean.startsWith('iVBORw0KGgo')) return 'image/png';
    if (clean.startsWith('UklGR')) return 'image/webp';
    return 'image/jpeg';
  }

  function normalizePaprikaJsonObject(
    raw: Record<string, unknown>,
    fallbackName: string
  ): UnpackedPaprikaRecipe | null {
    const name = String(raw.name || raw.title || fallbackName || '')
      .replace(/\.paprikarecipe$/i, '')
      .trim()
      .slice(0, 120);
    const ingredients = String(raw.ingredients || '').trim().slice(0, 16_000);
    const directions = String(raw.directions || '').trim().slice(0, 20_000);
    if (!name && !ingredients && !directions) return null;
    if (!ingredients && !directions) return null;

    const rawSourceUrl = String(raw.source_url || '').trim();
    const safeSourceUrl = rawSourceUrl ? isSafePublicRecipeUrl(rawSourceUrl)?.toString() : undefined;
    const safeImageUrl = resolveSafePublicHttpsImageUrl(raw.image_url, safeSourceUrl);

    let photoDataBase64: string | undefined;
    let photoMimeType: string | undefined;
    const candidatePhoto =
      typeof raw.photo_data === 'string' && raw.photo_data.trim().length > 32
        ? raw.photo_data.trim()
        : Array.isArray(raw.photos)
          ? raw.photos
              .map((p) =>
                p && typeof p === 'object' && typeof (p as Record<string, unknown>).data === 'string'
                  ? String((p as Record<string, unknown>).data).trim()
                  : ''
              )
              .find((d) => d.length > 32)
          : undefined;

    if (candidatePhoto) {
      const stripped = candidatePhoto.replace(/^data:image\/[a-z0-9+.-]+;base64,/i, '').replace(/\s+/g, '');
      if (
        stripped.length >= 32 &&
        stripped.length <= MAX_PAPRIKA_PHOTO_B64_CHARS &&
        /^[A-Za-z0-9+/=]+$/.test(stripped)
      ) {
        photoDataBase64 = stripped;
        photoMimeType = detectImageMimeFromBase64(stripped);
      }
    }

    const categories = Array.isArray(raw.categories)
      ? raw.categories
          .map((c) => String(c || '').trim())
          .filter(Boolean)
          .slice(0, 12)
      : [];

    const ratingNum = Number(raw.rating);
    return {
      name: name || 'Imported Paprika Recipe',
      description: String(raw.description || '').trim().slice(0, 800),
      ingredients,
      directions,
      notes: String(raw.notes || '').trim().slice(0, 2000),
      prepTime: String(raw.prep_time || '').trim().slice(0, 60),
      cookTime: String(raw.cook_time || '').trim().slice(0, 60),
      totalTime: String(raw.total_time || '').trim().slice(0, 60),
      servings: String(raw.servings || '').trim().slice(0, 60),
      categories,
      source: String(raw.source || '').trim().slice(0, 120),
      sourceUrl: safeSourceUrl,
      imageUrl: safeImageUrl,
      photoDataBase64,
      photoMimeType,
      onFavorites: Boolean(raw.on_favorites),
      rating: Number.isFinite(ratingNum) ? Math.max(0, Math.min(5, ratingNum)) : 0,
    };
  }

  async function decodeSinglePaprikaBuffer(
    buf: Buffer,
    fallbackName: string
  ): Promise<UnpackedPaprikaRecipe | null> {
    if (buf.length < 4) return null;
    let jsonBuf = buf;
    // Gzip magic bytes 0x1F 0x8B
    if (buf[0] === 0x1f && buf[1] === 0x8b) {
      jsonBuf = await gunzipBounded(buf, MAX_PAPRIKA_ENTRY_BYTES);
    }
    const text = jsonBuf.toString('utf8').replace(/^\uFEFF/, '').trim();
    if (!text.startsWith('{')) return null;
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizePaprikaJsonObject(parsed as Record<string, unknown>, fallbackName);
  }

  function parseHumanTimeToMinutes(raw: string): number | null {
    const text = raw.trim().toLowerCase();
    if (!text) return null;
    let total = 0;
    let matched = false;
    const hrMatches = text.matchAll(/(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b/g);
    for (const m of hrMatches) {
      total += Math.round(parseFloat(m[1]) * 60);
      matched = true;
    }
    const minMatches = text.matchAll(/(\d+(?:\.\d+)?)\s*(?:minutes?|mins?|m)\b/g);
    for (const m of minMatches) {
      total += Math.round(parseFloat(m[1]));
      matched = true;
    }
    if (!matched) {
      const bare = parseInt(text.replace(/[^\d]/g, ''), 10);
      if (Number.isFinite(bare) && bare >= 0 && bare <= 480) return bare;
      return null;
    }
    return total;
  }

  function buildDeterministicPaprikaFallback(
    entry: UnpackedPaprikaRecipe,
    bookStatus: 'saved' | 'favourite' | 'try_later'
  ) {
    let currentSection = '';
    const ingredients: Array<{
      item: string;
      amount: string;
      section?: string;
      variation: 'all';
      isPlantBased: boolean;
      vegetarianSwap: string;
      veganSwap: string;
      isUkConverted: boolean;
    }> = [];

    const rawLines = entry.ingredients
      .split(/\r?\n/)
      .map((l) => l.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean);

    for (const line of rawLines) {
      if (ingredients.length >= 35) break;
      if ((line.endsWith(':') && line.length <= 60) || (/^for the\s+/i.test(line) && line.length <= 45)) {
        currentSection = line.replace(/:+$/, '').trim();
        continue;
      }
      const amtMatch = line.match(
        /^((?:\d+\s+)?\d+\/\d+|\d+(?:[.,]\d+)?(?:\s*[-–]\s*\d+(?:[.,]\d+)?)?|[½¼¾⅓⅔⅛⅜⅝⅞]+)\s*(kg|g|mg|ml|l|litres?|liters?|tbsp|tsp|tablespoons?|teaspoons?|cups?|oz|lb|lbs|cloves?|cans?|tins?|slices?|pinch(?:es)?|bunch(?:es)?|packs?|packets?)?\b\.?\s*(.+)$/i
      );
      let amount = '';
      let item = line;
      if (amtMatch && amtMatch[3].trim().length > 0) {
        amount = [amtMatch[1], amtMatch[2]].filter(Boolean).join(' ').trim();
        item = amtMatch[3].trim();
      }
      const isMeat = /\b(beef|pork|chicken|turkey|lamb|bacon|ham|sausage|mince|salmon|tuna|cod|prawn|shrimp|fish|anchov|gelatine?|gelatin|duck|steak|chorizo|pepperoni|salami|lard|suet)\b/i.test(
        item
      );
      ingredients.push({
        item: item.slice(0, 120),
        amount: amount.slice(0, 60),
        section: currentSection || undefined,
        variation: 'all',
        isPlantBased: !isMeat,
        vegetarianSwap: isMeat ? 'Vegetarian alternative' : 'Already vegetarian',
        veganSwap: isMeat ? 'Vegetarian alternative' : 'Already vegetarian',
        isUkConverted: false,
      });
    }

    const steps = entry.directions
      .split(/\r?\n+/)
      .map((s) => s.replace(/^\d+[.)]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 30);

    const prep = parseHumanTimeToMinutes(entry.prepTime) ?? 15;
    const cook =
      parseHumanTimeToMinutes(entry.cookTime) ??
      (parseHumanTimeToMinutes(entry.totalTime) !== null
        ? Math.max(0, (parseHumanTimeToMinutes(entry.totalTime) || 0) - prep)
        : 20);
    const servNum = parseInt(entry.servings.replace(/[^\d]/g, ''), 10);

    const noteParts = [
      entry.notes.trim(),
      entry.source && !entry.notes.toLowerCase().includes(entry.source.toLowerCase())
        ? `Source: ${entry.source}`
        : '',
    ].filter(Boolean);
    const combinedNotes = noteParts.join(' — ').slice(0, 400) || undefined;

    const base = sanitizeImportedRecipeResponse(
      {
        title: entry.name,
        summary: entry.description.slice(0, 240),
        prepTimeMinutes: prep,
        cookTimeMinutes: cook,
        servings: Number.isFinite(servNum) && servNum >= 1 ? servNum : 4,
        category: entry.categories[0] || '',
        hasNonUkOrigin: false,
        originalTemperatureNote: '',
        ingredients,
        steps,
        originalSteps: [],
      },
      'ocr',
      entry.sourceUrl,
      {
        bookStatus,
        rating:
          typeof entry.rating === 'number' &&
          Number.isFinite(entry.rating) &&
          Math.round(entry.rating) >= 1 &&
          Math.round(entry.rating) <= 5
            ? Math.round(entry.rating)
            : undefined,
        notes: combinedNotes,
      }
    );

    return {
      ...base,
      source: entry.sourceUrl ? ('url' as const) : ('custom' as const),
      photoUrl: entry.imageUrl,
    };
  }

  app.post('/api/recipes/paprika/unpack', async (req, res) => {
    const rawBase64 = String(req.body?.fileBase64 || '').trim();
    const fileName = String(req.body?.fileName || 'export.paprikarecipe').trim().slice(0, 180);

    if (!rawBase64) {
      res.status(400).json({ error: 'Please select a .paprikarecipe or .paprikarecipes file.' });
      return;
    }

    const parsedData = parseBase64DataInput(rawBase64, '');
    if (!parsedData.base64Data || parsedData.base64Data.length > 26_000_000) {
      res.status(413).json({
        error: 'That Paprika file is too large (max ~19 MB). Try exporting a smaller category batch from Paprika.',
      });
      return;
    }

    try {
      const buf = Buffer.from(parsedData.base64Data, 'base64');
      if (buf.length < 4) {
        res.status(400).json({ error: 'That Paprika file looks empty or unreadable.' });
        return;
      }

      const recipes: UnpackedPaprikaRecipe[] = [];
      let truncated = false;

      // ZIP archive magic bytes: PK\x03\x04 (.paprikarecipes)
      const isZip = buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04;
      if (isZip) {
        const zipEntries = await extractZipEntriesBounded(buf);
        if (zipEntries.length >= MAX_PAPRIKA_ENTRIES) {
          truncated = true;
        }
        for (const zEntry of zipEntries) {
          const baseName = zEntry.name.split('/').pop() || zEntry.name;
          if (!/\.paprikarecipe$/i.test(baseName) && !/\.json$/i.test(baseName)) {
            continue;
          }
          try {
            const decoded = await decodeSinglePaprikaBuffer(zEntry.data, baseName);
            if (decoded) recipes.push(decoded);
          } catch {
            // Skip malformed individual archive entry so valid recipes still unpack
          }
        }
      } else {
        const single = await decodeSinglePaprikaBuffer(buf, fileName);
        if (single) recipes.push(single);
      }

      if (recipes.length === 0) {
        res.status(422).json({
          error:
            'No readable recipes were found in that file. Make sure it is a valid .paprikarecipe or .paprikarecipes export.',
        });
        return;
      }

      res.json({
        recipes,
        truncated,
        maxPerImport: MAX_PAPRIKA_ENTRIES,
      });
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'Failed to unpack Paprika file';
      console.error('[paprika/unpack] error:', detail);
      res.status(422).json({
        error: 'Could not read that Paprika file. Please make sure it is an unmodified .paprikarecipe or .paprikarecipes export.',
        detail,
      });
    }
  });

  app.post('/api/recipes/paprika/convert', async (req, res) => {
    const rawEntry =
      req.body?.entry && typeof req.body.entry === 'object'
        ? (req.body.entry as Record<string, unknown>)
        : null;
    if (!rawEntry) {
      res.status(400).json({ error: 'Missing Paprika recipe data.' });
      return;
    }

    const entry = normalizePaprikaJsonObject(
      {
        name: rawEntry.name,
        description: rawEntry.description,
        ingredients: rawEntry.ingredients,
        directions: rawEntry.directions,
        notes: rawEntry.notes,
        prep_time: rawEntry.prepTime,
        cook_time: rawEntry.cookTime,
        total_time: rawEntry.totalTime,
        servings: rawEntry.servings,
        categories: rawEntry.categories,
        source: rawEntry.source,
        source_url: rawEntry.sourceUrl,
        image_url: rawEntry.imageUrl,
        on_favorites: rawEntry.onFavorites,
        rating: rawEntry.rating,
      },
      'Imported Paprika Recipe'
    );

    if (!entry) {
      res.status(422).json({ error: 'That Paprika recipe has no readable ingredients or directions.' });
      return;
    }

    const defaultStatus: 'saved' | 'favourite' | 'try_later' =
      req.body?.defaultBookStatus === 'favourite'
        ? 'favourite'
        : req.body?.defaultBookStatus === 'try_later'
          ? 'try_later'
          : 'saved';
    const targetBookStatus: 'saved' | 'favourite' | 'try_later' = entry.onFavorites
      ? 'favourite'
      : defaultStatus;
    const importedRating =
      typeof entry.rating === 'number' &&
      Number.isFinite(entry.rating) &&
      Math.round(entry.rating) >= 1 &&
      Math.round(entry.rating) <= 5
        ? Math.round(entry.rating)
        : undefined;

    const noteParts = [
      entry.notes.trim(),
      entry.source && !entry.notes.toLowerCase().includes(entry.source.toLowerCase())
        ? `Source: ${entry.source}`
        : '',
    ].filter(Boolean);
    const combinedNotes = noteParts.join(' — ').slice(0, 400) || undefined;

    const triggers = parseTriggerInputs(req.body?.triggers);
    const ai = getGeminiClient();

    if (ai) {
      try {
        const prompt = `Convert and structure this Paprika recipe export for a UK kitchen without inventing any ingredients or steps.

TITLE: ${entry.name}
DESCRIPTION: ${entry.description || '(none)'}
CATEGORIES HINT: ${entry.categories.join(', ') || '(none)'}
PREP TIME: ${entry.prepTime || '(not specified)'}
COOK TIME: ${entry.cookTime || '(not specified)'}
TOTAL TIME: ${entry.totalTime || '(not specified)'}
SERVINGS: ${entry.servings || '(not specified)'}

INGREDIENTS:
${entry.ingredients}

DIRECTIONS:
${entry.directions}

${entry.notes ? `NOTES:\n${entry.notes.slice(0, 1200)}\n` : ''}
${buildUkConversionInstruction(triggers)}`;

        const response = await generateImportedRecipeWithFallback(
          ai,
          prompt,
          'You are a precise recipe importer and UK culinary converter. Preserve every ingredient, quantity, sub-heading, preparation note, and direction from the Paprika export faithfully, converting US/non-UK measurements and ingredient names to UK equivalents and suggesting allergen-safe vegetarian swaps.',
          { primaryTimeoutMs: 32_000, fallbackTimeoutMs: 24_000 }
        );

        const parsed = parseGeminiJsonSafe(response.text);
        const sanitized = sanitizeImportedRecipeResponse(
          parsed,
          entry.sourceUrl ? 'url' : 'ocr',
          entry.sourceUrl,
          { bookStatus: targetBookStatus, rating: importedRating, notes: combinedNotes }
        );

        if (sanitized.ingredients.length > 0 || sanitized.steps.length > 0) {
          res.json({
            recipe: {
              ...sanitized,
              title: sanitized.title && !/^imported recipe$/i.test(sanitized.title)
                ? sanitized.title
                : entry.name,
              source: entry.sourceUrl ? ('url' as const) : ('custom' as const),
              photoUrl: entry.imageUrl,
            },
            usedAi: true,
          });
          return;
        }
      } catch (aiErr) {
        console.warn(
          `[paprika/convert] AI failed for "${entry.name}", using local fallback:`,
          aiErr instanceof Error ? aiErr.message : aiErr
        );
      }
    }

    // Automatic deterministic fallback so no recipe in a batch is ever lost
    const fallback = buildDeterministicPaprikaFallback(entry, targetBookStatus);
    res.json({
      recipe: fallback,
      usedAi: false,
    });
  });

  // ============================================================================
  // GEMINI VISION: FAST BACK-OF-PACK INGREDIENT LABEL OCR
  // ============================================================================
  app.post('/api/ocr-ingredients', async (req, res) => {
    const rawBase64 = String(req.body?.imageBase64 || '').trim();
    const rawMime = String(req.body?.mimeType || 'image/jpeg').trim();

    if (!rawBase64) {
      res.status(400).json({ error: 'Please select or capture a photo of the ingredients label.' });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Label photo reader is unavailable right now.',
      });
      return;
    }

    const parsedOcr = parseBase64DataInput(rawBase64, rawMime);
    const mimeType = parsedOcr.mimeType || 'image/jpeg';
    const base64Data = parsedOcr.base64Data;

    if (!base64Data || Buffer.from(base64Data, 'base64').length < 16) {
      res.status(400).json({ error: 'The selected image file looks empty. Please retake or choose another photo.' });
      return;
    }

    if (base64Data.length > 6_000_000) {
      res.status(413).json({
        error: 'The selected image is too large to process. Please try a closer photo of the ingredients panel.',
      });
      return;
    }

    const ocrSchema = {
      type: Type.OBJECT,
      properties: {
        barcode: { type: Type.STRING },
        productName: { type: Type.STRING },
        brand: { type: Type.STRING },
        quantity: { type: Type.STRING },
        categories: { type: Type.STRING },
        ingredientsText: { type: Type.STRING },
        tracesText: { type: Type.STRING },
        nutritionBasis: { type: Type.STRING },
        servingSize: { type: Type.STRING },
        energyKcal: { type: Type.NUMBER },
        energyKj: { type: Type.NUMBER },
        fat: { type: Type.NUMBER },
        saturatedFat: { type: Type.NUMBER },
        carbohydrates: { type: Type.NUMBER },
        sugars: { type: Type.NUMBER },
        fibre: { type: Type.NUMBER },
        protein: { type: Type.NUMBER },
        salt: { type: Type.NUMBER },
      },
      required: ['productName', 'brand', 'ingredientsText', 'tracesText'],
    };

    const contents = {
      parts: [
        {
          inlineData: {
            mimeType,
            data: base64Data,
          },
        },
        {
          text: 'Transcribe ONLY text and numbers visibly printed on this food, skincare/cosmetic (INCI), oral-care, or medicine/supplement packaging: barcode (digits only if printed below bars), productName, brand, quantity (pack weight/volume e.g. "200g", "75ml", "500ml"), categories (short category e.g. "Biscuits", "Toothpaste", "Moisturiser", "Vitamins"), ingredientsText (keep brackets, %, INCI names, sub-ingredients), tracesText (May contain / allergy advice), and per-100g/ml nutrition metrics ONLY if a food/drink nutrition table is shown (nutritionBasis "100g" or "100ml", servingSize, energyKcal, energyKj, fat, saturatedFat, carbohydrates, sugars, fibre, protein, salt — omit nutrition fields on cosmetics, toiletries, and non-food items or if not clearly shown). Never guess or invent text; return "" for missing strings.',
        },
      ],
    };

    const runOcr = (model: string, thinkingLevel: ThinkingLevel, timeoutMs: number) =>
      withTimeoutPromise(
        ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction:
              'Fast verbatim packaging OCR for food, cosmetic/skincare INCI, oral-care, and supplement labels. Extract visible metadata, barcode digits, ingredients, and food nutrition strictly from visible pixels.',
            thinkingConfig: { thinkingLevel },
            responseMimeType: 'application/json',
            responseSchema: ocrSchema,
          },
        }),
        timeoutMs,
        model
      );

    try {
      let response;
      const t0 = Date.now();
      try {
        response = await runOcr('gemini-3.1-flash-lite', ThinkingLevel.MINIMAL, 20_000);
      } catch (primaryErr) {
        if (isGeminiCreditsOrBillingError(primaryErr)) {
          throw primaryErr;
        }
        console.warn(
          `OCR primary model failed after ${Date.now() - t0}ms:`,
          primaryErr instanceof Error ? primaryErr.message : primaryErr
        );
        response = await runOcr('gemini-4-hydrogen', ThinkingLevel.LOW, 28_000);
      }

      const parsed = parseGeminiJsonSafe(response.text);
      const toOcrNum = (v: unknown): number | null => {
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 10000) return null;
        return Math.round(v * 100) / 100;
      };

      const per100: NormalizedNutritionMetrics = {
        energyKcal: toOcrNum(parsed.energyKcal),
        energyKj: toOcrNum(parsed.energyKj),
        fat: toOcrNum(parsed.fat),
        saturatedFat: toOcrNum(parsed.saturatedFat),
        carbohydrates: toOcrNum(parsed.carbohydrates),
        sugars: toOcrNum(parsed.sugars),
        fibre: toOcrNum(parsed.fibre),
        protein: toOcrNum(parsed.protein),
        salt: toOcrNum(parsed.salt),
      };
      const hasAnyNutrition = Object.values(per100).some((n) => n !== null);
      const rawBasis = String(parsed.nutritionBasis || '').toLowerCase();
      const rawQty = String(parsed.quantity || '').trim().slice(0, 60);
      const basis: '100g' | '100ml' =
        rawBasis.includes('ml') || /\b\d+(\.\d+)?\s?(ml|l)\b/i.test(rawQty) ? '100ml' : '100g';
      const cleanBarcode = String(parsed.barcode || '').replace(/[^0-9]/g, '');

      res.json({
        barcode: cleanBarcode.length >= 7 && cleanBarcode.length <= 14 ? cleanBarcode : '',
        productName: String(parsed.productName || '').trim(),
        brand: String(parsed.brand || '').trim(),
        quantity: rawQty,
        categories: String(parsed.categories || '').trim().slice(0, 120),
        ingredientsText: String(parsed.ingredientsText || '').trim(),
        tracesText: String(parsed.tracesText || '').trim(),
        nutrition: hasAnyNutrition
          ? ({
              basis,
              servingSize: String(parsed.servingSize || '').trim().slice(0, 60),
              per100,
              perServing: null,
            } satisfies NormalizedProductNutrition)
          : null,
      });
    } catch (err) {
      const classified = classifyGeminiOcrError(err, 'label');
      console.error(`[ocr-ingredients] error (${classified.status}):`, classified.detail);
      res.status(classified.status).json({
        error: classified.error,
        detail: classified.detail,
      });
    }
  });

  // ============================================================================
  // OPEN FOOD FACTS: VERIFY ACCOUNT CREDENTIALS & SUBMIT FULL PRODUCT + PHOTOS
  // ============================================================================
  app.post('/api/openfoodfacts/verify', async (req, res) => {
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '').trim();

    if (!username || !password) {
      res.status(400).json({
        ok: false,
        error: 'Enter both your Open Food Facts username and password.',
      });
      return;
    }

    try {
      const params = new URLSearchParams();
      params.set('user_id', username);
      params.set('password', password);
      params.set('.submit', 'Sign-in');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      const offRes = await fetch('https://world.openfoodfacts.org/cgi/session.pl', {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
        redirect: 'manual',
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (offRes.status === 401 || offRes.status === 403) {
        res.status(401).json({
          ok: false,
          error: 'Incorrect Open Food Facts username or password.',
        });
        return;
      }

      const bodyText = await offRes.text();
      const lowerBody = bodyText.toLowerCase();
      if (
        lowerBody.includes('incorrect user name or password') ||
        lowerBody.includes('<title>error</title>')
      ) {
        res.status(401).json({
          ok: false,
          error: 'Incorrect Open Food Facts username or password.',
        });
        return;
      }

      res.json({
        ok: true,
        username,
        verifiedAt: new Date().toISOString(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Verification failed';
      res.status(502).json({
        ok: false,
        error: 'Could not reach Open Food Facts right now. Please try again.',
        detail: message,
      });
    }
  });

  app.post('/api/openfoodfacts/submit', async (req, res) => {
    const cleanBarcode = String(req.body?.barcode || '').replace(/[^0-9]/g, '');
    const productName = String(req.body?.productName || '').trim().slice(0, 180);
    const brand = String(req.body?.brand || '').trim().slice(0, 120);
    const quantity = String(req.body?.quantity || '').trim().slice(0, 60);
    const categories = String(req.body?.categories || '').trim().slice(0, 200);
    const ingredientsText = String(req.body?.ingredientsText || '').trim().slice(0, 4000);
    const tracesText = String(req.body?.tracesText || '').trim().slice(0, 500);
    const offUsername = String(req.body?.offUsername || '').trim();
    const offPassword = String(req.body?.offPassword || '').trim();
    const rawNutrition =
      req.body?.nutrition && typeof req.body.nutrition === 'object' ? req.body.nutrition : null;
    const rawPhotos =
      req.body?.photos && typeof req.body.photos === 'object'
        ? (req.body.photos as Record<string, unknown>)
        : null;

    if (cleanBarcode.length < 7 || cleanBarcode.length > 14) {
      res.status(400).json({
        ok: false,
        error: 'A valid 7–14 digit barcode is required to submit to Open Food Facts.',
      });
      return;
    }

    if (!productName && ingredientsText.length < 3) {
      res.status(400).json({
        ok: false,
        error: 'Product name or ingredients are required before submitting to Open Food Facts.',
      });
      return;
    }

    const requestedDb = String(req.body?.database || '').trim();
    const targetDb: OpenFactsDatabase =
      requestedDb === 'openbeautyfacts' || requestedDb === 'openproductsfacts'
        ? requestedDb
        : /\b(toiletries|skincare|skin care|cosmetic|toothpaste|lip balm|oral care|shampoo|conditioner|moisturis|lotion|deodorant|soap|mouthwash)\b/i.test(
              `${productName} ${categories}`
            )
          ? 'openbeautyfacts'
          : /\b(medicines|vitamins|supplements|paracetamol|ibuprofen)\b/i.test(
                `${productName} ${categories}`
              )
            ? 'openproductsfacts'
            : 'openfoodfacts';
    const submitHost = getOpenFactsHost(targetDb, { writeHost: true });
    const dbDisplayName =
      targetDb === 'openbeautyfacts'
        ? 'Open Beauty Facts'
        : targetDb === 'openproductsfacts'
          ? 'Open Products Facts'
          : 'Open Food Facts';

    const productUrl = `https://${submitHost}/product/${encodeURIComponent(cleanBarcode)}`;
    const editUrl = `https://${submitHost}/cgi/product.pl?type=edit&code=${encodeURIComponent(cleanBarcode)}`;

    const params = new URLSearchParams();
    params.set('code', cleanBarcode);
    if (productName) params.set('product_name', productName);
    if (brand) params.set('brands', brand);
    if (quantity) params.set('quantity', quantity);
    if (categories) params.set('categories', categories);
    if (ingredientsText) {
      params.set('ingredients_text', ingredientsText);
      params.set('ingredients_text_en', ingredientsText);
    }
    if (tracesText) params.set('traces', tracesText);

    if (rawNutrition) {
      const basis = rawNutrition.basis === '100ml' ? '100ml' : '100g';
      params.set('nutrition_data_per', basis);
      const servingSize = String(rawNutrition.servingSize || '').trim().slice(0, 60);
      if (servingSize) params.set('serving_size', servingSize);

      const per100 =
        rawNutrition.per100 && typeof rawNutrition.per100 === 'object'
          ? (rawNutrition.per100 as Record<string, unknown>)
          : null;
      if (per100) {
        const nutrimentMap: Array<[string, string, string]> = [
          ['energyKcal', 'energy-kcal', 'kcal'],
          ['energyKj', 'energy', 'kJ'],
          ['fat', 'fat', 'g'],
          ['saturatedFat', 'saturated-fat', 'g'],
          ['carbohydrates', 'carbohydrates', 'g'],
          ['sugars', 'sugars', 'g'],
          ['fibre', 'fiber', 'g'],
          ['protein', 'proteins', 'g'],
          ['salt', 'salt', 'g'],
        ];
        for (const [key, offKey, unit] of nutrimentMap) {
          const val = per100[key];
          if (typeof val === 'number' && Number.isFinite(val) && val >= 0) {
            params.set(`nutriment_${offKey}`, String(val));
            params.set(`nutriment_${offKey}_unit`, unit);
          }
        }
      }
    }

    params.set('lc', 'en');
    params.set('app_name', 'CinnaNone');
    params.set('app_version', '1.0');
    params.set('comment', 'Submitted via CinnaNone');
    if (offUsername && offPassword) {
      params.set('user_id', offUsername);
      params.set('password', offPassword);
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14000);
      const offRes = await fetch(`https://${submitHost}/cgi/product_jqm2.pl`, {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: params.toString(),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const rawText = await offRes.text();
      let parsed: { status?: number; status_verbose?: string } | null = null;
      try {
        parsed = JSON.parse(rawText) as { status?: number; status_verbose?: string };
      } catch {
        parsed = null;
      }

      if (!parsed || parsed.status !== 1) {
        const needsLogin =
          !offUsername ||
          rawText.toLowerCase().includes('login') ||
          rawText.toLowerCase().includes('password');
        res.status(needsLogin ? 401 : 400).json({
          ok: false,
          requiresAccount: needsLogin,
          error: needsLogin
            ? `${dbDisplayName} requires your free Open Food Facts account username & password to submit products. Sign in via Profile first.`
            : parsed?.status_verbose || `${dbDisplayName} did not accept the product submission.`,
          openFoodFactsUrl: editUrl,
        });
        return;
      }

      const uploadedPhotos: string[] = [];
      if (rawPhotos && offUsername && offPassword) {
        const slotMap: Array<[string, string]> = [
          ['front', 'front_en'],
          ['ingredients', 'ingredients_en'],
          ['nutrition', 'nutrition_en'],
        ];
        await Promise.all(
          slotMap.map(async ([slotKey, imageField]) => {
            const rawVal = typeof rawPhotos[slotKey] === 'string' ? rawPhotos[slotKey].trim() : '';
            if (!rawVal) return;
            const parsedImg = parseBase64DataInput(rawVal, 'image/jpeg');
            if (!parsedImg.base64Data) return;
            const buf = Buffer.from(parsedImg.base64Data, 'base64');
            if (buf.length < 32 || buf.length > 6_000_000) return;

            const form = new FormData();
            form.set('code', cleanBarcode);
            form.set('user_id', offUsername);
            form.set('password', offPassword);
            form.set('imagefield', imageField);
            const ext = parsedImg.mimeType.includes('png') ? 'png' : 'jpg';
            const blob = new Blob([buf], { type: parsedImg.mimeType || 'image/jpeg' });
            form.set(`imgupload_${imageField}`, blob, `${imageField}.${ext}`);

            const imgController = new AbortController();
            const imgTimer = setTimeout(() => imgController.abort(), 14000);
            try {
              const imgRes = await fetch(
                `https://${submitHost}/cgi/product_image_upload.pl`,
                {
                  method: 'POST',
                  headers: { 'User-Agent': USER_AGENT },
                  body: form,
                  signal: imgController.signal,
                }
              );
              if (imgRes.ok) {
                const imgJson = (await imgRes.json().catch(() => null)) as
                  | { status?: string }
                  | null;
                if (!imgJson || imgJson.status !== 'status not ok') {
                  uploadedPhotos.push(slotKey);
                }
              }
            } catch {
              // Ignore individual image upload timeout while product data succeeded
            } finally {
              clearTimeout(imgTimer);
            }
          })
        );
      }

      productCache.delete(cleanBarcode);

      res.json({
        ok: true,
        message:
          uploadedPhotos.length > 0
            ? `Submitted product & ${uploadedPhotos.length} photo(s) to ${dbDisplayName}!`
            : `Submitted to ${dbDisplayName}!`,
        uploadedPhotos,
        openFoodFactsUrl: productUrl,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Submission failed';
      res.status(502).json({
        ok: false,
        error: `Could not reach ${dbDisplayName} right now. Saved locally to your database instead.`,
        detail: message,
        openFoodFactsUrl: editUrl,
      });
    }
  });

  // ============================================================================
  // OPENSTREETMAP (NOMINATIM + OVERPASS API): NEARBY GROCERY SHOPS
  // ============================================================================
  const OSM_SHOP_LABELS: Record<string, string> = {
    supermarket: 'Supermarket',
    convenience: 'Convenience Store',
    greengrocer: 'Greengrocer',
    bakery: 'Bakery',
    health_food: 'Health Food Shop',
    deli: 'Delicatessen',
    farm: 'Farm Shop',
    general: 'General Store',
    wholesale: 'Wholesale Store',
    butcher: 'Butcher',
    cheese: 'Cheese Shop',
    confectionery: 'Confectionery',
    dairy: 'Dairy Shop',
    seafood: 'Fishmonger',
    department_store: 'Department Store',
  };

  app.post('/api/nearby-shops', async (req, res) => {
    let latitude = typeof req.body?.latitude === 'number' ? req.body.latitude : NaN;
    let longitude = typeof req.body?.longitude === 'number' ? req.body.longitude : NaN;
    const locationQuery = String(req.body?.locationQuery || '').trim();
    const rawRadius = Number(req.body?.radiusMeters ?? 2000);
    const radiusMeters = Math.min(Math.max(Number.isFinite(rawRadius) ? rawRadius : 2000, 250), 25000);
    let centerLabel = 'Current location';

    const cacheKey =
      Number.isFinite(latitude) && Number.isFinite(longitude)
        ? `geo:${latitude.toFixed(3)},${longitude.toFixed(3)}:${radiusMeters}`
        : `q:${locationQuery.toLowerCase()}:${radiusMeters}`;

    const cached = nearbyShopsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      // Geocode postcode / town via OpenStreetMap Nominatim with postcodes.io fallback
      if ((!Number.isFinite(latitude) || !Number.isFinite(longitude)) && locationQuery.length >= 2) {
        let nomErrorStatus: number | null = null;
        const nomUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          locationQuery
        )}&format=jsonv2&limit=1&addressdetails=1`;
        const nomController = new AbortController();
        const nomTimer = setTimeout(() => nomController.abort(), 5500);
        try {
          const nomRes = await fetch(nomUrl, {
            headers: {
              'User-Agent': USER_AGENT,
              'Accept-Language': 'en-GB,en;q=0.9',
              Accept: 'application/json',
            },
            signal: nomController.signal,
          });
          if (nomRes.ok) {
            const nomResults = (await nomRes.json()) as Array<{
              lat?: string;
              lon?: string;
              display_name?: string;
              name?: string;
            }>;
            const first = Array.isArray(nomResults) ? nomResults[0] : undefined;
            const parsedLat = first?.lat ? Number(first.lat) : NaN;
            const parsedLon = first?.lon ? Number(first.lon) : NaN;
            if (first && Number.isFinite(parsedLat) && Number.isFinite(parsedLon)) {
              latitude = parsedLat;
              longitude = parsedLon;
              centerLabel =
                first.name ||
                first.display_name?.split(',').slice(0, 2).join(', ').trim() ||
                locationQuery;
            }
          } else {
            nomErrorStatus = nomRes.status;
          }
        } catch {
          nomErrorStatus = 504;
        } finally {
          clearTimeout(nomTimer);
        }

        // UK postcode / place fallback via api.postcodes.io if Nominatim returned nothing or failed
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          const compactUkPostcode = locationQuery.replace(/\s+/g, '').toUpperCase();
          const looksLikePostcode = /^[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}$/.test(compactUkPostcode);
          const pcCtrl = new AbortController();
          const pcTimer = setTimeout(() => pcCtrl.abort(), 4500);
          try {
            if (looksLikePostcode) {
              const pcRes = await fetch(
                `https://api.postcodes.io/postcodes/${encodeURIComponent(compactUkPostcode)}`,
                { signal: pcCtrl.signal }
              );
              if (pcRes.ok) {
                const pcJson = (await pcRes.json()) as {
                  result?: { latitude?: number; longitude?: number; admin_district?: string; postcode?: string };
                };
                if (
                  typeof pcJson.result?.latitude === 'number' &&
                  typeof pcJson.result?.longitude === 'number'
                ) {
                  latitude = pcJson.result.latitude;
                  longitude = pcJson.result.longitude;
                  centerLabel = pcJson.result.admin_district
                    ? `${pcJson.result.postcode || locationQuery}, ${pcJson.result.admin_district}`
                    : pcJson.result.postcode || locationQuery;
                }
              }
            } else {
              const placeRes = await fetch(
                `https://api.postcodes.io/places?q=${encodeURIComponent(locationQuery)}&limit=10`,
                { signal: pcCtrl.signal }
              );
              if (placeRes.ok) {
                const placeJson = (await placeRes.json()) as {
                  result?: Array<{
                    name_1?: string;
                    local_type?: string;
                    county_unitary?: string;
                    latitude?: number;
                    longitude?: number;
                  }>;
                };
                const places = Array.isArray(placeJson.result) ? placeJson.result : [];
                const preferred =
                  places.find(
                    (p) =>
                      typeof p.latitude === 'number' &&
                      typeof p.longitude === 'number' &&
                      ['City', 'Town', 'Suburban Area'].includes(p.local_type || '')
                  ) ||
                  places.find(
                    (p) => typeof p.latitude === 'number' && typeof p.longitude === 'number'
                  );
                if (
                  preferred &&
                  typeof preferred.latitude === 'number' &&
                  typeof preferred.longitude === 'number'
                ) {
                  latitude = preferred.latitude;
                  longitude = preferred.longitude;
                  centerLabel = preferred.county_unitary
                    ? `${preferred.name_1 || locationQuery}, ${preferred.county_unitary}`
                    : preferred.name_1 || locationQuery;
                }
              }
            }
          } catch {
            // Fall through to status checks below
          } finally {
            clearTimeout(pcTimer);
          }

          if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            if (nomErrorStatus) {
              res.status(502).json({ error: 'Could not look up that postcode or area right now.' });
              return;
            }
            res.status(404).json({
              error: `Could not locate "${locationQuery}". Try a town name or postcode.`,
            });
            return;
          }
        }
      }

      if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        res.status(400).json({
          error: 'Location coordinates or a town/postcode are required.',
        });
        return;
      }

      const overpassQuery = `[out:json][timeout:6];(node["shop"~"^(supermarket|convenience|greengrocer|bakery|health_food|deli|farm|general|wholesale|department_store)$"](around:${radiusMeters},${latitude},${longitude});way["shop"~"^(supermarket|convenience|greengrocer|bakery|health_food|deli|farm|general|wholesale|department_store)$"](around:${radiusMeters},${latitude},${longitude}););out center qt 35;`;
      const overpassEndpoints = [
        'https://overpass.kumi.systems/api/interpreter',
        'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
        'https://overpass-api.de/api/interpreter',
      ];

      interface OsmElement {
        type?: string;
        id?: number;
        lat?: number;
        lon?: number;
        center?: { lat?: number; lon?: number };
        tags?: Record<string, string>;
      }

      const fetchOverpassMirror = async (endpoint: string): Promise<OsmElement[]> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        try {
          const ovRes = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'User-Agent': USER_AGENT,
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json, */*',
            },
            body: `data=${encodeURIComponent(overpassQuery)}`,
            signal: controller.signal,
          });
          if (!ovRes.ok) {
            throw new Error(`Overpass HTTP ${ovRes.status}`);
          }
          const data = (await ovRes.json()) as { elements?: OsmElement[] };
          return Array.isArray(data.elements) ? data.elements : [];
        } finally {
          clearTimeout(timer);
        }
      };

      let elements: OsmElement[] | null = null;
      let lastOverpassError = '';

      try {
        // Race the primary healthy mirrors in parallel, then fall back to main server if needed
        elements = await Promise.any(overpassEndpoints.slice(0, 2).map(fetchOverpassMirror));
      } catch (primaryErr) {
        lastOverpassError =
          primaryErr instanceof AggregateError && primaryErr.errors.length > 0
            ? String((primaryErr.errors[0] as Error)?.message || 'Overpass mirrors unavailable')
            : primaryErr instanceof Error
              ? primaryErr.message
              : 'Overpass timeout';
        try {
          elements = await fetchOverpassMirror(overpassEndpoints[2]);
        } catch (fallbackErr) {
          lastOverpassError =
            fallbackErr instanceof Error ? fallbackErr.message : lastOverpassError;
        }
      }

      // Single-request OpenStreetMap Nominatim bounded viewbox fallback if all Overpass mirrors fail
      if (elements === null) {
        const latDelta = radiusMeters / 111320;
        const cosLat = Math.max(0.2, Math.cos((latitude * Math.PI) / 180));
        const lonDelta = radiusMeters / (111320 * cosLat);
        const viewbox = `${(longitude - lonDelta).toFixed(5)},${(latitude + latDelta).toFixed(5)},${(longitude + lonDelta).toFixed(5)},${(latitude - latDelta).toFixed(5)}`;

        const nomFallbackElements: OsmElement[] = [];
        let nomSucceeded = false;

        const nomSearchUrl = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
          'supermarket'
        )}&format=jsonv2&limit=25&addressdetails=1&viewbox=${viewbox}&bounded=1`;
        const nomCtrl = new AbortController();
        const nomTmr = setTimeout(() => nomCtrl.abort(), 5000);
        try {
          const r = await fetch(nomSearchUrl, {
            headers: {
              'User-Agent': USER_AGENT,
              'Accept-Language': 'en-GB,en;q=0.9',
              Accept: 'application/json',
            },
            signal: nomCtrl.signal,
          });
          if (r.ok) {
            nomSucceeded = true;
            const rows = (await r.json()) as Array<{
              osm_type?: string;
              osm_id?: number;
              lat?: string;
              lon?: string;
              category?: string;
              type?: string;
              name?: string;
              display_name?: string;
              address?: Record<string, string>;
            }>;
            if (Array.isArray(rows)) {
              for (const row of rows) {
                if (row.category && row.category !== 'shop') continue;
                const pLat = row.lat ? Number(row.lat) : NaN;
                const pLon = row.lon ? Number(row.lon) : NaN;
                if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) continue;
                const addr = row.address || {};
                nomFallbackElements.push({
                  type: row.osm_type || 'node',
                  id: row.osm_id,
                  lat: pLat,
                  lon: pLon,
                  tags: {
                    name: row.name || addr.shop || '',
                    shop: (row.type || 'supermarket').toLowerCase(),
                    'addr:housenumber': addr.house_number || '',
                    'addr:street': addr.road || '',
                    'addr:suburb': addr.suburb || '',
                    'addr:city': addr.city || addr.town || addr.village || '',
                    'addr:postcode': addr.postcode || '',
                  },
                });
              }
            }
          }
        } catch {
          // Ignore fallback timeout
        } finally {
          clearTimeout(nomTmr);
        }

        if (nomSucceeded) {
          elements = nomFallbackElements;
        }
      }

      if (elements === null) {
        res.status(502).json({
          error: 'Could not reach OpenStreetMap shop directory right now. Please try again.',
          detail: lastOverpassError,
        });
        return;
      }

      const seenIds = new Set<string>();
      const shops = elements
        .map((el) => {
          const tags = el.tags || {};
          const rawName = (tags.name || tags.brand || tags.operator || '').trim();
          const shopKind = (tags.shop || 'shop').toLowerCase();
          const name = rawName || OSM_SHOP_LABELS[shopKind] || 'Food Shop';
          const pLat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
          const pLng = typeof el.lon === 'number' ? el.lon : el.center?.lon;
          if (typeof pLat !== 'number' || typeof pLng !== 'number') return null;

          const distanceMeters = haversineMeters(latitude, longitude, pLat, pLng);
          if (distanceMeters > radiusMeters * 1.15) return null;

          const dedupeKey = `${name.toLowerCase()}@${pLat.toFixed(4)},${pLng.toFixed(4)}`;
          if (seenIds.has(dedupeKey)) return null;
          seenIds.add(dedupeKey);

          const streetLine = [tags['addr:housenumber'], tags['addr:street']]
            .filter(Boolean)
            .join(' ')
            .trim();
          const address = [
            streetLine,
            tags['addr:suburb'],
            tags['addr:city'] || tags['addr:town'] || tags['addr:village'],
            tags['addr:postcode'],
          ]
            .filter(Boolean)
            .join(', ');

          return {
            placeId: `osm_${el.type || 'node'}_${el.id || dedupeKey}`,
            name,
            address,
            primaryTypeLabel: OSM_SHOP_LABELS[shopKind] || 'Food Shop',
            distanceMeters,
            googleMapsUri: `https://www.openstreetmap.org/?mlat=${pLat}&mlon=${pLng}#map=18/${pLat}/${pLng}`,
            storeSlug: matchStoreSlug(`${name} ${tags.brand || ''} ${tags.operator || ''}`),
          };
        })
        .filter((s): s is NonNullable<typeof s> => Boolean(s))
        .sort((a, b) => a.distanceMeters - b.distanceMeters)
        .slice(0, 25);

      const responsePayload = {
        centerLabel,
        radiusMeters,
        shops,
      };

      setBoundedCache(nearbyShopsCache, cacheKey, {
        expiresAt: Date.now() + NEARBY_SHOPS_CACHE_TTL_MS,
        data: responsePayload,
      });

      res.json(responsePayload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Nearby shop lookup failed';
      res.status(502).json({
        error: 'Could not look up nearby shops right now.',
        detail: message,
      });
    }
  });

  // ============================================================================
  // OPEN FOOD FACTS: FETCH STORE CATALOGUE PRODUCTS FOR OFFLINE INDEXEDDB CACHE
  // ============================================================================
  const STORE_SEARCH_QUERIES: Record<string, string> = {
    asda: 'stores:"Asda"',
    tesco: 'stores:"Tesco"',
    sainsburys: '(stores:"Sainsbury\'s" OR stores:"Sainsburys")',
    'sainsbury-s': '(stores:"Sainsbury\'s" OR stores:"Sainsburys")',
    morrisons: 'stores:"Morrisons"',
    aldi: 'stores:"Aldi"',
    lidl: 'stores:"Lidl"',
    waitrose: 'stores:"Waitrose"',
    'marks-spencer': '(stores:"Marks & Spencer" OR stores:"M&S")',
    'co-op': '(stores:"Co-op" OR stores:"Coop")',
    iceland: 'stores:"Iceland"',
    'holland-barrett': '(stores:"Holland & Barrett" OR stores:"Holland and Barrett")',
    spar: 'stores:"Spar"',
    londis: 'stores:"Londis"',
    budgens: 'stores:"Budgens"',
    costcutter: 'stores:"Costcutter"',
    farmfoods: 'stores:"Farmfoods"',
    'heron-foods': 'stores:"Heron Foods"',
    'whole-foods-market': 'stores:"Whole Foods"',
    'planet-organic': 'stores:"Planet Organic"',
    boots: 'stores:"Boots"',
    superdrug: 'stores:"Superdrug"',
    'b-m': '(stores:"B&M" OR stores:"B & M")',
    'home-bargains': 'stores:"Home Bargains"',
    poundland: 'stores:"Poundland"',
    premier: 'stores:"Premier"',
    nisa: 'stores:"Nisa"',
    'one-stop': 'stores:"One Stop"',
  };

  const NON_UK_STORE_SLUGS = new Set(['trader-joe-s', 'walmart', 'target', 'carrefour']);

  function buildStoreQuery(slug: string): string {
    const base =
      STORE_SEARCH_QUERIES[slug] ||
      `stores:"${slug.replace(/-/g, ' ').replace(/"/g, '').trim()}"`;
    if (NON_UK_STORE_SLUGS.has(slug)) {
      return base;
    }
    return `${base} AND countries_tags:"en:united-kingdom"`;
  }


  app.post('/api/cache-shop-products', async (req, res) => {
    const targetStoreSlug =
      typeof req.body?.targetStoreSlug === 'string'
        ? req.body.targetStoreSlug.trim().toLowerCase()
        : '';
    const pageSize = Math.max(20, Math.min(Number(req.body?.pageSize ?? 500) || 500, 500));
    const maxPagesForSize = Math.max(1, Math.floor(10000 / pageSize));
    const page = Math.max(1, Math.min(Number(req.body?.page ?? 1) || 1, maxPagesForSize));

    try {
      // Paginated catalogue mode for main supermarkets or a pinpointed nearby shop
      if (targetStoreSlug) {
        const queryExpr =
          targetStoreSlug === '_popular'
            ? 'countries_tags:"en:united-kingdom"'
            : buildStoreQuery(targetStoreSlug);

        const searchUrl = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
          queryExpr
        )}&sort_by=unique_scans_n&page=${page}&page_size=${pageSize}&fields=${OFF_FIELDS}`;

        const payload = (await fetchJsonWithTimeout(searchUrl, 15000)) as {
          count?: number;
          hits?: RawOffProduct[];
        };
        let hits = Array.isArray(payload.hits) ? payload.hits : [];
        let totalAvailable = typeof payload.count === 'number' ? payload.count : hits.length;

        // Secondary fallback to Open Food Facts v2 API for regional or hyphenated store tags
        if (hits.length === 0 && page === 1 && targetStoreSlug !== '_popular') {
          try {
            const v2Slug =
              targetStoreSlug === 'sainsburys' ? 'sainsbury-s' : targetStoreSlug;
            const v2Url = `https://uk.openfoodfacts.org/api/v2/search?stores_tags=${encodeURIComponent(
              v2Slug
            )}&page=1&page_size=${Math.min(pageSize, 100)}&fields=${OFF_FIELDS}`;
            const v2Payload = (await fetchJsonWithTimeout(v2Url, 12000)) as {
              count?: number;
              products?: RawOffProduct[];
            };
            if (Array.isArray(v2Payload.products) && v2Payload.products.length > 0) {
              hits = v2Payload.products;
              totalAvailable =
                typeof v2Payload.count === 'number' ? v2Payload.count : hits.length;
            }
          } catch {
            // Keep empty result if v2 fallback is unavailable
          }
        }

        const productsByBarcode = new Map<string, ReturnType<typeof normalizeProduct>>();
        for (const raw of hits) {
          if (!raw?.code) continue;
          const normalized = normalizeProduct(raw);
          if (normalized.barcode.length >= 7) {
            productsByBarcode.set(normalized.barcode, normalized);
          }
        }
        const products = Array.from(productsByBarcode.values());
        const cappedTotal = Math.min(totalAvailable, 10000);
        const hasMore =
          hits.length >= pageSize &&
          page * pageSize < cappedTotal &&
          page < maxPagesForSize;

        res.json({
          targetStoreSlug,
          page,
          pageSize,
          totalAvailable: cappedTotal,
          hasMore,
          totalCount: products.length,
          products,
        });
        return;
      }

      // Multi-shop radius summary cache mode
      const rawSlugs: unknown[] = Array.isArray(req.body?.storeSlugs) ? req.body.storeSlugs : [];
      const slugs: string[] = Array.from(
        new Set<string>(
          rawSlugs
            .filter((s: unknown): s is string => typeof s === 'string')
            .map((s: string) => s.trim().toLowerCase())
            .filter(Boolean)
        )
      ).slice(0, 6);

      const productsByBarcode = new Map<string, ReturnType<typeof normalizeProduct>>();
      const storeProductCounts: Record<string, number> = {};

      await Promise.all(
        slugs.map(async (slug) => {
          try {
            const url = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
              buildStoreQuery(slug)
            )}&sort_by=unique_scans_n&page_size=100&fields=${OFF_FIELDS}`;
            const payload = (await fetchJsonWithTimeout(url, 12000)) as { hits?: RawOffProduct[] };
            const hits = Array.isArray(payload.hits) ? payload.hits : [];
            let addedForSlug = 0;
            for (const raw of hits) {
              if (!raw?.code) continue;
              const normalized = normalizeProduct(raw);
              if (normalized.barcode.length >= 7) {
                productsByBarcode.set(normalized.barcode, normalized);
                addedForSlug++;
              }
            }
            storeProductCounts[slug] = addedForSlug;
          } catch {
            storeProductCounts[slug] = 0;
          }
        })
      );

      if (productsByBarcode.size < 25) {
        try {
          const popularUrl = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
            'countries_tags:"en:united-kingdom"'
          )}&sort_by=unique_scans_n&page_size=100&fields=${OFF_FIELDS}`;
          const payload = (await fetchJsonWithTimeout(popularUrl, 10000)) as { hits?: RawOffProduct[] };
          const hits = Array.isArray(payload.hits) ? payload.hits : [];
          for (const raw of hits) {
            if (!raw?.code) continue;
            const normalized = normalizeProduct(raw);
            if (normalized.barcode.length >= 7 && !productsByBarcode.has(normalized.barcode)) {
              productsByBarcode.set(normalized.barcode, normalized);
            }
          }
        } catch {
          // Ignore secondary fallback error
        }
      }

      const products = Array.from(productsByBarcode.values());
      res.json({
        totalCount: products.length,
        storeProductCounts,
        products,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to fetch shop catalogue';
      res.status(502).json({
        error: 'Could not download products for offline caching right now.',
        detail: message,
      });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (res.headersSent) {
        return next(err);
      }
      if (req.path.startsWith('/api')) {
        const errObj = err as {
          status?: number;
          statusCode?: number;
          type?: string;
          message?: string;
        };
        if (errObj?.type === 'entity.too.large' || errObj?.status === 413) {
          res.status(413).json({
            error:
              'The selected files are too large to upload together. Please try fewer or smaller photos/PDFs.',
          });
          return;
        }
        if (errObj?.type === 'entity.parse.failed' || errObj?.status === 400) {
          res.status(400).json({ error: 'Invalid upload request format. Please try again.' });
          return;
        }
        res.status(errObj?.statusCode || errObj?.status || 500).json({
          error: 'The server encountered an unexpected error. Please try again.',
          detail: errObj?.message || undefined,
        });
        return;
      }
      next(err);
    }
  );

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    document.head.appendChild(style);
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    style.remove();
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
class ErrorOverlay {}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`);
    });

    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`CinnaNone server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
