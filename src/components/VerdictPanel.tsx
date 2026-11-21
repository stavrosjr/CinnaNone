import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  BookmarkX,
  ExternalLink,
  HelpCircle,
  Leaf,
  OctagonAlert,
  Package,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type {
  AnalysisResult,
  PantryMark,
  ProductData,
  ScanVerdict,
  VeganStatus,
  VegetarianStatus,
} from '../types/allergen';

interface VerdictPanelProps {
  product: ProductData | null;
  analysis: AnalysisResult | null;
  showDietarySuitability: boolean;
  isLoading: boolean;
  error: string | null;
  notFoundBarcode: string | null;
  pantryMark?: PantryMark;
  onSavePantryMark: (product: ProductData, status: 'safe' | 'avoid', note: string) => void;
  onRemovePantryMark: (barcode: string) => void;
  onOpenProfile: () => void;
  onOpenTextChecker: () => void;
}

const VERDICT_CONFIG: Record<
  ScanVerdict,
  {
    title: string;
    subtitle: string;
    containerClass: string;
    iconBgClass: string;
    textClass: string;
    Icon: React.ComponentType<{ className?: string }>;
  }
> = {
  avoid: {
    title: 'Contains Flagged Ingredient — Avoid',
    subtitle: 'One or more triggers from your active profile were detected in this product.',
    containerClass: 'bg-[#FFDAD6] text-[#410002]',
    iconBgClass: 'bg-[#BA1A1A] text-white',
    textClass: 'text-[#410002]',
    Icon: OctagonAlert,
  },
  hidden_risk: {
    title: 'Possible Hidden Trigger — Check Pack',
    subtitle:
      'Contains ambiguous terms (such as "Spices", "Mixed Spice", or "Flavourings") that may hide a trigger on your list.',
    containerClass: 'bg-[#FFDF9E] text-[#3B2800]',
    iconBgClass: 'bg-[#8C5000] text-white',
    textClass: 'text-[#3B2800]',
    Icon: TriangleAlert,
  },
  may_contain: {
    title: 'May Contain Traces — Caution',
    subtitle:
      'Not listed as an intentional ingredient, but cross-contamination or trace warnings match your profile.',
    containerClass: 'bg-[#FFDF9E] text-[#3B2800]',
    iconBgClass: 'bg-[#8C5000] text-white',
    textClass: 'text-[#3B2800]',
    Icon: AlertTriangle,
  },
  safe: {
    title: 'No Flagged Triggers Detected',
    subtitle: 'Checked against every ingredient in this listing for your active profile.',
    containerClass: 'bg-[#BCEFD8] text-[#002116]',
    iconBgClass: 'bg-[#0D6E52] text-white',
    textClass: 'text-[#002116]',
    Icon: ShieldCheck,
  },
  unknown: {
    title: 'Ingredients Unavailable — Inspect Physical Pack',
    subtitle:
      'This product exists in the database, but its ingredient list has not been contributed yet.',
    containerClass: 'bg-[#E8EEE9] text-[#191C1A]',
    iconBgClass: 'bg-[#404943] text-white',
    textClass: 'text-[#191C1A]',
    Icon: HelpCircle,
  },
};

function getVegLabel(veg: VegetarianStatus, vegan: VeganStatus): {
  headline: string;
  toneClass: string;
} {
  if (vegan === 'vegan') {
    return { headline: 'Vegan & Vegetarian', toneClass: 'bg-[#EFF4F0] text-[#002116]' };
  }
  if (veg === 'vegetarian' && vegan === 'non_vegan') {
    return { headline: 'Vegetarian (Not Vegan)', toneClass: 'bg-[#EFF4F0] text-[#191C1A]' };
  }
  if (veg === 'non_vegetarian') {
    return { headline: 'Not Vegetarian · Not Vegan', toneClass: 'bg-[#FFDAD6]/60 text-[#410002]' };
  }
  if (vegan === 'maybe_vegan' || veg === 'maybe_vegetarian') {
    return { headline: 'Check Pack for Vegan / Veg Origin', toneClass: 'bg-[#FFDF9E]/70 text-[#3B2800]' };
  }
  return { headline: 'Veg / Vegan Status Unknown', toneClass: 'bg-[#EFF4F0] text-[#404943]' };
}

export const VerdictPanel: React.FC<VerdictPanelProps> = ({
  product,
  analysis,
  showDietarySuitability,
  isLoading,
  error,
  notFoundBarcode,
  pantryMark,
  onSavePantryMark,
  onRemovePantryMark,
  onOpenProfile,
  onOpenTextChecker,
}) => {
  const [noteInput, setNoteInput] = useState(pantryMark?.note || '');
  const [showNoteEditor, setShowNoteEditor] = useState(false);

  useEffect(() => {
    setNoteInput(pantryMark?.note || '');
  }, [pantryMark?.note, product?.barcode]);

  if (isLoading) {
    return (
      <section
        aria-live="polite"
        className="bg-white rounded-[28px] p-6 border border-[#DDE4DE] shadow-xs"
      >
        <div className="animate-pulse space-y-4">
          <div className="h-24 rounded-2xl bg-[#EFF4F0]" />
          <div className="flex gap-4">
            <div className="w-20 h-20 rounded-2xl bg-[#EFF4F0] shrink-0" />
            <div className="flex-1 space-y-2.5 py-1">
              <div className="h-5 w-2/3 bg-[#EFF4F0] rounded" />
              <div className="h-4 w-1/3 bg-[#EFF4F0] rounded" />
            </div>
          </div>
          <div className="h-28 rounded-2xl bg-[#EFF4F0]" />
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section
        role="alert"
        className="bg-white rounded-[28px] p-6 border border-[#FFDAD6] shadow-xs"
      >
        <div className="flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-[#FFDAD6] text-[#BA1A1A] flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-[#191C1A]">Lookup Error</h3>
            <p className="text-sm text-[#404943] mt-1">{error}</p>
          </div>
        </div>
      </section>
    );
  }

  if (notFoundBarcode) {
    return (
      <section className="bg-white rounded-[28px] p-6 border border-[#DDE4DE] shadow-xs">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-[#EFF4F0] text-[#404943] flex items-center justify-center shrink-0">
            <HelpCircle className="w-5 h-5" />
          </div>
          <div className="flex-1">
            <h3 className="text-base font-semibold text-[#191C1A]">
              Barcode <span className="font-mono tabular-nums">{notFoundBarcode}</span> not found in Open Food Facts UK
            </h3>
            <p className="text-sm text-[#404943] mt-1.5 leading-relaxed">
              Supermarket own-brand or newly released UK products are sometimes missing from the open database. Paste or type the back-of-pack ingredients directly into our Ingredient Checker.
            </p>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={onOpenTextChecker}
                className="min-h-[44px] px-5 py-2 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 transition-all whitespace-nowrap"
              >
                Check Ingredient Text
              </button>
              <a
                href={`https://uk.openfoodfacts.org/product/${encodeURIComponent(notFoundBarcode)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-4 py-2 rounded-full bg-[#EFF4F0] text-[#191C1A] text-sm font-medium hover:bg-[#E8EEE9] transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                Open Food Facts
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (!product || !analysis) {
    return (
      <section className="bg-white rounded-[28px] p-6 sm:p-8 border border-[#DDE4DE] shadow-xs">
        <div className="max-w-lg">
          <h3 className="text-lg font-semibold text-[#191C1A]">
            Ready to check UK grocery labels
          </h3>
          <p className="text-sm text-[#404943] mt-2 leading-relaxed">
            Scan a barcode on the left or pick one of the verified UK examples. Every product is checked live against Open Food Facts UK for your triggers, product type, and Vegetarian/Vegan suitability.
          </p>
          <div className="mt-5 pt-4 border-t border-[#E8EEE9] text-xs text-[#404943] leading-relaxed">
            Why this helps for cinnamon &amp; hidden spices: UK labelling law does not highlight cinnamon in bold among the 14 mandatory allergens, and small spice blends can appear simply as &ldquo;Spices&rdquo; or &ldquo;Mixed Spice&rdquo;. CinnaNone flags both direct matches and ambiguous spice declarations.
          </div>
        </div>
      </section>
    );
  }

  const config = VERDICT_CONFIG[analysis.verdict];
  const VerdictIcon = config.Icon;

  const directMatches = analysis.matches.filter((m) => m.severity === 'direct');
  const hiddenMatches = analysis.matches.filter((m) => m.severity === 'hidden_risk');
  const traceMatches = analysis.matches.filter((m) => m.severity === 'may_contain');

  const vegMeta = getVegLabel(
    analysis.dietarySuitability.vegetarianStatus,
    analysis.dietarySuitability.veganStatus
  );

  return (
    <section
      aria-live="polite"
      className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-5"
    >
      {/* M3 Tonal Verdict Banner */}
      <div className={`rounded-2xl p-4 sm:p-5 ${config.containerClass}`}>
        <div className="flex items-start gap-3.5">
          <div
            className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 ${config.iconBgClass}`}
          >
            <VerdictIcon className="w-6 h-6" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className={`text-lg font-bold leading-snug ${config.textClass}`}>
              {config.title}
            </h3>
            <p className={`text-sm mt-1 leading-relaxed opacity-90 ${config.textClass}`}>
              {config.subtitle}
            </p>
            <p className="text-xs mt-2 font-medium opacity-85">
              Profile: {analysis.profileName} · {analysis.activeTriggerCount} active{' '}
              {analysis.activeTriggerCount === 1 ? 'trigger' : 'triggers'}
              {' · '}
              <button
                type="button"
                onClick={onOpenProfile}
                className="underline hover:opacity-100"
              >
                Adjust profile
              </button>
            </p>
          </div>
        </div>
      </div>

      {/* Product Header + Unboxed Metadata */}
      <div className="flex items-start gap-4">
        <div className="w-20 h-20 rounded-2xl bg-[#EFF4F0] overflow-hidden flex items-center justify-center shrink-0">
          {product.imageUrl ? (
            <img
              src={product.imageUrl}
              alt={product.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain p-1"
            />
          ) : (
            <Package className="w-7 h-7 text-[#707973]" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <h4 className="text-lg font-semibold text-[#191C1A] leading-tight">{product.name}</h4>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#404943]">
            {product.brand && <span className="font-medium text-[#191C1A]">{product.brand}</span>}
            {product.brand && <span aria-hidden="true">·</span>}
            <span>{analysis.productType}</span>
            {product.quantity && (
              <>
                <span aria-hidden="true">·</span>
                <span>{product.quantity}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-[#707973]">EAN {product.barcode}</span>
          </div>
          {product.stores && (
            <p className="mt-1 text-xs text-[#707973] truncate">
              Reported UK stores: {product.stores}
            </p>
          )}
        </div>
      </div>

      {/* Optional Vegetarian & Vegan Dietary Suitability Card */}
      {showDietarySuitability && (
        <div className={`rounded-2xl p-4 flex items-start gap-3 ${vegMeta.toneClass}`}>
          <div className="w-9 h-9 rounded-xl bg-white/80 flex items-center justify-center shrink-0 text-[#0D6E52]">
            <Leaf className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">{vegMeta.headline}</div>
            <p className="text-xs mt-0.5 leading-relaxed opacity-90">
              {analysis.dietarySuitability.summary}
            </p>
          </div>
        </div>
      )}

      {/* Matched Triggers Breakdown */}
      {analysis.matches.length > 0 && (
        <div className="space-y-3 pt-1">
          <h5 className="text-sm font-semibold text-[#191C1A]">
            Matched Profile Triggers ({analysis.matches.length})
          </h5>

          <div className="space-y-2">
            {[...directMatches, ...hiddenMatches, ...traceMatches].map((match, idx) => {
              const badgeStyle =
                match.severity === 'direct'
                  ? 'bg-[#FFDAD6]/60 text-[#410002]'
                  : 'bg-[#FFDF9E]/70 text-[#3B2800]';
              const severityLabel =
                match.severity === 'direct'
                  ? 'Direct ingredient'
                  : match.severity === 'hidden_risk'
                    ? 'Possible hidden source'
                    : 'May contain / trace';

              return (
                <div
                  key={`${match.triggerId}-${match.severity}-${idx}`}
                  className={`px-4 py-3 rounded-2xl ${badgeStyle}`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold">
                      {match.triggerName}{' '}
                      <span className="font-normal text-xs opacity-80">
                        ({match.triggerKind})
                      </span>
                    </span>
                    <span className="text-xs font-medium">{severityLabel}</span>
                  </div>
                  <p className="text-xs mt-1">
                    Matched:{' '}
                    <span className="font-semibold">
                      {match.matchedTerms.join(', ')}
                    </span>
                  </p>
                  {match.note && (
                    <p className="text-xs mt-1 opacity-85 leading-relaxed">{match.note}</p>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Highlighted Ingredients */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h5 className="text-sm font-semibold text-[#191C1A]">Ingredient Declaration</h5>
          {analysis.hasIngredients && (
            <div className="flex items-center gap-3 text-[11px] text-[#404943]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FFDAD6] border border-[#BA1A1A] inline-block" />
                Direct match
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-xs bg-[#FFDF9E] border border-[#8C5000] inline-block" />
                Hidden risk / trace
              </span>
            </div>
          )}
        </div>

        {analysis.hasIngredients ? (
          <div className="rounded-2xl bg-[#EFF4F0] p-4 text-sm text-[#191C1A] leading-relaxed">
            {analysis.segments.map((seg, i) => {
              if (!seg.severity) {
                return <React.Fragment key={i}>{seg.text}</React.Fragment>;
              }
              const highlightClass =
                seg.severity === 'direct'
                  ? 'bg-[#FFDAD6] text-[#410002] font-semibold px-1 rounded-xs underline decoration-[#BA1A1A] decoration-2 underline-offset-2'
                  : 'bg-[#FFDF9E] text-[#3B2800] font-semibold px-1 rounded-xs underline decoration-[#8C5000] decoration-dashed underline-offset-2';

              return (
                <mark
                  key={i}
                  title={`Matches: ${seg.triggerNames.join(', ')}`}
                  className={highlightClass}
                >
                  {seg.text}
                </mark>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#EFF4F0] p-4 text-sm text-[#404943]">
            No ingredient list is recorded for this barcode yet. Please read the physical packaging carefully, or copy the ingredients into the Ingredient Check tab.
          </div>
        )}

        {(product.tracesText || product.allergensText) && (
          <div className="text-xs text-[#404943] space-y-1 pt-1">
            {product.allergensText && (
              <p>
                <span className="font-semibold text-[#191C1A]">Recorded Allergens:</span>{' '}
                {product.allergensText.replace(/en:/g, '')}
              </p>
            )}
            {product.tracesText && (
              <p>
                <span className="font-semibold text-[#191C1A]">May Contain / Traces:</span>{' '}
                {product.tracesText.replace(/en:/g, '')}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Personal Pantry Marks & External Link */}
      <div className="pt-4 border-t border-[#E8EEE9] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (pantryMark?.status === 'safe') {
                  onRemovePantryMark(product.barcode);
                } else {
                  onSavePantryMark(product, 'safe', noteInput);
                }
              }}
              className={`min-h-[44px] px-4 py-2 rounded-full text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                pantryMark?.status === 'safe'
                  ? 'bg-[#0D6E52] text-white'
                  : 'bg-[#EFF4F0] text-[#191C1A] hover:bg-[#D3E8DD]'
              }`}
            >
              <BookmarkCheck className="w-4 h-4" />
              {pantryMark?.status === 'safe' ? 'Saved as Safe' : 'Mark Safe'}
            </button>

            <button
              type="button"
              onClick={() => {
                if (pantryMark?.status === 'avoid') {
                  onRemovePantryMark(product.barcode);
                } else {
                  onSavePantryMark(product, 'avoid', noteInput);
                }
              }}
              className={`min-h-[44px] px-4 py-2 rounded-full text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
                pantryMark?.status === 'avoid'
                  ? 'bg-[#BA1A1A] text-white'
                  : 'bg-[#EFF4F0] text-[#191C1A] hover:bg-[#FFDAD6]'
              }`}
            >
              <BookmarkX className="w-4 h-4" />
              {pantryMark?.status === 'avoid' ? 'Marked Avoid' : 'Mark Avoid'}
            </button>

            <button
              type="button"
              onClick={() => setShowNoteEditor((prev) => !prev)}
              className="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-medium text-[#404943] hover:bg-[#EFF4F0] transition-colors whitespace-nowrap"
            >
              {showNoteEditor ? 'Hide Note' : pantryMark?.note ? 'Edit Note' : 'Add Note'}
            </button>
          </div>

          <a
            href={product.openFoodFactsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3.5 py-2 rounded-full text-xs font-medium text-[#404943] hover:bg-[#EFF4F0] inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            Open Food Facts UK
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {showNoteEditor && (
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={noteInput}
              onChange={(e) => setNoteInput(e.target.value)}
              placeholder="e.g. Confirmed with brand customer care: cinnamon-free"
              className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-[#707973]/60 text-sm text-[#191C1A] focus:outline-none focus:ring-2 focus:ring-[#0D6E52]"
            />
            <button
              type="button"
              onClick={() => {
                onSavePantryMark(product, pantryMark?.status || 'safe', noteInput);
                setShowNoteEditor(false);
              }}
              className="min-h-[44px] px-5 py-2 rounded-full bg-[#191C1A] text-white text-xs font-medium hover:brightness-125 whitespace-nowrap"
            >
              Save Note
            </button>
          </div>
        )}

        <p className="text-[11px] text-[#707973] leading-relaxed">
          Always verify the physical label before eating—recipes and UK supermarket suppliers can change without barcode changes.
        </p>
      </div>
    </section>
  );
};
