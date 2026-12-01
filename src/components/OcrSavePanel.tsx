import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  ExternalLink,
  Globe,
  Loader2,
  ScanLine,
  UserCheck,
} from 'lucide-react';
import {
  FOOD_PRODUCT_TYPES,
  isNonFoodProduct,
  NON_FOOD_PRODUCT_TYPES,
} from '../lib/allergenEngine';
import { fetchApiJson } from '../lib/apiClient';
import {
  loadOffCredentials,
  subscribeOffCredentials,
  type OffCredentials,
} from '../lib/offAuth';
import type { OpenFactsDatabase, ProductData, ProductType } from '../types/allergen';

interface OcrSavePanelProps {
  productName: string;
  brand: string;
  ingredientsText: string;
  tracesText: string;
  lastScannedBarcode?: string;
  onChangeProductName: (val: string) => void;
  onChangeBrand: (val: string) => void;
  onChangeTraces: (val: string) => void;
  onSaveToDatabase: (product: ProductData) => void;
  onOpenProduct?: (product: ProductData) => void;
  onOpenProfile?: () => void;
}

export const OcrSavePanel: React.FC<OcrSavePanelProps> = ({
  productName,
  brand,
  ingredientsText,
  tracesText,
  lastScannedBarcode,
  onChangeProductName,
  onChangeBrand,
  onChangeTraces,
  onSaveToDatabase,
  onOpenProduct,
  onOpenProfile,
}) => {
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState<ProductType | ''>('');
  const [dbSavedProduct, setDbSavedProduct] = useState<ProductData | null>(null);
  const [offBusy, setOffBusy] = useState(false);
  const [offCreds, setOffCreds] = useState<OffCredentials | null>(() =>
    loadOffCredentials()
  );
  const [offStatus, setOffStatus] = useState<{
    type: 'success' | 'error';
    message: string;
    url?: string;
    needsProfileLogin?: boolean;
  } | null>(null);

  useEffect(() => {
    return subscribeOffCredentials(setOffCreds);
  }, []);

  const resolveDatabase = (): OpenFactsDatabase => {
    if (category && NON_FOOD_PRODUCT_TYPES.includes(category)) {
      return category === 'Medicines & Supplements'
        ? 'openproductsfacts'
        : 'openbeautyfacts';
    }
    if (
      !category &&
      isNonFoodProduct({
        name: productName.trim(),
        categories: '',
      })
    ) {
      return isNonFoodProduct({
        name: productName.trim(),
        customProductType: 'Medicines & Supplements',
      }) && /\b(vitamin|supplement|tablet|capsule|paracetamol|ibuprofen|syrup|lozenge|antacid|probiotic)\b/i.test(productName)
        ? 'openproductsfacts'
        : 'openbeautyfacts';
    }
    return 'openfoodfacts';
  };

  const targetDb = resolveDatabase();
  const targetDbName =
    targetDb === 'openbeautyfacts'
      ? 'Open Beauty Facts'
      : targetDb === 'openproductsfacts'
        ? 'Open Products Facts'
        : 'Open Food Facts';
  const targetDbHost =
    targetDb === 'openbeautyfacts'
      ? 'world.openbeautyfacts.org'
      : targetDb === 'openproductsfacts'
        ? 'world.openproductsfacts.org'
        : 'world.openfoodfacts.org';

  const buildProductObject = (explicitBarcode?: string): ProductData => {
    const cleanNumeric = (explicitBarcode ?? barcode).replace(/[^0-9]/g, '');
    const assignedId =
      cleanNumeric.length >= 7
        ? cleanNumeric
        : `lbl_${Date.now().toString(36)}`;
    const nowIso = new Date().toISOString();
    const isNonFood =
      targetDb !== 'openfoodfacts' ||
      isNonFoodProduct({
        name: productName.trim(),
        categories: category || '',
        customProductType: category || undefined,
      });

    return {
      barcode: assignedId,
      name: productName.trim() || (cleanNumeric ? `Product ${cleanNumeric}` : 'Label Scan Item'),
      brand: brand.trim(),
      quantity: '',
      imageUrl: null,
      thumbnailUrl: null,
      ingredientsText: ingredientsText.trim(),
      allergensText: '',
      allergensTags: [],
      tracesText: tracesText.trim(),
      tracesTags: [],
      ingredientsAnalysisTags: [],
      labelsTags: [],
      categories: category || '',
      categoriesTags: [],
      stores: '',
      isUkListed: true,
      openFoodFactsUrl:
        cleanNumeric.length >= 7
          ? `https://${targetDbHost}/product/${encodeURIComponent(cleanNumeric)}`
          : `https://${targetDbHost}`,
      lastModifiedAt: nowIso,
      isUserUpdated: true,
      customProductType: category || undefined,
      openFactsDatabase: targetDb,
      isNonFood,
    };
  };

  const handleSaveToDb = () => {
    if (!ingredientsText.trim()) return;
    const product = buildProductObject();
    onSaveToDatabase(product);
    setDbSavedProduct(product);
    setOffStatus(null);
  };

  const handleSubmitToOff = async () => {
    const cleanBarcode = barcode.replace(/[^0-9]/g, '');
    if (cleanBarcode.length < 7 || cleanBarcode.length > 14) {
      setOffStatus({
        type: 'error',
        message: `Enter a 7–14 digit barcode above to submit this product to ${targetDbName}.`,
      });
      return;
    }

    if (!ingredientsText.trim()) {
      setOffStatus({
        type: 'error',
        message: 'Ingredients text is required before submitting.',
      });
      return;
    }

    setOffBusy(true);
    setOffStatus(null);

    const activeCreds = loadOffCredentials();

    try {
      const { res, data } = await fetchApiJson<{
        ok?: boolean;
        error?: string;
        message?: string;
        requiresAccount?: boolean;
        openFoodFactsUrl?: string;
      }>('/api/openfoodfacts/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          barcode: cleanBarcode,
          productName: productName.trim() || `Product ${cleanBarcode}`,
          brand: brand.trim(),
          categories: category || '',
          database: targetDb,
          ingredientsText: ingredientsText.trim(),
          tracesText: tracesText.trim(),
          offUsername: activeCreds?.username || undefined,
          offPassword: activeCreds?.password || undefined,
        }),
        fallbackError: `Could not submit to ${targetDbName}.`,
      });

      const savedLocal = buildProductObject(cleanBarcode);
      onSaveToDatabase(savedLocal);
      setDbSavedProduct(savedLocal);

      if (!res.ok || !data.ok) {
        setOffStatus({
          type: 'error',
          message: data.requiresAccount
            ? `Sign in to your Open Facts account in Profile first to submit product updates to ${targetDbName}.`
            : data.error ||
              `Could not submit to ${targetDbName} right now. Saved to your database instead.`,
          url: data.openFoodFactsUrl || savedLocal.openFoodFactsUrl,
          needsProfileLogin: Boolean(data.requiresAccount),
        });
        return;
      }

      setOffStatus({
        type: 'success',
        message: data.message || `Added to ${targetDbName} and saved to your database.`,
        url: data.openFoodFactsUrl || savedLocal.openFoodFactsUrl,
      });
    } catch {
      setOffStatus({
        type: 'error',
        message: `Network error submitting to ${targetDbName}.`,
      });
    } finally {
      setOffBusy(false);
    }
  };

  const cleanNumericLast = lastScannedBarcode?.replace(/[^0-9]/g, '') || '';

  return (
    <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#1E2421]">
          Save OCR Result
        </span>
        {cleanNumericLast.length >= 7 && !barcode && (
          <button
            type="button"
            onClick={() => setBarcode(cleanNumericLast)}
            className="text-[10px] font-bold text-[#146C43] hover:underline inline-flex items-center gap-1"
          >
            <ScanLine className="w-3 h-3" />
            Use last barcode ({cleanNumericLast})
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="text"
          value={productName}
          onChange={(e) => onChangeProductName(e.target.value)}
          placeholder="Product name"
          aria-label="Product name"
          className="bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 py-1.5 text-xs text-[#1E2421] outline-none"
        />
        <input
          type="text"
          value={brand}
          onChange={(e) => onChangeBrand(e.target.value)}
          placeholder="Brand (optional)"
          aria-label="Brand"
          className="bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 py-1.5 text-xs text-[#1E2421] outline-none"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <input
          type="text"
          inputMode="numeric"
          value={barcode}
          onChange={(e) => setBarcode(e.target.value)}
          placeholder={`Barcode (for ${targetDbName})`}
          aria-label="Product barcode"
          className="bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 py-1.5 text-xs font-mono tabular-nums text-[#1E2421] outline-none"
        />
        <input
          type="text"
          value={tracesText}
          onChange={(e) => onChangeTraces(e.target.value)}
          placeholder="May contain (optional)"
          aria-label="May contain warnings"
          className="bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 py-1.5 text-xs text-[#1E2421] outline-none"
        />
      </div>

      <div>
        <select
          value={category}
          onChange={(e) => setCategory((e.target.value as ProductType) || '')}
          aria-label="Product category"
          className="w-full bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-2.5 py-1.5 text-xs text-[#1E2421] outline-none"
        >
          <option value="">Auto-detect category (Food or Non-Food)</option>
          <optgroup label="Food &amp; Drink">
            {FOOD_PRODUCT_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {pt}
              </option>
            ))}
          </optgroup>
          <optgroup label="Personal Care &amp; Health (Non-Food)">
            {NON_FOOD_PRODUCT_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {pt}
              </option>
            ))}
          </optgroup>
        </select>
      </div>

      <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68]">
        {offCreds ? (
          <span className="inline-flex items-center gap-1 text-[#146C43] font-semibold">
            <UserCheck className="w-3.5 h-3.5" />
            {targetDbName}: {offCreds.username}
          </span>
        ) : (
          <span>{targetDbName}: Not signed in</span>
        )}
        {onOpenProfile && (
          <button
            type="button"
            onClick={onOpenProfile}
            className="font-bold text-[#146C43] hover:underline"
          >
            {offCreds ? 'Manage in Profile' : 'Sign in via Profile'}
          </button>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <button
          type="button"
          onClick={handleSaveToDb}
          className="flex-1 py-2 px-3 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          <Database className="w-3.5 h-3.5" />
          {dbSavedProduct ? 'Saved to Database' : 'Add to Database'}
        </button>

        <button
          type="button"
          disabled={offBusy}
          onClick={handleSubmitToOff}
          className="flex-1 py-2 px-3 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
        >
          {offBusy ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Globe className="w-3.5 h-3.5" />
          )}
          {offBusy ? 'Submitting...' : `Add to ${targetDbName}`}
        </button>
      </div>

      {dbSavedProduct && !offStatus && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-[#E7F2EC] border border-[#146C43]/25 px-3 py-2 text-[11px] text-[#146C43]">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            Saved to History &amp; offline database.
          </span>
          {onOpenProduct && (
            <button
              type="button"
              onClick={() => onOpenProduct(dbSavedProduct)}
              className="font-extrabold underline shrink-0"
            >
              Open
            </button>
          )}
        </div>
      )}

      {offStatus && (
        <div
          role={offStatus.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-3 py-2 text-[11px] space-y-1.5 ${
            offStatus.type === 'success'
              ? 'bg-[#E7F2EC] border-[#146C43]/30 text-[#146C43]'
              : 'bg-[#C85A28]/12 border-[#C85A28]/30 text-[#8A320C]'
          }`}
        >
          <div>{offStatus.message}</div>
          <div className="flex flex-wrap items-center gap-3">
            {offStatus.needsProfileLogin && onOpenProfile && (
              <button
                type="button"
                onClick={onOpenProfile}
                className="font-extrabold underline text-[#146C43]"
              >
                Open Profile to Sign In
              </button>
            )}
            {offStatus.url && (
              <a
                href={offStatus.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-bold underline"
              >
                View / Edit on {targetDbName}
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

