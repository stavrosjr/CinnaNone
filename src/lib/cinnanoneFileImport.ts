import { sanitizeRecipePhotoUrl } from './imageUtils';
import { classifyRecipeCategory, normalizeRecipeCategory } from './recipeUtils';
import type {
  HouseholdMemberTag,
  RecipeBookStatus,
  RecipeCategory,
  RecipeIngredientItem,
  RecipeVariationOption,
  SavedRecipe,
  SavedRecipeSource,
} from '../types/allergen';

export const CINNANONE_RECIPE_FORMAT = 'cinnanone-recipes' as const;
export const CINNANONE_RECIPE_SCHEMA_VERSION = 1 as const;

export interface CinnaNoneImportResult {
  ok: boolean;
  recipes: SavedRecipe[];
  error?: string;
  warnings: string[];
  detectedFormat: 'bundle' | 'array' | 'single' | 'unknown';
}

export interface CinnaNoneExportedIngredient extends RecipeIngredientItem {
  name: string;
  group?: string;
}

export interface CinnaNoneExportedRecipe {
  title: string;
  summary: string;
  category: RecipeCategory;
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  servings: number;
  rating?: number;
  bookStatus: RecipeBookStatus;
  source: SavedRecipeSource;
  sourceUrl?: string;
  photoUrl?: string;
  hasNonUkOrigin?: boolean;
  originalTemperatureNote?: string;
  originalSteps?: string[];
  notes?: string;
  taggedMembers?: HouseholdMemberTag[];
  matchedUserIngredients: string[];
  ingredients: CinnaNoneExportedIngredient[];
  steps: string[];
  stepVariations?: RecipeVariationOption[];
  savedAt?: string;
  updatedAt?: string;
}

export interface CinnaNoneRecipeBundle {
  format: typeof CINNANONE_RECIPE_FORMAT;
  schemaVersion: typeof CINNANONE_RECIPE_SCHEMA_VERSION;
  exportedAt: string;
  appVersion?: string;
  recipeCount: number;
  recipes: CinnaNoneExportedRecipe[];
}

export function isCinnaNoneJsonFile(file: File): boolean {
  const lower = (file.name || '').trim().toLowerCase();
  return (
    lower.endsWith('.cinnanone.json') ||
    lower.endsWith('.json') ||
    file.type === 'application/json' ||
    file.type === 'text/json'
  );
}

export function looksLikeJsonText(text: string): boolean {
  const trimmed = text.trim();
  return (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cleanString(value: unknown, maxLen = 500): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function parseMinutes(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(1440, Math.round(value)));
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toLowerCase();
    if (!trimmed) return fallback;
    let total = 0;
    const hrMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/);
    const minMatch = trimmed.match(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/);
    if (hrMatch) total += parseFloat(hrMatch[1]) * 60;
    if (minMatch) total += parseFloat(minMatch[1]);
    if (total > 0) return Math.max(0, Math.min(1440, Math.round(total)));
    const numMatch = trimmed.match(/(\d+(?:\.\d+)?)/);
    if (numMatch) {
      return Math.max(0, Math.min(1440, Math.round(parseFloat(numMatch[1]))));
    }
  }
  return fallback;
}

function parseServings(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(1, Math.min(48, Math.round(value)));
  }
  if (typeof value === 'string') {
    const match = value.match(/(\d+(?:\.\d+)?)/);
    if (match) {
      return Math.max(1, Math.min(48, Math.round(parseFloat(match[1]))));
    }
  }
  return 4;
}

function parseRating(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.round(value);
    if (rounded >= 1 && rounded <= 5) return rounded;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.trim());
    if (Number.isFinite(parsed)) {
      const rounded = Math.round(parsed);
      if (rounded >= 1 && rounded <= 5) return rounded;
    }
  }
  return undefined;
}

function sanitizeSourceUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().slice(0, 1000);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

function parseBookStatus(raw: unknown): RecipeBookStatus {
  if (raw === 'favourite' || raw === 'favorite') return 'favourite';
  if (raw === 'try_later' || raw === 'tryLater') return 'try_later';
  return 'saved';
}

function parseRecipeSource(raw: unknown): SavedRecipeSource {
  if (raw === 'ai' || raw === 'custom' || raw === 'url' || raw === 'ocr' || raw === 'copycat') {
    return raw;
  }
  return 'custom';
}

function parseVariation(raw: unknown): RecipeVariationOption | undefined {
  if (raw === 'all' || raw === 'meat' || raw === 'veg') return raw;
  return undefined;
}

function formatScalarValue(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
  }
  if (typeof value === 'string') {
    return value.trim();
  }
  return '';
}

function combineIngredientAmount(
  amountRaw: unknown,
  weightRaw: unknown,
  unitRaw: unknown
): string {
  const amount = formatScalarValue(amountRaw);
  const weight = formatScalarValue(weightRaw);
  const unit = formatScalarValue(unitRaw);

  let amountWithUnit = amount;
  if (amount && unit) {
    const lowerAmount = amount.toLowerCase();
    const lowerUnit = unit.toLowerCase();
    const unitAlreadyPresent =
      lowerAmount.endsWith(` ${lowerUnit}`) ||
      lowerAmount.endsWith(lowerUnit) ||
      new RegExp(`\\b${lowerUnit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lowerAmount);
    if (!unitAlreadyPresent) {
      const compactUnit = /^(g|kg|mg|ml|l)$/i.test(unit) && /^\d/.test(amount);
      amountWithUnit = compactUnit ? `${amount}${unit}` : `${amount} ${unit}`;
    }
  } else if (!amount && unit) {
    amountWithUnit = unit;
  }

  if (weight && amountWithUnit) {
    const normW = weight.toLowerCase().replace(/\s+/g, '');
    const normA = amountWithUnit.toLowerCase().replace(/\s+/g, '');
    if (normA.includes(normW)) return amountWithUnit;
    if (normW.includes(normA)) return weight;
    return `${weight} (${amountWithUnit})`;
  }

  return (weight || amountWithUnit).slice(0, 120);
}

function normalizeIngredient(raw: unknown): RecipeIngredientItem | null {
  if (typeof raw === 'string') {
    const text = raw.trim();
    if (!text) return null;
    return {
      item: text.slice(0, 220),
      amount: '',
      isPlantBased: false,
      vegetarianSwap: '',
      veganSwap: '',
    };
  }

  if (!isPlainObject(raw)) return null;

  const baseName = cleanString(raw.name ?? raw.item ?? raw.ingredient, 200);
  if (!baseName) return null;

  const note = cleanString(raw.note ?? raw.notes ?? raw.prep, 160);
  const itemText =
    note && !baseName.toLowerCase().includes(note.toLowerCase())
      ? `${baseName} (${note})`
      : baseName;

  const amount = combineIngredientAmount(
    raw.amount ?? raw.quantity ?? raw.qty,
    raw.weight,
    raw.unit
  );

  const section = cleanString(raw.group ?? raw.section, 80) || undefined;
  const variation = parseVariation(raw.variation);

  const normalized: RecipeIngredientItem = {
    item: itemText.slice(0, 220),
    amount,
    isPlantBased: typeof raw.isPlantBased === 'boolean' ? raw.isPlantBased : false,
    vegetarianSwap: cleanString(raw.vegetarianSwap, 160),
    veganSwap: cleanString(raw.veganSwap, 160),
  };

  if (section) normalized.section = section;
  if (variation) normalized.variation = variation;

  const originalItem = cleanString(raw.originalItem, 200);
  if (originalItem) normalized.originalItem = originalItem;
  const originalAmount = cleanString(raw.originalAmount, 120);
  if (originalAmount) normalized.originalAmount = originalAmount;
  const ukEquivalentNote = cleanString(raw.ukEquivalentNote, 160);
  if (ukEquivalentNote) normalized.ukEquivalentNote = ukEquivalentNote;
  if (typeof raw.isUkConverted === 'boolean') normalized.isUkConverted = raw.isUkConverted;

  return normalized;
}

function normalizeSteps(raw: unknown): string[] {
  if (typeof raw === 'string') {
    return raw
      .split(/\n+/)
      .map((line) => line.replace(/^\d+[.)]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 80)
      .map((s) => s.slice(0, 1200));
  }
  if (!Array.isArray(raw)) return [];
  const steps: string[] = [];
  for (const entry of raw) {
    if (typeof entry === 'string') {
      const cleaned = entry.trim();
      if (cleaned) steps.push(cleaned.slice(0, 1200));
    } else if (isPlainObject(entry)) {
      const text = cleanString(
        entry.text ?? entry.instruction ?? entry.step ?? entry.direction ?? entry.body,
        1200
      );
      if (text) steps.push(text);
    }
    if (steps.length >= 80) break;
  }
  return steps;
}

function normalizeTaggedMembers(raw: unknown): HouseholdMemberTag[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const tags: HouseholdMemberTag[] = [];
  for (const entry of raw) {
    if (!isPlainObject(entry)) continue;
    const memberId = cleanString(entry.memberId ?? entry.id, 100);
    const name = cleanString(entry.name, 80);
    if (!memberId || !name) continue;
    tags.push({ memberId, name });
  }
  return tags.length > 0 ? tags : undefined;
}

function mergeExtraNotes(
  baseNotes: string,
  extras: {
    chillTimeMinutes: number;
    cinnamonFree?: boolean;
    allergenNotes: string;
    sourceLabel: string;
  }
): string | undefined {
  const lines: string[] = [];
  if (baseNotes) lines.push(baseNotes);

  const existingLower = baseNotes.toLowerCase();

  if (extras.chillTimeMinutes > 0 && !existingLower.includes('chill time')) {
    lines.push(`Chill time: ${extras.chillTimeMinutes} mins`);
  }
  if (extras.cinnamonFree === true && !existingLower.includes('cinnamon-free')) {
    lines.push('Cinnamon-free: Yes');
  } else if (extras.cinnamonFree === false && !existingLower.includes('cinnamon')) {
    lines.push('Cinnamon-free: No (contains or may contain cinnamon)');
  }
  if (extras.allergenNotes && !existingLower.includes(extras.allergenNotes.toLowerCase())) {
    lines.push(`Allergen notes: ${extras.allergenNotes}`);
  }
  if (extras.sourceLabel && !existingLower.includes(extras.sourceLabel.toLowerCase())) {
    lines.push(`Source: ${extras.sourceLabel}`);
  }

  const combined = lines.join('\n').trim();
  return combined ? combined.slice(0, 2000) : undefined;
}

function normalizeRecipeRecord(
  raw: unknown,
  index: number,
  nowIso: string,
  idSeed: string
): { recipe: SavedRecipe | null; warning?: string } {
  if (!isPlainObject(raw)) {
    return { recipe: null, warning: `Skipped item ${index + 1}: expected a recipe object.` };
  }

  const title = cleanString(raw.title ?? raw.name, 160);
  if (!title) {
    return { recipe: null, warning: `Skipped item ${index + 1}: missing recipe title.` };
  }

  const rawIngredients = Array.isArray(raw.ingredients) ? raw.ingredients : [];
  const ingredients: RecipeIngredientItem[] = [];
  for (const ing of rawIngredients) {
    const normalized = normalizeIngredient(ing);
    if (normalized) ingredients.push(normalized);
  }

  const steps = normalizeSteps(raw.steps ?? raw.directions ?? raw.instructions ?? raw.method);

  if (ingredients.length === 0 && steps.length === 0) {
    return {
      recipe: null,
      warning: `Skipped "${title}": no readable ingredients or steps found.`,
    };
  }

  const prepTimeMinutes = parseMinutes(raw.prepTimeMinutes ?? raw.prepTime ?? raw.prep_time_minutes);
  const cookTimeMinutes = parseMinutes(raw.cookTimeMinutes ?? raw.cookTime ?? raw.cook_time_minutes);
  const chillTimeMinutes = parseMinutes(
    raw.chillTimeMinutes ?? raw.chillTime ?? raw.chill_time_minutes
  );
  const servings = parseServings(raw.servings ?? raw.yield);
  const rating = parseRating(raw.rating);
  const cinnamonFree = typeof raw.cinnamonFree === 'boolean' ? raw.cinnamonFree : undefined;

  let allergenNotes = '';
  if (typeof raw.allergenNotes === 'string') {
    allergenNotes = raw.allergenNotes.trim().slice(0, 400);
  } else if (Array.isArray(raw.allergenNotes)) {
    allergenNotes = raw.allergenNotes
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim())
      .join(', ')
      .slice(0, 400);
  }

  const sourceLabel = cleanString(raw.sourceLabel, 140);
  const sourceUrl = sanitizeSourceUrl(raw.sourceUrl ?? raw.url);
  const photoUrl = sanitizeRecipePhotoUrl(
    typeof raw.photoUrl === 'string' ? raw.photoUrl : undefined
  );
  const baseNotes = cleanString(raw.notes, 1600);
  const notes = mergeExtraNotes(baseNotes, {
    chillTimeMinutes,
    cinnamonFree,
    allergenNotes,
    sourceLabel,
  });

  const explicitCategory = normalizeRecipeCategory(raw.category);
  const rawSummary = cleanString(raw.summary ?? raw.description, 400);
  const summary =
    rawSummary ||
    (sourceLabel
      ? `Imported from ${sourceLabel}.`
      : `Imported from recipe file (${ingredients.length} ingredients, ${steps.length} steps).`);

  const category =
    explicitCategory ||
    classifyRecipeCategory({
      title,
      summary,
      ingredients,
    });

  const matchedUserIngredients = Array.isArray(raw.matchedUserIngredients)
    ? raw.matchedUserIngredients
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
        .slice(0, 40)
    : [];

  let stepVariations: RecipeVariationOption[] | undefined;
  if (Array.isArray(raw.stepVariations) && raw.stepVariations.length === steps.length) {
    const mapped = raw.stepVariations.map((v) => parseVariation(v) || 'all');
    stepVariations = mapped;
  }

  const originalSteps = Array.isArray(raw.originalSteps)
    ? raw.originalSteps
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim().slice(0, 1200))
    : undefined;

  const taggedMembers = normalizeTaggedMembers(raw.taggedMembers);
  const savedAt =
    typeof raw.savedAt === 'string' && !Number.isNaN(Date.parse(raw.savedAt))
      ? raw.savedAt
      : nowIso;
  const freshId = `book_json_${idSeed}_${index}_${Math.random().toString(36).slice(2, 7)}`;

  const recipe: SavedRecipe = {
    id: freshId,
    title,
    summary,
    prepTimeMinutes,
    cookTimeMinutes,
    servings,
    category,
    matchedUserIngredients,
    ingredients,
    steps,
    bookStatus: parseBookStatus(raw.bookStatus),
    source: parseRecipeSource(raw.source),
    savedAt,
    updatedAt: nowIso,
  };

  if (rating !== undefined) recipe.rating = rating;
  if (sourceUrl) recipe.sourceUrl = sourceUrl;
  if (photoUrl) recipe.photoUrl = photoUrl;
  if (notes) recipe.notes = notes;
  if (stepVariations) recipe.stepVariations = stepVariations;
  if (typeof raw.hasNonUkOrigin === 'boolean') recipe.hasNonUkOrigin = raw.hasNonUkOrigin;
  const origTemp = cleanString(raw.originalTemperatureNote, 180);
  if (origTemp) recipe.originalTemperatureNote = origTemp;
  if (originalSteps && originalSteps.length > 0) recipe.originalSteps = originalSteps;
  if (taggedMembers) recipe.taggedMembers = taggedMembers;

  return { recipe };
}

function looksLikeSingleRecipe(obj: Record<string, unknown>): boolean {
  const hasTitle = typeof obj.title === 'string' || typeof obj.name === 'string';
  const hasBody =
    Array.isArray(obj.ingredients) ||
    Array.isArray(obj.steps) ||
    Array.isArray(obj.directions) ||
    Array.isArray(obj.instructions) ||
    typeof obj.steps === 'string' ||
    typeof obj.directions === 'string';
  return hasTitle && hasBody;
}

export function parseCinnaNoneRecipeJson(
  rawText: string,
  fileName = 'recipe.cinnanone.json'
): CinnaNoneImportResult {
  const trimmed = rawText.replace(/^\uFEFF/, '').trim();
  if (!trimmed) {
    return {
      ok: false,
      recipes: [],
      error: `"${fileName}" is empty. Choose a valid .cinnanone.json or .json recipe file.`,
      warnings: [],
      detectedFormat: 'unknown',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Syntax error';
    return {
      ok: false,
      recipes: [],
      error: `Invalid JSON in "${fileName}" (${detail}). Check for missing commas, quotes, or brackets.`,
      warnings: [],
      detectedFormat: 'unknown',
    };
  }

  let candidates: unknown[] = [];
  let detectedFormat: CinnaNoneImportResult['detectedFormat'] = 'unknown';

  if (Array.isArray(parsed)) {
    detectedFormat = 'array';
    candidates = parsed;
    if (candidates.length === 0) {
      return {
        ok: false,
        recipes: [],
        error: `"${fileName}" contains an empty recipe array.`,
        warnings: [],
        detectedFormat,
      };
    }
  } else if (isPlainObject(parsed)) {
    if ('format' in parsed || 'schemaVersion' in parsed) {
      if (parsed.format !== undefined && parsed.format !== CINNANONE_RECIPE_FORMAT) {
        return {
          ok: false,
          recipes: [],
          error: `Unsupported format "${String(parsed.format)}" in "${fileName}". Expected "${CINNANONE_RECIPE_FORMAT}".`,
          warnings: [],
          detectedFormat: 'unknown',
        };
      }
      if (
        parsed.format === CINNANONE_RECIPE_FORMAT &&
        parsed.schemaVersion !== undefined &&
        parsed.schemaVersion !== CINNANONE_RECIPE_SCHEMA_VERSION
      ) {
        return {
          ok: false,
          recipes: [],
          error: `Unsupported schemaVersion "${String(parsed.schemaVersion)}" in "${fileName}". Expected version ${CINNANONE_RECIPE_SCHEMA_VERSION}.`,
          warnings: [],
          detectedFormat: 'bundle',
        };
      }
      if (parsed.format === CINNANONE_RECIPE_FORMAT) {
        if (!Array.isArray(parsed.recipes)) {
          return {
            ok: false,
            recipes: [],
            error: `Malformed bundle "${fileName}": expected a "recipes" array.`,
            warnings: [],
            detectedFormat: 'bundle',
          };
        }
        detectedFormat = 'bundle';
        candidates = parsed.recipes;
        if (candidates.length === 0) {
          return {
            ok: false,
            recipes: [],
            error: `"${fileName}" has no recipes inside its "recipes" array.`,
            warnings: [],
            detectedFormat: 'bundle',
          };
        }
      } else if (looksLikeSingleRecipe(parsed)) {
        detectedFormat = 'single';
        candidates = [parsed];
      } else {
        return {
          ok: false,
          recipes: [],
          error: `Unrecognised JSON structure in "${fileName}". Expected format "${CINNANONE_RECIPE_FORMAT}" with schemaVersion ${CINNANONE_RECIPE_SCHEMA_VERSION}.`,
          warnings: [],
          detectedFormat: 'unknown',
        };
      }
    } else if (Array.isArray(parsed.recipes)) {
      detectedFormat = 'bundle';
      candidates = parsed.recipes;
      if (candidates.length === 0) {
        return {
          ok: false,
          recipes: [],
          error: `"${fileName}" has an empty "recipes" array.`,
          warnings: [],
          detectedFormat: 'bundle',
        };
      }
    } else if (looksLikeSingleRecipe(parsed)) {
      detectedFormat = 'single';
      candidates = [parsed];
    } else {
      return {
        ok: false,
        recipes: [],
        error: `Could not find any recipes in "${fileName}". Expected a CinnaNone bundle ("format": "cinnanone-recipes", "schemaVersion": 1, "recipes": [...]), a single recipe object, or an array of recipes.`,
        warnings: [],
        detectedFormat: 'unknown',
      };
    }
  } else {
    return {
      ok: false,
      recipes: [],
      error: `Invalid recipe file "${fileName}": expected a JSON object or array.`,
      warnings: [],
      detectedFormat: 'unknown',
    };
  }

  const nowIso = new Date().toISOString();
  const idSeed = String(Date.now());
  const recipes: SavedRecipe[] = [];
  const warnings: string[] = [];

  for (let i = 0; i < candidates.length; i++) {
    const { recipe, warning } = normalizeRecipeRecord(candidates[i], i, nowIso, idSeed);
    if (recipe) {
      recipes.push(recipe);
    } else if (warning) {
      warnings.push(warning);
    }
  }

  if (recipes.length === 0) {
    return {
      ok: false,
      recipes: [],
      error:
        warnings[0] ||
        `No valid recipes were found in "${fileName}". Make sure each recipe has a title and ingredients or steps.`,
      warnings,
      detectedFormat,
    };
  }

  return {
    ok: true,
    recipes,
    warnings,
    detectedFormat,
  };
}

export async function parseCinnaNoneRecipeFile(
  input: File | string
): Promise<CinnaNoneImportResult> {
  if (typeof input === 'string') {
    return parseCinnaNoneRecipeJson(input, 'pasted-recipes.json');
  }

  const fileName = input.name || 'recipes.cinnanone.json';
  try {
    const text = await input.text();
    return parseCinnaNoneRecipeJson(text, fileName);
  } catch {
    return {
      ok: false,
      recipes: [],
      error: `Could not read "${fileName}". Make sure the file is saved locally on your device.`,
      warnings: [],
      detectedFormat: 'unknown',
    };
  }
}

export function buildCinnaNoneRecipeBundle(
  recipes: SavedRecipe[],
  appVersion?: string
): CinnaNoneRecipeBundle {
  const exportedRecipes: CinnaNoneExportedRecipe[] = recipes.map((recipe) => {
    const category =
      recipe.category ||
      classifyRecipeCategory({
        title: recipe.title,
        summary: recipe.summary,
        ingredients: recipe.ingredients,
      });

    const ingredients: CinnaNoneExportedIngredient[] = recipe.ingredients.map((ing) => {
      const exported: CinnaNoneExportedIngredient = {
        ...ing,
        name: ing.item,
      };
      if (ing.section) {
        exported.group = ing.section;
      }
      return exported;
    });

    const out: CinnaNoneExportedRecipe = {
      title: recipe.title,
      summary: recipe.summary,
      category,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      servings: recipe.servings,
      bookStatus: recipe.bookStatus,
      source: recipe.source,
      matchedUserIngredients: recipe.matchedUserIngredients || [],
      ingredients,
      steps: recipe.steps || [],
      savedAt: recipe.savedAt,
      updatedAt: recipe.updatedAt,
    };

    if (typeof recipe.rating === 'number') out.rating = recipe.rating;
    if (recipe.sourceUrl) out.sourceUrl = recipe.sourceUrl;
    if (recipe.photoUrl) out.photoUrl = recipe.photoUrl;
    if (typeof recipe.hasNonUkOrigin === 'boolean') out.hasNonUkOrigin = recipe.hasNonUkOrigin;
    if (recipe.originalTemperatureNote) {
      out.originalTemperatureNote = recipe.originalTemperatureNote;
    }
    if (recipe.originalSteps && recipe.originalSteps.length > 0) {
      out.originalSteps = recipe.originalSteps;
    }
    if (recipe.notes) out.notes = recipe.notes;
    if (recipe.taggedMembers && recipe.taggedMembers.length > 0) {
      out.taggedMembers = recipe.taggedMembers;
    }
    if (recipe.stepVariations && recipe.stepVariations.length > 0) {
      out.stepVariations = recipe.stepVariations;
    }

    return out;
  });

  const bundle: CinnaNoneRecipeBundle = {
    format: CINNANONE_RECIPE_FORMAT,
    schemaVersion: CINNANONE_RECIPE_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    recipeCount: exportedRecipes.length,
    recipes: exportedRecipes,
  };

  if (appVersion) {
    bundle.appVersion = appVersion;
  }

  return bundle;
}

export function downloadCinnaNoneBackup(
  recipes: SavedRecipe[],
  appVersion?: string
): { fileName: string; count: number; bytes: number } {
  const bundle = buildCinnaNoneRecipeBundle(recipes, appVersion);
  const json = JSON.stringify(bundle, null, 2);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `cinnanone-recipes-${dateStamp}.cinnanone.json`;
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return { fileName, count: bundle.recipeCount, bytes: blob.size };
}
