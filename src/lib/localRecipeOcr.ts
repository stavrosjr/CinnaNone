import type { RecipeIngredientItem, SavedRecipe } from '../types/allergen';
import {
  classifyRecipeCategory,
  isNaturallyVeganIngredient,
} from './recipeUtils';

export interface LocalOcrInputFile {
  id: string;
  fileName: string;
  mimeType: string;
  imageBase64?: string;
  textContent?: string;
}

const FRACTION_CHARS = '¼½¾⅓⅔⅛⅜⅝⅞';
const UNIT_PATTERN =
  '(?:kg|kgs|g|gm|gms|grams?|mg|ml|mls|l|ltr|litres?|liters?|oz|ounces?|lb|lbs|pounds?|cups?|tbsp|tbsps|tbs|tablespoons?|tsp|tsps|teaspoons?|tins?|cans?|jars?|packs?|packets?|bunches?|bunch|cloves?|slices?|pieces?|pcs|sprigs?|sticks?|pinch(?:es)?|handfuls?|dash(?:es)?|drops?|small|medium|large|heaped|level|rounded|whole|fresh)';

const AMOUNT_LINE_REGEX = new RegExp(
  `^(\\d+(?:[.,/]\\d+)?(?:\\s*[-–to]+\\s*\\d+(?:[.,/]\\d+)?)?(?:\\s*[${FRACTION_CHARS}])?(?:\\s+${UNIT_PATTERN}\\b\\.?)?|[${FRACTION_CHARS}](?:\\s+${UNIT_PATTERN}\\b\\.?)?|a\\s+(?:pinch|dash|handful|splash|drizzle|knob|squeeze|glug|bunch)\\s+of|pinch\\s+of|handful\\s+of|juice\\s+of|zest\\s+of|to\\s+taste|some|few)\\s+(.+)$`,
  'i'
);

const STANDALONE_QTY_START = new RegExp(
  `^(?:\\d|[${FRACTION_CHARS}]|(?:pinch|handful|splash|drizzle|knob|glug|squeeze)\\s+(?:of\\s+)?\\w)`,
  'i'
);

const STEP_VERB_REGEX =
  /^(?:preheat|heat|warm|melt|boil|simmer|fry|saut[eé]|roast|bake|grill|steam|poach|blend|whizz?|blitz|puree|mix|stir|whisk|beat|fold|cream|combine|add|pour|drizzle|spoon|spread|layer|top|sprinkle|season|taste|serve|chill|refrigerate|freeze|cool|rest|set|leave|allow|drain|rinse|wash|peel|chop|dice|slice|mince|grate|crush|mash|knead|roll|cut|shape|form|line|grease|butter|flour|transfer|place|put|remove|lift|turn|flip|cover|uncover|wrap|store|keep|garnish|finish|divide|arrange|press|flatten|bring|reduce|increase|lower|adjust|check|test|skim|strain|sift|toss|coat|marinate|brush|baste|scoop|drop|pipe|scatter|swirl|melt)\b/i;

const INGREDIENTS_HEADER_REGEX =
  /^(?:ingredients?|what\s+you(?:'ll|\s+will)?\s+need|you\s+(?:will\s+)?need|shopping\s+list)\s*:?$/i;

const METHOD_HEADER_REGEX =
  /^(?:method|instructions?|directions?|steps?|preparation|prep\s+method|how\s+to\s+make(?:\s+it)?|procedure)\s*:?$/i;

const NOTES_HEADER_REGEX = /^(?:notes?|tips?|recipe\s+notes?|storage|serving\s+suggestions?)\s*:?$/i;

const SERVINGS_META_REGEX = /^(?:serves?|servings?|yields?|makes?)\s*[:\-]?\s*(\d{1,2})\b/i;
const PREP_TIME_REGEX =
  /\bprep(?:aration)?(?:\s+time)?\s*[:\-]?\s*(?:(\d+)\s*(?:h|hr|hrs|hours?)\s*)?(?:(\d+)\s*(?:m|min|mins|minutes?))?\b/i;
const COOK_TIME_REGEX =
  /\b(?:cook|bake|baking|chill|total)(?:\s+time)?\s*[:\-]?\s*(?:(\d+)\s*(?:h|hr|hrs|hours?)\s*)?(?:(\d+)\s*(?:m|min|mins|minutes?))?\b/i;

function normalizeLine(raw: string): string {
  return raw
    .replace(/\r/g, '')
    .replace(/[\u2022\u2023\u25E6\u2043\u2219\u25AA\u25AB\u25CF\u25CB•·▪■□●○►▸‣]/g, '- ')
    .replace(/[|¦]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isLikelyUiNoiseLine(line: string): boolean {
  if (!line || line.length < 2) return true;
  if (/^\d{1,2}:\d{2}(?:\s?[ap]m)?$/i.test(line)) return true;
  if (/^\d{1,3}%$/.test(line)) return true;
  if (/^[\W_]+$/.test(line)) return true;
  if (/^(?:screenshot|fb_img|img_|page\s+\d+|back|share|save|like|comment|follow|print)$/i.test(line)) {
    return true;
  }
  return false;
}

function stripLeadingBullet(line: string): string {
  return line.replace(/^(?:[-–—*+]\s+|\(\d+\)\s+|\d+[.)]\s+)/, '').trim();
}

function isNumberedStep(line: string): boolean {
  return /^\d{1,2}[.)]\s+[A-Za-z]/.test(line);
}

function parseMinutesFromMatch(match: RegExpMatchArray): number | null {
  const hours = match[1] ? parseInt(match[1], 10) : 0;
  const mins = match[2] ? parseInt(match[2], 10) : 0;
  const total = hours * 60 + mins;
  return total > 0 && total <= 720 ? total : null;
}

function splitIngredientAmountAndItem(
  rawLine: string,
  section?: string
): RecipeIngredientItem {
  const cleaned = stripLeadingBullet(rawLine).replace(/\s+/g, ' ').trim();
  const match = cleaned.match(AMOUNT_LINE_REGEX);
  let amount = '';
  let item = cleaned;

  if (match) {
    const candidateAmount = match[1].trim();
    const candidateItem = match[2].replace(/^(?:of\s+)/i, '').trim();
    if (candidateItem.length >= 2) {
      amount = candidateAmount;
      item = candidateItem;
    }
  }

  const vegan = isNaturallyVeganIngredient(item);

  return {
    item: item.slice(0, 140),
    amount: amount.slice(0, 60),
    isPlantBased: vegan,
    vegetarianSwap: '',
    veganSwap: '',
    ...(section ? { section } : {}),
  };
}

function isSubSectionHeader(line: string): boolean {
  const clean = stripLeadingBullet(line).trim();
  if (!clean || clean.length > 48) return false;
  if (/^for\s+the\s+[a-z\s]{2,36}:?$/i.test(clean)) return true;
  if (clean.endsWith(':') && clean.split(/\s+/).length <= 5 && !STANDALONE_QTY_START.test(clean)) {
    return true;
  }
  return false;
}

function cleanHtmlToPlainText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&frac12;/gi, '½')
    .replace(/&frac14;/gi, '¼')
    .replace(/&frac34;/gi, '¾')
    .replace(/&deg;/gi, '°')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));
}

export function extractRawTextFromLocalFile(file: LocalOcrInputFile): string | null {
  if (file.textContent && file.textContent.trim().length > 0) {
    const isHtml =
      file.mimeType === 'text/html' || /\.(?:html?|htm)$/i.test(file.fileName);
    return isHtml ? cleanHtmlToPlainText(file.textContent) : file.textContent;
  }
  return null;
}

export function parseRecipeTextLocal(
  rawText: string,
  options?: { customTitle?: string; source?: 'ocr' | 'custom' }
): SavedRecipe {
  const preparedText = /<\/?(?:html|body|p|div|li|br)\b/i.test(rawText)
    ? cleanHtmlToPlainText(rawText)
    : rawText;

  const lines = preparedText
    .split('\n')
    .map(normalizeLine)
    .filter((line) => !isLikelyUiNoiseLine(line));

  let detectedTitle = '';
  let prepTimeMinutes = 15;
  let cookTimeMinutes = 25;
  let servings = 4;
  let section: 'none' | 'ingredients' | 'method' | 'notes' = 'none';
  let currentSubSection: string | undefined;

  const ingredients: RecipeIngredientItem[] = [];
  const steps: string[] = [];
  const notes: string[] = [];

  for (const line of lines) {
    const stripped = stripLeadingBullet(line);
    const bare = stripped.replace(/:$/, '').trim();

    if (/^title\s*:/i.test(line)) {
      const value = line.replace(/^title\s*:/i, '').trim();
      if (value && !detectedTitle) detectedTitle = value;
      continue;
    }

    if (INGREDIENTS_HEADER_REGEX.test(bare)) {
      section = 'ingredients';
      currentSubSection = undefined;
      continue;
    }
    if (METHOD_HEADER_REGEX.test(bare)) {
      section = 'method';
      currentSubSection = undefined;
      continue;
    }
    if (NOTES_HEADER_REGEX.test(bare)) {
      section = 'notes';
      currentSubSection = undefined;
      continue;
    }

    // Metadata extraction (servings / prep / cook) when not buried inside steps
    if (section !== 'method' || line.length < 48) {
      const servMatch = stripped.match(SERVINGS_META_REGEX);
      if (servMatch) {
        const parsed = parseInt(servMatch[1], 10);
        if (parsed >= 1 && parsed <= 48) {
          servings = parsed;
          if (stripped.length < 28) continue;
        }
      }
      if (/\bprep(?:aration)?\b/i.test(stripped) && /\b(?:min|hr|hour)/i.test(stripped)) {
        const pMatch = stripped.match(PREP_TIME_REGEX);
        if (pMatch) {
          const parsed = parseMinutesFromMatch(pMatch);
          if (parsed !== null) {
            prepTimeMinutes = parsed;
            if (stripped.length < 40 && !STEP_VERB_REGEX.test(stripped)) continue;
          }
        }
      }
      if (/\b(?:cook|bake|baking|chill)\b/i.test(stripped) && /\b(?:min|hr|hour)/i.test(stripped)) {
        const cMatch = stripped.match(COOK_TIME_REGEX);
        if (cMatch) {
          const parsed = parseMinutesFromMatch(cMatch);
          if (parsed !== null) {
            cookTimeMinutes = parsed;
            if (stripped.length < 40 && !STEP_VERB_REGEX.test(stripped)) continue;
          }
        }
      }
    }

    if (section === 'notes') {
      if (stripped.length >= 4) notes.push(stripped);
      continue;
    }

    if (section === 'ingredients') {
      if (isSubSectionHeader(line)) {
        currentSubSection = bare.slice(0, 40);
        continue;
      }
      // If a numbered long sentence appears while in ingredients, switch cleanly to method
      if ((isNumberedStep(line) || (STEP_VERB_REGEX.test(stripped) && stripped.length > 52)) && ingredients.length >= 2) {
        section = 'method';
        currentSubSection = undefined;
        steps.push(stripped.slice(0, 600));
        continue;
      }
      if (stripped.length >= 2) {
        ingredients.push(splitIngredientAmountAndItem(line, currentSubSection));
      }
      continue;
    }

    if (section === 'method') {
      if (isSubSectionHeader(line)) continue;
      if (stripped.length >= 5) {
        const prev = steps[steps.length - 1];
        const looksLikeContinuation =
          prev &&
          !isNumberedStep(line) &&
          !/^[-–—*+]\s+/.test(line) &&
          /^[a-z]/.test(line) &&
          !/[.!?]$/.test(prev);
        if (looksLikeContinuation) {
          steps[steps.length - 1] = `${prev} ${stripped}`.slice(0, 600);
        } else {
          steps.push(stripped.slice(0, 600));
        }
      }
      continue;
    }

    // No explicit section header yet: classify heuristically
    if (
      !detectedTitle &&
      !isNumberedStep(line) &&
      !STANDALONE_QTY_START.test(stripped) &&
      !STEP_VERB_REGEX.test(stripped) &&
      stripped.length >= 3 &&
      stripped.length <= 90 &&
      !/[.!?]$/.test(stripped)
    ) {
      detectedTitle = stripped;
      continue;
    }

    if (isSubSectionHeader(line)) {
      currentSubSection = bare.slice(0, 40);
      section = 'ingredients';
      continue;
    }

    if (isNumberedStep(line) || (STEP_VERB_REGEX.test(stripped) && stripped.length >= 24)) {
      steps.push(stripped.slice(0, 600));
      continue;
    }

    if (STANDALONE_QTY_START.test(stripped) || AMOUNT_LINE_REGEX.test(stripped) || /^[-–—*+]\s+/.test(line)) {
      ingredients.push(splitIngredientAmountAndItem(line, currentSubSection));
      continue;
    }

    // Longer prose sentences default to steps; short phrases default to ingredients
    if (stripped.split(/\s+/).length >= 8 || /[.!?]$/.test(stripped)) {
      steps.push(stripped.slice(0, 600));
    } else if (stripped.length >= 3) {
      ingredients.push(splitIngredientAmountAndItem(line, currentSubSection));
    }
  }

  const finalTitle = (options?.customTitle?.trim() || detectedTitle || 'Imported Recipe').slice(
    0,
    120
  );
  const nowIso = new Date().toISOString();
  const category = classifyRecipeCategory({
    title: finalTitle,
    summary: '',
    ingredients,
  });

  return {
    id: `book_${options?.source || 'ocr'}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title: finalTitle,
    summary:
      notes.length > 0
        ? notes.join(' ').slice(0, 220)
        : `Imported locally (${ingredients.length} ingredients, ${steps.length} steps).`,
    prepTimeMinutes: Math.min(360, prepTimeMinutes),
    cookTimeMinutes: Math.min(480, cookTimeMinutes),
    servings: Math.min(24, Math.max(1, servings)),
    category,
    matchedUserIngredients: [],
    ingredients,
    steps,
    notes: notes.length > 0 ? notes.join('\n').slice(0, 1000) : undefined,
    source: options?.source || 'ocr',
    bookStatus: 'saved',
    savedAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function recognizeFilesWithTesseract(
  files: LocalOcrInputFile[],
  options?: {
    signal?: AbortSignal;
    onProgress?: (statusText: string) => void;
  }
): Promise<Array<{ file: LocalOcrInputFile; text: string }>> {
  const results: Array<{ file: LocalOcrInputFile; text: string }> = [];
  const imageFiles = files.filter((f) => {
    const rawText = extractRawTextFromLocalFile(f);
    if (rawText !== null) return false;
    const isPdf = f.mimeType === 'application/pdf' || /\.pdf$/i.test(f.fileName);
    if (isPdf) {
      throw new Error(
        `On-device OCR cannot read PDF "${f.fileName}". Copy its text and use Paste Text, or upload screenshots of its pages.`
      );
    }
    return Boolean(f.imageBase64);
  });

  let worker: Awaited<ReturnType<typeof import('tesseract.js')['createWorker']>> | null = null;
  let activeFileLabel = '';
  const handleAbort = () => {
    if (worker) {
      void worker.terminate().catch(() => {});
      worker = null;
    }
  };
  options?.signal?.addEventListener('abort', handleAbort, { once: true });

  try {
    if (imageFiles.length > 0) {
      options?.onProgress?.('Loading on-device OCR reader (first run downloads ~10 MB)...');
      const tesseract = await import('tesseract.js');
      if (options?.signal?.aborted) {
        throw new DOMException('Request aborted', 'AbortError');
      }
      worker = await tesseract.createWorker('eng', 1, {
        logger: (msg) => {
          if (options?.signal?.aborted || !options?.onProgress) return;
          if (msg.status === 'recognizing text' && typeof msg.progress === 'number') {
            const pct = Math.round(msg.progress * 100);
            options.onProgress(`${activeFileLabel}Reading text (${pct}%)...`);
          } else if (msg.status === 'loading language traineddata') {
            options.onProgress('Loading English OCR data...');
          }
        },
      });
    }

    for (let idx = 0; idx < files.length; idx++) {
      if (options?.signal?.aborted) {
        throw new DOMException('Request aborted', 'AbortError');
      }
      const file = files[idx];
      const prefix = files.length > 1 ? `Page ${idx + 1}/${files.length} · ` : '';
      activeFileLabel = prefix;

      const textFromFile = extractRawTextFromLocalFile(file);
      if (textFromFile !== null) {
        options?.onProgress?.(`${prefix}Reading text file...`);
        results.push({ file, text: textFromFile });
        continue;
      }

      if (!file.imageBase64) continue;
      if (!worker) {
        throw new DOMException('Request aborted', 'AbortError');
      }

      const dataUrl = file.imageBase64.startsWith('data:')
        ? file.imageBase64
        : `data:${file.mimeType || 'image/jpeg'};base64,${file.imageBase64}`;

      options?.onProgress?.(`${prefix}Starting on-device OCR...`);
      const out = await worker.recognize(dataUrl);
      results.push({ file, text: out.data.text || '' });
    }

    return results;
  } finally {
    options?.signal?.removeEventListener('abort', handleAbort);
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}
