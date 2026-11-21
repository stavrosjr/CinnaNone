import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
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

const OFF_FIELDS = [
  'code',
  'product_name',
  'product_name_en',
  'generic_name',
  'brands',
  'quantity',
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
].join(',');

interface RawOffProduct {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  generic_name?: string;
  brands?: string | string[];
  quantity?: string;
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
}

function toCommaString(val?: string | string[]): string {
  if (Array.isArray(val)) return val.map((v) => String(v).trim()).filter(Boolean).join(', ');
  if (typeof val === 'string') return val.trim();
  return '';
}

function normalizeProduct(raw: RawOffProduct, fallbackBarcode?: string) {
  const barcode = String(raw.code || fallbackBarcode || '').trim();
  const name = (raw.product_name_en || raw.product_name || raw.generic_name || 'Unnamed Product').trim();
  const brand = toCommaString(raw.brands);
  let ingredientsText = (raw.ingredients_text_en || raw.ingredients_text || '').trim();
  if (!ingredientsText && Array.isArray(raw.ingredients_tags) && raw.ingredients_tags.length > 0) {
    ingredientsText = raw.ingredients_tags
      .filter((t) => typeof t === 'string' && t.startsWith('en:'))
      .map((t) => t.slice(3).replace(/-/g, ' '))
      .join(', ');
  }
  const tracesText = [raw.traces, raw.traces_from_ingredients]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(', ');
  const countries = Array.isArray(raw.countries_tags) ? raw.countries_tags : [];

  return {
    barcode,
    name,
    brand,
    quantity: (raw.quantity || '').trim(),
    imageUrl: raw.image_front_url || raw.image_url || raw.image_front_small_url || raw.image_small_url || null,
    thumbnailUrl: raw.image_front_small_url || raw.image_small_url || raw.image_front_url || raw.image_url || null,
    ingredientsText,
    allergensText: (raw.allergens || '').trim(),
    allergensTags: Array.isArray(raw.allergens_tags) ? raw.allergens_tags : [],
    tracesText,
    tracesTags: Array.isArray(raw.traces_tags) ? raw.traces_tags : [],
    ingredientsAnalysisTags: Array.isArray(raw.ingredients_analysis_tags) ? raw.ingredients_analysis_tags : [],
    labelsTags: Array.isArray(raw.labels_tags) ? raw.labels_tags : [],
    categories: toCommaString(raw.categories),
    categoriesTags: Array.isArray(raw.categories_tags) ? raw.categories_tags : [],
    stores: toCommaString(raw.stores),
    isUkListed: countries.some((c) => c.includes('united-kingdom') || c === 'en:uk'),
    openFoodFactsUrl: `https://uk.openfoodfacts.org/product/${encodeURIComponent(barcode)}`,
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 8500) {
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

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/product/:barcode', async (req, res) => {
    const rawBarcode = String(req.params.barcode || '').replace(/[^0-9]/g, '');
    if (rawBarcode.length < 7 || rawBarcode.length > 14) {
      res.status(400).json({
        error: 'Please enter a valid 8 to 14 digit food barcode (EAN-8, UPC-A, or EAN-13).',
      });
      return;
    }

    const cached = productCache.get(rawBarcode);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const ukUrl = `https://uk.openfoodfacts.org/api/v2/product/${rawBarcode}.json?fields=${OFF_FIELDS}`;
      let payload = (await fetchJsonWithTimeout(ukUrl)) as { status?: number; product?: RawOffProduct };
      let source: 'uk.openfoodfacts.org' | 'world.openfoodfacts.org' = 'uk.openfoodfacts.org';

      if (payload.status !== 1 || !payload.product) {
        const worldUrl = `https://world.openfoodfacts.org/api/v2/product/${rawBarcode}.json?fields=${OFF_FIELDS}`;
        const worldPayload = (await fetchJsonWithTimeout(worldUrl)) as { status?: number; product?: RawOffProduct };
        if (worldPayload.status === 1 && worldPayload.product) {
          payload = worldPayload;
          source = 'world.openfoodfacts.org';
        }
      }

      if (payload.status !== 1 || !payload.product) {
        const notFound = {
          found: false,
          source,
          barcode: rawBarcode,
          product: null,
        };
        res.json(notFound);
        return;
      }

      const result = {
        found: true,
        source,
        barcode: rawBarcode,
        product: normalizeProduct(payload.product, rawBarcode),
      };

      productCache.set(rawBarcode, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        data: result,
      });

      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to look up barcode';
      res.status(502).json({
        error: 'Could not reach Open Food Facts UK right now. Please try again in a moment.',
        detail: message,
      });
    }
  });

  app.get('/api/search', async (req, res) => {
    const query = String(req.query.q || '').trim();
    if (query.length < 2) {
      res.status(400).json({ error: 'Enter at least 2 characters to search UK food products.' });
      return;
    }

    const cacheKey = query.toLowerCase();
    const cached = searchCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      res.json(cached.data);
      return;
    }

    try {
      const ukSearchUrl = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
        query
      )}&countries_tags=en:united-kingdom&page_size=16`;
      let payload = (await fetchJsonWithTimeout(ukSearchUrl, 10000)) as {
        count?: number;
        hits?: RawOffProduct[];
      };

      if (!Array.isArray(payload.hits) || payload.hits.length === 0) {
        const globalSearchUrl = `https://search.openfoodfacts.org/search?q=${encodeURIComponent(
          query
        )}&page_size=16`;
        payload = (await fetchJsonWithTimeout(globalSearchUrl, 10000)) as {
          count?: number;
          hits?: RawOffProduct[];
        };
      }

      const products = Array.isArray(payload.hits)
        ? payload.hits
            .filter((p) => p && (p.code || p.product_name || p.product_name_en))
            .map((p) => normalizeProduct(p))
        : [];

      const responseBody = {
        query,
        count: typeof payload.count === 'number' ? payload.count : products.length,
        products,
      };

      searchCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        data: responseBody,
      });

      res.json(responseBody);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Search failed';
      res.status(502).json({
        error: 'UK product search is temporarily unavailable. Please try scanning the barcode directly.',
        detail: message,
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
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
