import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  CheckCheck,
  ExternalLink,
  Globe,
  ImagePlus,
  Images,
  Link2,
  Loader2,
  Pause,
  Play,
  Search,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { fetchApiJson } from '../lib/apiClient';
import {
  compressBase64DishPhoto,
  prepareRecipeDishPhoto,
  sanitizeRecipePhotoUrl,
  type PreparedOcrImage,
} from '../lib/imageUtils';
import { useBackHandler } from '../lib/useBackNavigation';
import type { SavedRecipe } from '../types/allergen';
import { InAppCameraModal } from './InAppCameraModal';

export type WebPhotoSourceKind = 'saved_page' | 'recipe_site' | 'open_photo' | 'pasted_url';

export interface WebPhotoCandidate {
  token: string;
  previewUrl: string;
  title: string;
  sourceDomain: string;
  sourceKind: WebPhotoSourceKind;
  pageUrl?: string;
  /** Optional inline data URL already returned when inspecting a direct pasted image link. */
  inlineImageBase64?: string;
  inlineMimeType?: string;
}

export interface PhotoAssignMeta {
  matchedSourceUrl?: string;
  sourceLabel?: string;
}

interface PendingBulkPhoto {
  id: string;
  fileName: string;
  dataUrl: string;
}

type ReviewQueueStatus =
  | 'queued'
  | 'searching'
  | 'ready'
  | 'saving'
  | 'saved'
  | 'skipped'
  | 'empty'
  | 'error';

interface ReviewQueueEntry {
  status: ReviewQueueStatus;
  candidates: WebPhotoCandidate[];
  suggestedBroadQuery?: string;
  savedNote?: string;
  error?: string;
}

interface MassAddPhotosModalProps {
  isOpen: boolean;
  recipes: SavedRecipe[];
  /** Optional single-recipe photo picker mode (when opened directly from a recipe reader/editor). */
  initialWebSearchRecipeId?: string | null;
  onAssignPhoto: (
    recipe: SavedRecipe,
    photoUrl: string | undefined,
    meta?: PhotoAssignMeta
  ) => void;
  onClose: () => void;
}

function tokenizeTitle(str: string): string[] {
  return str
    .toLowerCase()
    .replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .split(/\s+/)
    .filter(
      (w) =>
        w.length >= 3 &&
        ![
          'the',
          'and',
          'with',
          'for',
          'copycat',
          'img',
          'jpg',
          'jpeg',
          'png',
          'photo',
          'recipe',
          'pxl',
          'dji',
          'dsc',
          'screenshot',
          'whatsapp',
          'image',
        ].includes(w)
    );
}

function findBestFilenameMatch(fileName: string, candidates: SavedRecipe[]): SavedRecipe | null {
  const fileTokens = new Set(tokenizeTitle(fileName));
  if (fileTokens.size === 0) return null;

  let best: SavedRecipe | null = null;
  let bestScore = 0;

  for (const recipe of candidates) {
    const recTokens = tokenizeTitle(recipe.title);
    if (recTokens.length === 0) continue;
    let overlap = 0;
    for (const t of recTokens) {
      if (fileTokens.has(t)) overlap += 1;
    }
    if (overlap === 0) continue;
    const score = overlap / Math.max(recTokens.length, fileTokens.size);
    if ((overlap >= 2 || score >= 0.6) && score > bestScore) {
      bestScore = score;
      best = recipe;
    }
  }
  return best;
}

function extractCoreIngredientHints(recipe: SavedRecipe): string[] {
  if (!Array.isArray(recipe.ingredients) || recipe.ingredients.length === 0) return [];
  const skipStaples =
    /^(salt|sea salt|black pepper|pepper|water|boiling water|cold water|olive oil|vegetable oil|sunflower oil|oil|cooking spray|salt and pepper|sugar|caster sugar|icing sugar|butter|plain flour|self[- ]raising flour|garlic|onion)$/i;
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const ing of recipe.ingredients) {
    const cleaned = String(ing?.item || '')
      .replace(/\([^)]*\)/g, '')
      .split(',')[0]
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned.length < 3 || cleaned.length > 35) continue;
    const lower = cleaned.toLowerCase();
    if (skipStaples.test(lower) || seen.has(lower)) continue;
    seen.add(lower);
    hints.push(cleaned);
    if (hints.length >= 3) break;
  }
  return hints;
}

function buildGoogleImagesUrl(query: string): string {
  const q = query.trim();
  const searchTerm = /\brecipe\b/i.test(q) ? q : `${q} recipe`;
  return `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(searchTerm)}`;
}

export async function downloadAndCompressWebPhoto(
  candidate: WebPhotoCandidate,
  signal?: AbortSignal
): Promise<{ compressed: string; pageUrl?: string; sourceDomain?: string }> {
  if (candidate.inlineImageBase64) {
    const compressed = await compressBase64DishPhoto(
      candidate.inlineImageBase64,
      candidate.inlineMimeType || 'image/jpeg',
      signal
    );
    if (!compressed) {
      throw new Error('Could not compress that photo.');
    }
    return {
      compressed,
      pageUrl: candidate.pageUrl,
      sourceDomain: candidate.sourceDomain,
    };
  }

  const { res, data } = await fetchApiJson<{
    mimeType?: string;
    imageBase64?: string;
    pageUrl?: string;
    sourceDomain?: string;
    error?: string;
  }>('/api/recipes/fetch-photo', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: candidate.token }),
    signal,
    fallbackError:
      'That website blocked automatic photo download. Try another match or open Google Images.',
  });
  if (!res.ok || !data.imageBase64) {
    throw new Error(
      data.error ||
        'That website blocked automatic photo download. Try another match or open Google Images.'
    );
  }
  const compressed = await compressBase64DishPhoto(
    data.imageBase64,
    data.mimeType || 'image/jpeg',
    signal
  );
  if (!compressed) {
    throw new Error('Could not compress that photo.');
  }
  return {
    compressed,
    pageUrl: data.pageUrl || candidate.pageUrl,
    sourceDomain: data.sourceDomain || candidate.sourceDomain,
  };
}

export const MassAddPhotosModal: React.FC<MassAddPhotosModalProps> = ({
  isOpen,
  recipes,
  initialWebSearchRecipeId = null,
  onAssignPhoto,
  onClose,
}) => {
  const [filterMode, setFilterMode] = useState<'missing' | 'all'>('missing');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyRecipeId, setBusyRecipeId] = useState<string | null>(null);
  const [savingToken, setSavingToken] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Per-row inline web photo picker state
  const [webPickerRecipeId, setWebPickerRecipeId] = useState<string | null>(null);
  const [webSearchInput, setWebSearchInput] = useState('');
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [includeIngredients, setIncludeIngredients] = useState(false);
  const [webResults, setWebResults] = useState<WebPhotoCandidate[]>([]);
  const [suggestedBroadQuery, setSuggestedBroadQuery] = useState<string | null>(null);
  const [webSourceMode, setWebSourceMode] = useState<'search' | 'pasted_page' | 'pasted_image'>(
    'search'
  );
  const [isSearchingWeb, setIsSearchingWeb] = useState(false);
  const [inlineError, setInlineError] = useState<string | null>(null);

  // Manual backup: paste image or recipe webpage URL
  const [pasteUrlInput, setPasteUrlInput] = useState('');
  const [isInspectingUrl, setIsInspectingUrl] = useState(false);

  // Track candidate tokens whose thumbnail preview failed to load (auto-hide broken tiles)
  const [brokenTokens, setBrokenTokens] = useState<Record<string, true>>({});

  // Multi-file bulk gallery upload tray
  const [bulkTray, setBulkTray] = useState<PendingBulkPhoto[]>([]);
  const [activeBulkPhotoId, setActiveBulkPhotoId] = useState<string | null>(null);
  const [isPreparingBulk, setIsPreparingBulk] = useState(false);

  // Bulk Find & Approve queue state
  const [reviewQueue, setReviewQueue] = useState<Record<string, ReviewQueueEntry>>({});
  const [isFindingMatches, setIsFindingMatches] = useState(false);
  const [isPausedQueue, setIsPausedQueue] = useState(false);
  const [isBatchApproving, setIsBatchApproving] = useState(false);
  const [queueProgress, setQueueProgress] = useState<{
    checked: number;
    total: number;
  } | null>(null);

  // Camera target recipe
  const [cameraRecipeId, setCameraRecipeId] = useState<string | null>(null);

  const singleFileInputRef = useRef<HTMLInputElement | null>(null);
  const singleFileTargetIdRef = useRef<string | null>(null);
  const bulkFileInputRef = useRef<HTMLInputElement | null>(null);
  const queueAbortRef = useRef<AbortController | null>(null);
  const pendingQueueIdsRef = useRef<string[]>([]);
  const webSearchAbortRef = useRef<AbortController | null>(null);
  const isMountedRef = useRef(true);

  const handleClose = useCallback(() => {
    queueAbortRef.current?.abort();
    webSearchAbortRef.current?.abort();
    onClose();
  }, [onClose]);

  useBackHandler(isOpen && !cameraRecipeId, handleClose, 44);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      queueAbortRef.current?.abort();
      webSearchAbortRef.current?.abort();
    };
  }, []);

  const markTokenBroken = useCallback((token: string) => {
    setBrokenTokens((prev) => (prev[token] ? prev : { ...prev, [token]: true }));
  }, []);

  const missingCount = useMemo(
    () => recipes.filter((r) => !sanitizeRecipePhotoUrl(r.photoUrl)).length,
    [recipes]
  );

  const readyReviewCount = useMemo(
    () =>
      Object.entries(reviewQueue).filter(([, entry]) => {
        if (entry.status !== 'ready') return false;
        return entry.candidates.some((c) => !brokenTokens[c.token]);
      }).length,
    [reviewQueue, brokenTokens]
  );

  const hasAnyReviewEntries = useMemo(
    () => Object.keys(reviewQueue).length > 0,
    [reviewQueue]
  );

  const visibleRecipes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return recipes.filter((r) => {
      const hasPhoto = Boolean(sanitizeRecipePhotoUrl(r.photoUrl));
      const inReview = Boolean(reviewQueue[r.id]);
      if (filterMode === 'missing' && hasPhoto && r.id !== webPickerRecipeId && !inReview) {
        return false;
      }
      if (q && !r.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [filterMode, recipes, searchQuery, webPickerRecipeId, reviewQueue]);

  const queryServerWebPhotos = useCallback(
    async (
      query: string,
      opts?: {
        ingredients?: string[];
        sourceUrl?: string;
        signal?: AbortSignal;
      }
    ): Promise<{
      photos: WebPhotoCandidate[];
      suggestedBroadQuery?: string;
    }> => {
      const params = new URLSearchParams();
      params.set('q', query.trim());
      if (opts?.ingredients && opts.ingredients.length > 0) {
        params.set('ingredients', opts.ingredients.join(','));
      }
      if (opts?.sourceUrl && opts.sourceUrl.trim().startsWith('http')) {
        params.set('sourceUrl', opts.sourceUrl.trim().slice(0, 500));
      }
      const { res, data } = await fetchApiJson<{
        photos?: WebPhotoCandidate[];
        suggestedBroadQuery?: string;
        error?: string;
      }>(`/api/recipes/web-photos?${params.toString()}`, {
        signal: opts?.signal,
        cache: 'no-store',
        fallbackError: 'Could not search recipe photos right now.',
      });
      if (!res.ok) {
        throw new Error(data.error || 'Could not search recipe photos right now.');
      }
      return {
        photos: Array.isArray(data.photos) ? data.photos : [],
        suggestedBroadQuery:
          typeof data.suggestedBroadQuery === 'string' && data.suggestedBroadQuery.trim()
            ? data.suggestedBroadQuery.trim()
            : undefined,
      };
    },
    []
  );

  const runWebPhotoSearch = useCallback(
    async (
      recipe: SavedRecipe,
      query: string,
      opts?: { withIngredients?: boolean }
    ) => {
      const clean = query.replace(/\s+/g, ' ').trim();
      if (clean.length < 2) return;
      webSearchAbortRef.current?.abort();
      const controller = new AbortController();
      webSearchAbortRef.current = controller;

      const useIngs =
        opts?.withIngredients !== undefined ? opts.withIngredients : includeIngredients;

      setWebPickerRecipeId(recipe.id);
      setWebSearchInput(clean);
      setLastSearchedQuery(clean);
      setWebSourceMode('search');
      setWebResults([]);
      setSuggestedBroadQuery(null);
      setInlineError(null);
      setIsSearchingWeb(true);

      try {
        const result = await queryServerWebPhotos(clean, {
          ingredients: useIngs ? extractCoreIngredientHints(recipe) : undefined,
          sourceUrl:
            clean.toLowerCase() === recipe.title.trim().toLowerCase()
              ? recipe.sourceUrl
              : undefined,
          signal: controller.signal,
        });
        if (!isMountedRef.current || controller.signal.aborted) return;
        setWebResults(result.photos);
        setSuggestedBroadQuery(result.suggestedBroadQuery || null);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (isMountedRef.current) {
          setInlineError(
            err instanceof Error ? err.message : 'Could not search recipe photos right now.'
          );
        }
      } finally {
        if (isMountedRef.current && webSearchAbortRef.current === controller) {
          setIsSearchingWeb(false);
        }
      }
    },
    [includeIngredients, queryServerWebPhotos]
  );

  useEffect(() => {
    if (!isOpen) {
      queueAbortRef.current?.abort();
      webSearchAbortRef.current?.abort();
      pendingQueueIdsRef.current = [];
      setIsFindingMatches(false);
      setIsPausedQueue(false);
      setIsBatchApproving(false);
      setQueueProgress(null);
      setReviewQueue({});
      setWebPickerRecipeId(null);
      setWebResults([]);
      setSuggestedBroadQuery(null);
      setIncludeIngredients(false);
      setPasteUrlInput('');
      setInlineError(null);
      setBrokenTokens({});
      setBulkTray([]);
      setActiveBulkPhotoId(null);
      setStatusMessage(null);
      setErrorMessage(null);
      setCameraRecipeId(null);
      return;
    }

    if (initialWebSearchRecipeId) {
      const target = recipes.find((r) => r.id === initialWebSearchRecipeId);
      if (target) {
        setFilterMode('all');
        setSearchQuery(target.title);
        setIncludeIngredients(false);
        void runWebPhotoSearch(target, target.title, { withIngredients: false });
        return;
      }
    }
    setFilterMode(missingCount > 0 ? 'missing' : 'all');
    setSearchQuery('');
  }, [isOpen, initialWebSearchRecipeId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!isOpen) return null;

  const activeBulkPhoto = bulkTray.find((p) => p.id === activeBulkPhotoId) || null;

  const triggerSingleFile = (recipeId: string) => {
    singleFileTargetIdRef.current = recipeId;
    singleFileInputRef.current?.click();
  };

  const handleSingleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetId = singleFileTargetIdRef.current;
    singleFileTargetIdRef.current = null;
    if (!file || !targetId) return;
    const recipe = recipes.find((r) => r.id === targetId);
    if (!recipe) return;

    setBusyRecipeId(recipe.id);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const compressed = await prepareRecipeDishPhoto(file);
      if (!isMountedRef.current) return;
      onAssignPhoto(recipe, compressed);
      setReviewQueue((prev) =>
        prev[recipe.id]
          ? {
              ...prev,
              [recipe.id]: { status: 'saved', candidates: [], savedNote: 'Saved from device' },
            }
          : prev
      );
      setStatusMessage(`Added photo to "${recipe.title}".`);
    } catch (err) {
      if (isMountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not save that photo.');
      }
    } finally {
      if (isMountedRef.current) setBusyRecipeId(null);
    }
  };

  const handleBulkFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 25);
    e.target.value = '';
    if (files.length === 0) return;

    setIsPreparingBulk(true);
    setErrorMessage(null);
    setStatusMessage(null);

    try {
      const unmatched: PendingBulkPhoto[] = [];
      const usedRecipeIds = new Set<string>();
      const missingRecipes = recipes.filter((r) => !sanitizeRecipePhotoUrl(r.photoUrl));
      let autoMatchedCount = 0;

      for (const file of files) {
        if (!file.type.startsWith('image/')) continue;
        await new Promise((r) => setTimeout(r, 0));
        const compressed = await prepareRecipeDishPhoto(file);
        if (!isMountedRef.current) return;

        const matchPool = missingRecipes.filter((r) => !usedRecipeIds.has(r.id));
        const matched = findBestFilenameMatch(file.name, matchPool);
        if (matched) {
          usedRecipeIds.add(matched.id);
          onAssignPhoto(matched, compressed);
          autoMatchedCount += 1;
        } else {
          unmatched.push({
            id: `blk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            fileName: file.name,
            dataUrl: compressed,
          });
        }
      }

      if (!isMountedRef.current) return;

      if (unmatched.length > 0) {
        setBulkTray((prev) => {
          const next = [...prev, ...unmatched];
          if (!activeBulkPhotoId && next.length > 0) {
            setActiveBulkPhotoId(next[0].id);
          }
          return next;
        });
      }

      const parts: string[] = [];
      if (autoMatchedCount > 0) {
        parts.push(
          `Auto-matched ${autoMatchedCount} photo${autoMatchedCount === 1 ? '' : 's'} by filename`
        );
      }
      if (unmatched.length > 0) {
        parts.push(`${unmatched.length} ready in tray — tap any recipe to assign`);
      }
      if (parts.length > 0) setStatusMessage(`${parts.join(' · ')}.`);
    } catch (err) {
      if (isMountedRef.current) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not prepare selected photos.');
      }
    } finally {
      if (isMountedRef.current) setIsPreparingBulk(false);
    }
  };

  const assignActiveBulkPhotoToRecipe = (recipe: SavedRecipe) => {
    if (!activeBulkPhoto) return;
    onAssignPhoto(recipe, activeBulkPhoto.dataUrl);
    setStatusMessage(`Assigned "${activeBulkPhoto.fileName}" to "${recipe.title}".`);
    setBulkTray((prev) => {
      const next = prev.filter((p) => p.id !== activeBulkPhoto.id);
      setActiveBulkPhotoId(next[0]?.id || null);
      return next;
    });
  };

  const handleSelectWebPhoto = async (
    recipe: SavedRecipe,
    candidate: WebPhotoCandidate,
    fromQueue = false
  ) => {
    setBusyRecipeId(recipe.id);
    setSavingToken(candidate.token);
    setErrorMessage(null);
    if (!fromQueue) setInlineError(null);
    setStatusMessage(null);

    if (fromQueue) {
      setReviewQueue((prev) => {
        const cur = prev[recipe.id];
        return cur ? { ...prev, [recipe.id]: { ...cur, status: 'saving', error: undefined } } : prev;
      });
    }

    try {
      const { compressed, pageUrl, sourceDomain } = await downloadAndCompressWebPhoto(candidate);
      if (!isMountedRef.current) return;

      const hadNoSource = !String(recipe.sourceUrl || '').trim();
      const willLink =
        hadNoSource &&
        Boolean(pageUrl) &&
        (candidate.sourceKind === 'recipe_site' || candidate.sourceKind === 'saved_page');

      onAssignPhoto(recipe, compressed, {
        matchedSourceUrl: willLink ? pageUrl : undefined,
        sourceLabel: sourceDomain || candidate.sourceDomain,
      });

      const savedNote = willLink
        ? `Saved · linked ${sourceDomain || candidate.sourceDomain}`
        : `Saved from ${sourceDomain || candidate.sourceDomain}`;

      setStatusMessage(
        willLink
          ? `Saved photo for "${recipe.title}" and linked ${sourceDomain || candidate.sourceDomain}.`
          : `Saved photo for "${recipe.title}" from ${sourceDomain || candidate.sourceDomain}.`
      );

      if (fromQueue || reviewQueue[recipe.id]) {
        setReviewQueue((prev) => ({
          ...prev,
          [recipe.id]: { status: 'saved', candidates: [], savedNote },
        }));
      }

      if (!fromQueue) {
        setWebPickerRecipeId(null);
        setWebResults([]);
        setPasteUrlInput('');
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'That website blocked automatic download. Try another match.';
      if (isMountedRef.current) {
        if (fromQueue) {
          setReviewQueue((prev) => {
            const cur = prev[recipe.id];
            return cur ? { ...prev, [recipe.id]: { ...cur, status: 'ready', error: msg } } : prev;
          });
        } else {
          setInlineError(msg);
        }
      }
    } finally {
      if (isMountedRef.current) {
        setBusyRecipeId(null);
        setSavingToken(null);
      }
    }
  };

  const handleInspectPastedUrl = async (recipe: SavedRecipe) => {
    const raw = pasteUrlInput.trim();
    if (!raw) return;
    webSearchAbortRef.current?.abort();
    const controller = new AbortController();
    webSearchAbortRef.current = controller;

    setIsInspectingUrl(true);
    setInlineError(null);
    setStatusMessage(null);

    try {
      const { res, data } = await fetchApiJson<{
        kind?: 'image' | 'page';
        pageTitle?: string;
        pageUrl?: string;
        photos?: WebPhotoCandidate[];
        mimeType?: string;
        imageBase64?: string;
        error?: string;
      }>('/api/recipes/inspect-photo-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: raw }),
        signal: controller.signal,
        fallbackError: 'Could not load photos from that link.',
      });
      if (!isMountedRef.current || controller.signal.aborted) return;
      if (!res.ok) {
        throw new Error(data.error || 'Could not load photos from that link.');
      }

      const incoming = Array.isArray(data.photos) ? data.photos : [];
      if (data.kind === 'image' && incoming[0] && data.imageBase64) {
        const directCand: WebPhotoCandidate = {
          ...incoming[0],
          inlineImageBase64: data.imageBase64,
          inlineMimeType: data.mimeType || 'image/jpeg',
        };
        setWebResults([directCand]);
        setWebSourceMode('pasted_image');
        setSuggestedBroadQuery(null);
        return;
      }

      if (incoming.length === 0) {
        throw new Error(
          'No dish photos were found on that page. Try copying the direct image link instead.'
        );
      }
      setWebResults(incoming);
      setWebSourceMode('pasted_page');
      setSuggestedBroadQuery(null);
      setLastSearchedQuery(data.pageTitle || raw);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (isMountedRef.current) {
        setInlineError(
          err instanceof Error ? err.message : 'Could not load photos from that link.'
        );
      }
    } finally {
      if (isMountedRef.current) {
        setIsInspectingUrl(false);
      }
    }
  };

  // Run bulk Find & Approve queue with gentle concurrency (2 recipes at a time)
  const runQueueIds = async (idsToRun: string[], totalCount: number, alreadyChecked: number) => {
    if (idsToRun.length === 0) {
      setIsFindingMatches(false);
      setIsPausedQueue(false);
      return;
    }

    queueAbortRef.current?.abort();
    const controller = new AbortController();
    queueAbortRef.current = controller;
    pendingQueueIdsRef.current = [...idsToRun];

    setIsFindingMatches(true);
    setIsPausedQueue(false);
    setErrorMessage(null);
    setStatusMessage(null);

    let checked = alreadyChecked;
    setQueueProgress({ checked, total: totalCount });

    const recipeMap = new Map<string, SavedRecipe>(recipes.map((r) => [r.id, r]));

    const worker = async () => {
      while (!controller.signal.aborted && isMountedRef.current) {
        const nextId = pendingQueueIdsRef.current.shift();
        if (!nextId) break;
        const recipe = recipeMap.get(nextId);
        if (!recipe) continue;

        setReviewQueue((prev) => ({
          ...prev,
          [recipe.id]: { status: 'searching', candidates: [] },
        }));

        try {
          const result = await queryServerWebPhotos(recipe.title, {
            sourceUrl: recipe.sourceUrl,
            signal: controller.signal,
          });
          if (!isMountedRef.current || controller.signal.aborted) {
            pendingQueueIdsRef.current.unshift(nextId);
            setReviewQueue((prev) => ({
              ...prev,
              [recipe.id]: { status: 'queued', candidates: [] },
            }));
            break;
          }
          checked += 1;
          setQueueProgress({ checked, total: totalCount });
          setReviewQueue((prev) => ({
            ...prev,
            [recipe.id]:
              result.photos.length > 0
                ? {
                    status: 'ready',
                    candidates: result.photos.slice(0, 6),
                    suggestedBroadQuery: result.suggestedBroadQuery,
                  }
                : {
                    status: 'empty',
                    candidates: [],
                    suggestedBroadQuery: result.suggestedBroadQuery,
                  },
          }));
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            pendingQueueIdsRef.current.unshift(nextId);
            if (isMountedRef.current) {
              setReviewQueue((prev) => ({
                ...prev,
                [recipe.id]: { status: 'queued', candidates: [] },
              }));
            }
            break;
          }
          checked += 1;
          if (isMountedRef.current) {
            setQueueProgress({ checked, total: totalCount });
            setReviewQueue((prev) => ({
              ...prev,
              [recipe.id]: {
                status: 'error',
                candidates: [],
                error: err instanceof Error ? err.message : 'Search failed.',
              },
            }));
          }
        }
      }
    };

    try {
      await Promise.all([worker(), worker()]);
    } finally {
      if (isMountedRef.current && queueAbortRef.current === controller) {
        setIsFindingMatches(false);
        if (!controller.signal.aborted && pendingQueueIdsRef.current.length === 0) {
          setIsPausedQueue(false);
          setStatusMessage('Finished checking missing recipes — tap any thumbnail below to save.');
        }
      }
    }
  };

  const handleStartFindMatches = () => {
    const targets = recipes.filter((r) => !sanitizeRecipePhotoUrl(r.photoUrl)).slice(0, 20);
    if (targets.length === 0 || isFindingMatches) return;

    const initialMap: Record<string, ReviewQueueEntry> = {};
    for (const r of targets) {
      initialMap[r.id] = { status: 'queued', candidates: [] };
    }
    setReviewQueue(initialMap);
    setWebPickerRecipeId(null);
    setFilterMode('missing');
    setSearchQuery('');
    void runQueueIds(
      targets.map((r) => r.id),
      targets.length,
      0
    );
  };

  const handlePauseFindMatches = () => {
    queueAbortRef.current?.abort();
    setIsFindingMatches(false);
    setIsPausedQueue(pendingQueueIdsRef.current.length > 0);
  };

  const handleResumeFindMatches = () => {
    if (pendingQueueIdsRef.current.length === 0 || isFindingMatches) return;
    const total = queueProgress?.total || pendingQueueIdsRef.current.length;
    const checked = queueProgress?.checked || 0;
    void runQueueIds([...pendingQueueIdsRef.current], total, checked);
  };

  const handleClearReviewQueue = () => {
    queueAbortRef.current?.abort();
    pendingQueueIdsRef.current = [];
    setIsFindingMatches(false);
    setIsPausedQueue(false);
    setQueueProgress(null);
    setReviewQueue({});
  };

  const handleApproveAllTopPicks = async () => {
    if (isBatchApproving) return;
    const readyItems = recipes
      .map((r) => ({ recipe: r, entry: reviewQueue[r.id] }))
      .filter(
        (x): x is { recipe: SavedRecipe; entry: ReviewQueueEntry } =>
          x.entry?.status === 'ready' &&
          x.entry.candidates.some((c) => !brokenTokens[c.token])
      );
    if (readyItems.length === 0) return;

    setIsBatchApproving(true);
    setErrorMessage(null);
    let savedCount = 0;
    let linkedCount = 0;

    try {
      for (const { recipe, entry } of readyItems) {
        if (!isMountedRef.current) break;
        const viable = entry.candidates.filter((c) => !brokenTokens[c.token]);
        if (viable.length === 0) continue;

        setReviewQueue((prev) => ({
          ...prev,
          [recipe.id]: { ...entry, status: 'saving', error: undefined },
        }));

        let savedThis = false;
        for (const cand of viable.slice(0, 2)) {
          try {
            const { compressed, pageUrl, sourceDomain } = await downloadAndCompressWebPhoto(cand);
            if (!isMountedRef.current) return;
            const hadNoSource = !String(recipe.sourceUrl || '').trim();
            const willLink =
              hadNoSource &&
              Boolean(pageUrl) &&
              (cand.sourceKind === 'recipe_site' || cand.sourceKind === 'saved_page');

            onAssignPhoto(recipe, compressed, {
              matchedSourceUrl: willLink ? pageUrl : undefined,
              sourceLabel: sourceDomain || cand.sourceDomain,
            });
            savedCount += 1;
            if (willLink) linkedCount += 1;
            savedThis = true;
            setReviewQueue((prev) => ({
              ...prev,
              [recipe.id]: {
                status: 'saved',
                candidates: [],
                savedNote: willLink
                  ? `Saved · linked ${sourceDomain || cand.sourceDomain}`
                  : `Saved from ${sourceDomain || cand.sourceDomain}`,
              },
            }));
            break;
          } catch {
            // Try second candidate
          }
        }
        if (!savedThis && isMountedRef.current) {
          setReviewQueue((prev) => ({
            ...prev,
            [recipe.id]: {
              ...entry,
              status: 'ready',
              error: 'Top pick blocked download — tap another match or Edit search.',
            },
          }));
        }
      }

      if (isMountedRef.current) {
        const linkNote =
          linkedCount > 0 ? ` and linked ${linkedCount} source website${linkedCount === 1 ? '' : 's'}` : '';
        setStatusMessage(
          savedCount > 0
            ? `Saved ${savedCount} recipe photo${savedCount === 1 ? '' : 's'}${linkNote}.`
            : 'Could not download the top picks automatically. Try picking alternates individually.'
        );
      }
    } finally {
      if (isMountedRef.current) setIsBatchApproving(false);
    }
  };

  const handleOpenRefineFromQueue = (recipe: SavedRecipe, entry?: ReviewQueueEntry) => {
    setWebPickerRecipeId(recipe.id);
    setWebSearchInput(recipe.title);
    setLastSearchedQuery(recipe.title);
    setIncludeIngredients(false);
    setPasteUrlInput('');
    setInlineError(null);
    if (entry && entry.candidates.length > 0) {
      setWebResults(entry.candidates);
      setSuggestedBroadQuery(entry.suggestedBroadQuery || null);
      setWebSourceMode('search');
      setIsSearchingWeb(false);
    } else {
      void runWebPhotoSearch(recipe, recipe.title, { withIngredients: false });
    }
  };

  const handleCameraCaptured = async (prepared: PreparedOcrImage) => {
    const targetId = cameraRecipeId;
    setCameraRecipeId(null);
    if (!targetId) return;
    const recipe = recipes.find((r) => r.id === targetId);
    if (!recipe) return;

    setBusyRecipeId(recipe.id);
    setErrorMessage(null);
    try {
      const compressed = await compressBase64DishPhoto(
        prepared.imageBase64,
        prepared.mimeType || 'image/jpeg'
      );
      if (!compressed || !isMountedRef.current) return;
      onAssignPhoto(recipe, compressed);
      setStatusMessage(`Captured photo for "${recipe.title}".`);
    } catch {
      if (isMountedRef.current) {
        setErrorMessage('Could not save that camera photo.');
      }
    } finally {
      if (isMountedRef.current) setBusyRecipeId(null);
    }
  };

  const cameraRecipe = cameraRecipeId ? recipes.find((r) => r.id === cameraRecipeId) : null;
  const isSingleRecipeMode = Boolean(initialWebSearchRecipeId);

  const visibleInlineResults = webResults.filter((c) => !brokenTokens[c.token]);
  const recipeSiteInline = visibleInlineResults.filter((c) => c.sourceKind !== 'open_photo');
  const openPhotoInline = visibleInlineResults.filter((c) => c.sourceKind === 'open_photo');

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={isSingleRecipeMode ? 'Find recipe photo' : 'Mass-add recipe photos'}
        className="fixed inset-0 z-[65] bg-[#1E2421]/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
        onClick={handleClose}
      >
        <div
          className="w-full sm:max-w-2xl max-h-[92dvh] bg-white rounded-t-[28px] sm:rounded-[28px] border border-[#E4DFD5] shadow-2xl flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="px-4 py-3.5 bg-[#FAF7F2] border-b border-[#EAE4D9] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
                <Images className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-extrabold font-display text-[#1E2421] truncate">
                  {isSingleRecipeMode ? 'Find Recipe Web Photo' : 'Mass-Add Recipe Photos'}
                </h3>
                <p className="text-[11px] text-[#646E68] truncate tabular-nums">
                  {isSingleRecipeMode
                    ? 'Google recipe search · saves missing website link automatically'
                    : missingCount === 0
                      ? `All ${recipes.length} recipes have photos`
                      : `${missingCount} of ${recipes.length} missing a photo · Google recipe search`}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close photo manager"
              className="min-w-[40px] min-h-[40px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#EFEAE1] flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Bulk Controls Bar */}
          <div className="px-4 py-3 border-b border-[#F1ECE3] bg-white space-y-2.5 shrink-0">
            {!isSingleRecipeMode && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isPreparingBulk || isBatchApproving || recipes.length === 0}
                  onClick={() => bulkFileInputRef.current?.click()}
                  className="min-h-[42px] px-3 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  {isPreparingBulk ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      <span>Preparing photos...</span>
                    </>
                  ) : (
                    <>
                      <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                      <span>Bulk Upload from Gallery</span>
                    </>
                  )}
                </button>

                {isFindingMatches ? (
                  <button
                    type="button"
                    onClick={handlePauseFindMatches}
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-[#EFEAE1] hover:bg-[#E4DDD0] border border-[#DDD6C9] text-[#1E2421] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Pause className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
                    <span>Pause Search</span>
                  </button>
                ) : isPausedQueue ? (
                  <button
                    type="button"
                    onClick={handleResumeFindMatches}
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-[#E7F2EC] hover:bg-[#DDF0E6] border border-[#146C43]/30 text-[#0E4D30] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 shrink-0" />
                    <span>Resume Search ({pendingQueueIdsRef.current.length} left)</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isPreparingBulk || isBatchApproving || missingCount === 0}
                    onClick={handleStartFindMatches}
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] disabled:opacity-50 border border-[#DDD6C9] text-[#1E2421] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Globe className="w-3.5 h-3.5 text-[#146C43] shrink-0" />
                    <span>Find Matches to Review ({Math.min(missingCount, 20)})</span>
                  </button>
                )}
              </div>
            )}

            {/* Bulk Find & Approve Queue Progress + Quick Actions */}
            {!isSingleRecipeMode && (isFindingMatches || hasAnyReviewEntries) && (
              <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 space-y-2">
                {queueProgress && queueProgress.total > 0 && (
                  <div className="h-1.5 w-full rounded-full bg-[#EFEAE1] overflow-hidden">
                    <div
                      className="h-full bg-[#146C43] transition-all duration-300"
                      style={{
                        width: `${Math.max(
                          6,
                          Math.min(
                            100,
                            Math.round((queueProgress.checked / queueProgress.total) * 100)
                          )
                        )}%`,
                      }}
                    />
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#4B544F] font-semibold tabular-nums inline-flex items-center gap-1.5">
                    {isFindingMatches && (
                      <Loader2 className="w-3 h-3 animate-spin text-[#146C43] shrink-0" />
                    )}
                    <span>
                      {queueProgress
                        ? `Checked ${queueProgress.checked} of ${queueProgress.total}`
                        : 'Review queue'}
                      {readyReviewCount > 0 ? ` · ${readyReviewCount} ready to tap` : ''}
                      {isPausedQueue ? ' · Paused' : ''}
                    </span>
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {readyReviewCount >= 2 && (
                      <button
                        type="button"
                        disabled={isBatchApproving}
                        onClick={() => void handleApproveAllTopPicks()}
                        className="min-h-[28px] px-2.5 rounded-lg bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-[11px] font-bold inline-flex items-center gap-1 tabular-nums"
                      >
                        {isBatchApproving ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <CheckCheck className="w-3 h-3" />
                        )}
                        <span>Approve all #1 ({readyReviewCount})</span>
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={isBatchApproving}
                      onClick={handleClearReviewQueue}
                      className="font-bold text-[#646E68] hover:text-[#9E3E14] hover:underline disabled:opacity-40"
                    >
                      {isFindingMatches ? 'Stop' : 'Clear'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Unmatched Bulk Upload Tray */}
            {bulkTray.length > 0 && (
              <div className="rounded-xl bg-[#E7F2EC]/65 border border-[#146C43]/25 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-extrabold text-[#146C43] tabular-nums">
                    Selected photo tray ({bulkTray.length}) — tap a recipe below to assign
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setBulkTray([]);
                      setActiveBulkPhotoId(null);
                    }}
                    className="font-bold text-[#9E3E14] hover:underline shrink-0"
                  >
                    Clear tray
                  </button>
                </div>
                <div className="flex items-center gap-2 overflow-x-auto pb-0.5 no-scrollbar">
                  {bulkTray.map((item) => {
                    const isActive = item.id === activeBulkPhotoId;
                    return (
                      <div key={item.id} className="relative shrink-0">
                        <button
                          type="button"
                          onClick={() => setActiveBulkPhotoId(item.id)}
                          aria-label={`Select ${item.fileName} to assign`}
                          className={`w-14 h-14 rounded-xl overflow-hidden border-2 block transition-all ${
                            isActive
                              ? 'border-[#146C43] ring-2 ring-[#146C43]/30 scale-[1.03]'
                              : 'border-white opacity-80 hover:opacity-100'
                          }`}
                        >
                          <img
                            src={item.dataUrl}
                            alt={item.fileName}
                            className="w-full h-full object-cover"
                          />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setBulkTray((prev) => {
                              const next = prev.filter((p) => p.id !== item.id);
                              if (activeBulkPhotoId === item.id) {
                                setActiveBulkPhotoId(next[0]?.id || null);
                              }
                              return next;
                            })
                          }
                          aria-label={`Remove ${item.fileName} from tray`}
                          className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-[#1E2421] text-white flex items-center justify-center hover:bg-[#C85A28]"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Search + Missing/All toggle (hidden when opened for a single specific recipe) */}
            {!isSingleRecipeMode && (
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter recipes..."
                    aria-label="Filter recipes"
                    className="w-full min-h-[38px] pl-8 pr-7 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] text-xs text-[#1E2421] outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear filter"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C948F] hover:text-[#1E2421]"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div
                  role="group"
                  aria-label="Filter recipes by photo status"
                  className="inline-flex rounded-xl bg-[#EFEAE1] p-0.5 shrink-0"
                >
                  <button
                    type="button"
                    onClick={() => setFilterMode('missing')}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold tabular-nums transition-colors ${
                      filterMode === 'missing'
                        ? 'bg-white text-[#1E2421] shadow-2xs'
                        : 'text-[#646E68]'
                    }`}
                  >
                    Missing ({missingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold tabular-nums transition-colors ${
                      filterMode === 'all'
                        ? 'bg-white text-[#1E2421] shadow-2xs'
                        : 'text-[#646E68]'
                    }`}
                  >
                    All ({recipes.length})
                  </button>
                </div>
              </div>
            )}

            {statusMessage && (
              <div className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/25 px-3 py-1.5 text-[11px] font-semibold text-[#0E4D30]">
                {statusMessage}
              </div>
            )}
            {errorMessage && (
              <div
                role="alert"
                className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-3 py-1.5 text-[11px] font-semibold text-[#9E3E14]"
              >
                {errorMessage}
              </div>
            )}
          </div>

          {/* Recipe Rows */}
          <div className="p-4 overflow-y-auto flex-1 space-y-2.5">
            {visibleRecipes.length === 0 ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-6 text-center space-y-2">
                <p className="text-xs font-bold text-[#1E2421]">
                  {filterMode === 'missing' && missingCount === 0
                    ? 'Every saved recipe already has a photo!'
                    : 'No matching recipes found.'}
                </p>
                {filterMode === 'missing' && recipes.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className="min-h-[36px] px-3 rounded-xl bg-white border border-[#DDD6C9] text-xs font-bold text-[#146C43]"
                  >
                    Show All Recipes
                  </button>
                )}
              </div>
            ) : (
              visibleRecipes.map((recipe) => {
                const currentPhoto = sanitizeRecipePhotoUrl(recipe.photoUrl);
                const hasExistingSource = Boolean(String(recipe.sourceUrl || '').trim());
                const isBusy = busyRecipeId === recipe.id;
                const isWebOpen = webPickerRecipeId === recipe.id;
                const queueEntry = reviewQueue[recipe.id];
                const coreHints = extractCoreIngredientHints(recipe);
                const queueViableCandidates = queueEntry
                  ? queueEntry.candidates.filter((c) => !brokenTokens[c.token]).slice(0, 4)
                  : [];

                return (
                  <div
                    key={recipe.id}
                    className={`rounded-2xl border p-3 space-y-2.5 transition-colors ${
                      activeBulkPhoto
                        ? 'bg-white border-[#146C43]/35 hover:bg-[#E7F2EC]/25'
                        : queueEntry?.status === 'saved'
                          ? 'bg-[#FAF7F2]/80 border-[#146C43]/30'
                          : 'bg-white border-[#EAE4D9]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      {currentPhoto ? (
                        <img
                          src={currentPhoto}
                          alt={recipe.title}
                          className="w-12 h-12 rounded-xl object-cover border border-[#DDD6C9] shrink-0 bg-[#FAF7F2]"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-[#FAF7F2] border border-dashed border-[#D3CBBF] flex items-center justify-center text-[#8C948F] shrink-0">
                          <Images className="w-4 h-4" />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <div className="text-xs font-bold font-display text-[#1E2421] truncate">
                            {recipe.title}
                          </div>
                          {hasExistingSource && (
                            <span
                              title={`Linked: ${recipe.sourceUrl}`}
                              className="text-[#146C43] shrink-0"
                            >
                              <Link2 className="w-3 h-3" />
                            </span>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          {activeBulkPhoto ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => assignActiveBulkPhotoToRecipe(recipe)}
                              className="min-h-[32px] px-2.5 rounded-lg bg-[#146C43] hover:bg-[#198251] text-white text-[11px] font-extrabold inline-flex items-center gap-1"
                            >
                              <Check className="w-3 h-3" />
                              <span>Assign selected photo</span>
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                disabled={isBusy || isBatchApproving}
                                onClick={() => triggerSingleFile(recipe.id)}
                                className="min-h-[32px] px-2 rounded-lg bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#1E2421] inline-flex items-center gap-1 disabled:opacity-45"
                              >
                                <ImagePlus className="w-3 h-3 text-[#146C43]" />
                                <span>Device</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || isBatchApproving}
                                onClick={() => setCameraRecipeId(recipe.id)}
                                className="min-h-[32px] px-2 rounded-lg bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#1E2421] inline-flex items-center gap-1 disabled:opacity-45"
                              >
                                <Camera className="w-3 h-3 text-[#146C43]" />
                                <span>Camera</span>
                              </button>
                              <button
                                type="button"
                                disabled={isBusy || isBatchApproving}
                                onClick={() => {
                                  if (isWebOpen) {
                                    webSearchAbortRef.current?.abort();
                                    setWebPickerRecipeId(null);
                                    setWebResults([]);
                                    setInlineError(null);
                                  } else {
                                    setIncludeIngredients(false);
                                    setPasteUrlInput('');
                                    void runWebPhotoSearch(recipe, recipe.title, {
                                      withIngredients: false,
                                    });
                                  }
                                }}
                                className={`min-h-[32px] px-2 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-45 transition-colors ${
                                  isWebOpen
                                    ? 'bg-[#E7F2EC] border-[#146C43]/35 text-[#0E4D30]'
                                    : 'bg-[#FAF7F2] hover:bg-[#EFEAE1] border-[#DDD6C9] text-[#1E2421]'
                                }`}
                              >
                                <Globe className="w-3 h-3 text-[#146C43]" />
                                <span>Web Photo</span>
                              </button>
                              {currentPhoto && (
                                <button
                                  type="button"
                                  disabled={isBusy || isBatchApproving}
                                  onClick={() => onAssignPhoto(recipe, undefined)}
                                  aria-label={`Remove photo from ${recipe.title}`}
                                  title="Remove photo"
                                  className="min-h-[32px] px-1.5 rounded-lg text-[#9E3E14] hover:bg-[#FFF4EE] inline-flex items-center justify-center disabled:opacity-45"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                          {isBusy && !savingToken && (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43] ml-1" />
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Bulk Preview & Quick-Tap Approval Strip (when not expanded in full picker) */}
                    {queueEntry && !isWebOpen && (
                      <div className="rounded-xl bg-[#FAF7F2] border border-[#EAE4D9] p-2.5 space-y-2">
                        {queueEntry.status === 'queued' && (
                          <p className="text-[11px] text-[#646E68]">Waiting to search Google…</p>
                        )}

                        {queueEntry.status === 'searching' && (
                          <div className="space-y-2">
                            <div className="flex items-center gap-1.5 text-[11px] text-[#646E68]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
                              <span>Searching recipe sites…</span>
                            </div>
                            <div className="grid grid-cols-4 gap-2">
                              {[0, 1, 2, 3].map((idx) => (
                                <div
                                  key={idx}
                                  className="aspect-4/3 rounded-xl bg-[#EFEAE1] animate-pulse"
                                />
                              ))}
                            </div>
                          </div>
                        )}

                        {queueEntry.status === 'saved' && (
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-bold text-[#0E4D30] inline-flex items-center gap-1.5">
                              <Check className="w-3.5 h-3.5 text-[#146C43]" />
                              <span>{queueEntry.savedNote || 'Photo saved'}</span>
                            </span>
                            <button
                              type="button"
                              onClick={() => handleOpenRefineFromQueue(recipe)}
                              className="text-[#146C43] font-bold hover:underline shrink-0"
                            >
                              Swap
                            </button>
                          </div>
                        )}

                        {queueEntry.status === 'skipped' && (
                          <div className="flex items-center justify-between gap-2 text-[11px] text-[#646E68]">
                            <span>Skipped for now</span>
                            <button
                              type="button"
                              onClick={() => handleOpenRefineFromQueue(recipe, queueEntry)}
                              className="text-[#146C43] font-bold hover:underline shrink-0"
                            >
                              Show matches
                            </button>
                          </div>
                        )}

                        {(queueEntry.status === 'empty' ||
                          queueEntry.status === 'error' ||
                          (queueEntry.status === 'ready' && queueViableCandidates.length === 0)) && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span className="text-[#646E68]">
                              {queueEntry.error || 'No recipe site photos loaded automatically.'}
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <a
                                href={buildGoogleImagesUrl(recipe.title)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="font-bold text-[#146C43] hover:underline inline-flex items-center gap-1"
                              >
                                <span>Google Images</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                              <button
                                type="button"
                                onClick={() => handleOpenRefineFromQueue(recipe)}
                                className="font-bold text-[#1E2421] hover:underline"
                              >
                                Edit search
                              </button>
                            </div>
                          </div>
                        )}

                        {(queueEntry.status === 'ready' || queueEntry.status === 'saving') &&
                          queueViableCandidates.length > 0 && (
                            <>
                              <div className="flex items-center justify-between gap-2 text-[11px]">
                                <span className="font-bold text-[#1E2421]">
                                  Tap a photo to approve &amp; save
                                </span>
                                <div className="flex items-center gap-2.5 shrink-0">
                                  <button
                                    type="button"
                                    disabled={queueEntry.status === 'saving'}
                                    onClick={() => handleOpenRefineFromQueue(recipe, queueEntry)}
                                    className="font-bold text-[#146C43] hover:underline inline-flex items-center gap-1 disabled:opacity-40"
                                  >
                                    <SlidersHorizontal className="w-3 h-3" />
                                    <span>Edit search</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={queueEntry.status === 'saving'}
                                    onClick={() =>
                                      setReviewQueue((prev) => ({
                                        ...prev,
                                        [recipe.id]: { ...queueEntry, status: 'skipped' },
                                      }))
                                    }
                                    className="font-bold text-[#646E68] hover:text-[#1E2421] inline-flex items-center gap-1 disabled:opacity-40"
                                  >
                                    <SkipForward className="w-3 h-3" />
                                    <span>Skip</span>
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                                {queueViableCandidates.map((cand) => {
                                  const isSavingThis = savingToken === cand.token;
                                  const addsLink =
                                    !hasExistingSource &&
                                    Boolean(cand.pageUrl) &&
                                    (cand.sourceKind === 'recipe_site' ||
                                      cand.sourceKind === 'saved_page');

                                  return (
                                    <button
                                      key={cand.token}
                                      type="button"
                                      disabled={isBusy || isBatchApproving}
                                      onClick={() => void handleSelectWebPhoto(recipe, cand, true)}
                                      title={`${cand.title} · ${cand.sourceDomain}${addsLink ? ' (will also save recipe link)' : ''}`}
                                      className="group rounded-2xl overflow-hidden border border-[#DDD6C9] hover:border-[#146C43] bg-white text-left flex flex-col transition-colors disabled:opacity-60"
                                    >
                                      <div className="relative aspect-4/3 w-full bg-[#EFEAE1] overflow-hidden">
                                        <img
                                          src={cand.inlineImageBase64 || cand.previewUrl}
                                          alt={cand.title}
                                          loading="lazy"
                                          onError={() => markTokenBroken(cand.token)}
                                          className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-150"
                                        />
                                        {isSavingThis && (
                                          <div className="absolute inset-0 bg-white/75 flex items-center justify-center">
                                            <Loader2 className="w-5 h-5 animate-spin text-[#146C43]" />
                                          </div>
                                        )}
                                      </div>
                                      <div className="px-2 py-1 flex items-center justify-between gap-1 bg-white border-t border-[#F1ECE3]">
                                        <span className="text-[10px] font-semibold text-[#4B544F] truncate">
                                          {cand.sourceKind === 'saved_page'
                                            ? 'Saved link'
                                            : cand.sourceDomain}
                                        </span>
                                        {addsLink && (
                                          <Link2
                                            className="w-2.5 h-2.5 text-[#146C43] shrink-0"
                                            aria-label="Will save website link"
                                          />
                                        )}
                                      </div>
                                    </button>
                                  );
                                })}
                              </div>

                              {queueEntry.error && (
                                <p className="text-[11px] font-semibold text-[#9E3E14]">
                                  {queueEntry.error}
                                </p>
                              )}
                            </>
                          )}
                      </div>
                    )}

                    {/* Full Inline Web Photo Search + Paste URL + Google Images Panel */}
                    {isWebOpen && (
                      <div className="rounded-2xl bg-[#FAF7F2] border border-[#DDD6C9] p-3 space-y-2.5">
                        {/* Exact query search form */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void runWebPhotoSearch(recipe, webSearchInput);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <div className="relative flex-1 min-w-0">
                            <input
                              type="text"
                              value={webSearchInput}
                              onChange={(e) => setWebSearchInput(e.target.value)}
                              placeholder="Dish, chef, or site (e.g. BBC Good Food lemon drizzle)..."
                              aria-label="Search web recipe photos"
                              className="w-full min-h-[42px] pl-3 pr-7 rounded-xl bg-white border border-[#DDD6C9] focus:border-[#146C43] text-xs text-[#1E2421] outline-none"
                            />
                            {webSearchInput && (
                              <button
                                type="button"
                                onClick={() => setWebSearchInput('')}
                                aria-label="Clear search query"
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#8C948F] hover:text-[#1E2421]"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <button
                            type="submit"
                            disabled={
                              isSearchingWeb ||
                              isInspectingUrl ||
                              webSearchInput.trim().length < 2
                            }
                            className="min-h-[42px] px-3.5 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-50 text-white text-xs font-extrabold shrink-0 inline-flex items-center gap-1.5"
                          >
                            {isSearchingWeb ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Search className="w-3.5 h-3.5" />
                            )}
                            <span>Search</span>
                          </button>
                        </form>

                        {/* Optional key-ingredients toggle + Google Images shortcut */}
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            {coreHints.length > 0 && (
                              <button
                                type="button"
                                disabled={isSearchingWeb}
                                onClick={() => {
                                  const next = !includeIngredients;
                                  setIncludeIngredients(next);
                                  if (webSearchInput.trim().length >= 2) {
                                    void runWebPhotoSearch(recipe, webSearchInput, {
                                      withIngredients: next,
                                    });
                                  }
                                }}
                                className={`min-h-[30px] px-2.5 rounded-lg border text-[11px] font-bold inline-flex items-center gap-1 transition-colors ${
                                  includeIngredients
                                    ? 'bg-[#E7F2EC] border-[#146C43]/40 text-[#0E4D30]'
                                    : 'bg-white border-[#DDD6C9] text-[#646E68] hover:text-[#1E2421]'
                                }`}
                                title={`Adds hint: ${coreHints.join(', ')}`}
                              >
                                <Sparkles className="w-3 h-3 text-[#146C43] shrink-0" />
                                <span className="truncate max-w-[200px]">
                                  {includeIngredients
                                    ? `Using: ${coreHints.slice(0, 2).join(', ')}`
                                    : 'Include key ingredients'}
                                </span>
                              </button>
                            )}
                          </div>

                          <a
                            href={buildGoogleImagesUrl(webSearchInput || recipe.title)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[30px] px-2.5 rounded-lg bg-white hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] inline-flex items-center gap-1 shrink-0 transition-colors"
                          >
                            <span>Open Google Images</span>
                            <ExternalLink className="w-3 h-3 shrink-0" />
                          </a>
                        </div>

                        {/* Inline Manual Backup: Paste Image or Recipe Webpage URL */}
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void handleInspectPastedUrl(recipe);
                          }}
                          className="flex items-center gap-1.5"
                        >
                          <div className="relative flex-1 min-w-0">
                            <Link2 className="w-3.5 h-3.5 text-[#8C948F] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              inputMode="url"
                              autoCapitalize="none"
                              autoCorrect="off"
                              spellCheck={false}
                              value={pasteUrlInput}
                              onChange={(e) => setPasteUrlInput(e.target.value)}
                              placeholder="Paste recipe webpage or direct image URL..."
                              aria-label="Paste recipe webpage or image URL"
                              className="w-full min-h-[38px] pl-8 pr-2.5 rounded-xl bg-white border border-[#EAE4D9] focus:border-[#146C43] text-[11px] text-[#1E2421] outline-none"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={isInspectingUrl || !pasteUrlInput.trim()}
                            className="min-h-[38px] px-3 rounded-xl bg-[#EFEAE1] hover:bg-[#E4DDD0] disabled:opacity-45 border border-[#DDD6C9] text-[#1E2421] text-[11px] font-bold shrink-0 inline-flex items-center gap-1"
                          >
                            {isInspectingUrl ? (
                              <Loader2 className="w-3 h-3 animate-spin text-[#146C43]" />
                            ) : null}
                            <span>Fetch URL</span>
                          </button>
                        </form>

                        {inlineError && (
                          <div
                            role="alert"
                            className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-2.5 py-2 text-[11px] font-semibold text-[#9E3E14]"
                          >
                            {inlineError}
                          </div>
                        )}

                        {/* Search Loading Skeleton */}
                        {isSearchingWeb || isInspectingUrl ? (
                          <div className="space-y-2 pt-1">
                            <div className="flex items-center gap-2 text-[11px] text-[#646E68]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
                              <span>
                                {isInspectingUrl
                                  ? 'Reading dish photos from that link…'
                                  : `Searching recipe sites for “${lastSearchedQuery}”…`}
                              </span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {[0, 1, 2, 3].map((idx) => (
                                <div
                                  key={idx}
                                  className="rounded-2xl overflow-hidden border border-[#EAE4D9] bg-white"
                                >
                                  <div className="aspect-4/3 bg-[#EFEAE1] animate-pulse" />
                                  <div className="h-6 px-2 flex items-center">
                                    <div className="h-2.5 w-2/3 rounded bg-[#EFEAE1] animate-pulse" />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        ) : visibleInlineResults.length === 0 ? (
                          <div className="rounded-xl bg-white border border-[#EAE4D9] p-4 text-center space-y-2.5">
                            <p className="text-[11px] text-[#4B544F] font-semibold">
                              No photos matched &ldquo;{lastSearchedQuery || webSearchInput}&rdquo;.
                            </p>
                            <div className="flex flex-wrap items-center justify-center gap-2">
                              {suggestedBroadQuery && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runWebPhotoSearch(recipe, suggestedBroadQuery)
                                  }
                                  className="min-h-[34px] px-3 rounded-xl bg-[#E7F2EC] hover:bg-[#DDF0E6] text-[#0E4D30] text-[11px] font-bold"
                                >
                                  Try &ldquo;{suggestedBroadQuery}&rdquo;
                                </button>
                              )}
                              <a
                                href={buildGoogleImagesUrl(webSearchInput || recipe.title)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="min-h-[34px] px-3 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1"
                              >
                                <span>Search Google Images</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                            <p className="text-[10px] text-[#646E68]">
                              Copy any recipe webpage link or image address from Google Images and
                              paste it in the URL box above.
                            </p>
                          </div>
                        ) : (
                          <div className="space-y-2.5 pt-0.5">
                            {/* Recipe Website Matches / Pasted Page / Pasted Image */}
                            {recipeSiteInline.length > 0 && (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#646E68]">
                                    {webSourceMode === 'pasted_image'
                                      ? 'Pasted image preview'
                                      : webSourceMode === 'pasted_page'
                                        ? `Photos on pasted page (${recipeSiteInline.length})`
                                        : `Recipe website matches (${recipeSiteInline.length})`}
                                  </span>
                                  {!hasExistingSource &&
                                    recipeSiteInline.some((c) => Boolean(c.pageUrl)) && (
                                      <span className="text-[10px] text-[#146C43] font-semibold inline-flex items-center gap-1">
                                        <Link2 className="w-2.5 h-2.5" />
                                        <span>Links missing source</span>
                                      </span>
                                    )}
                                </div>

                                <div
                                  className={
                                    webSourceMode === 'pasted_image'
                                      ? 'max-w-[240px]'
                                      : 'grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2'
                                  }
                                >
                                  {recipeSiteInline.map((cand) => {
                                    const isSavingThis = savingToken === cand.token;
                                    const addsLink =
                                      !hasExistingSource &&
                                      Boolean(cand.pageUrl) &&
                                      (cand.sourceKind === 'recipe_site' ||
                                        cand.sourceKind === 'saved_page');

                                    return (
                                      <button
                                        key={cand.token}
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleSelectWebPhoto(recipe, cand)}
                                        title={`${cand.title} · ${cand.sourceDomain}`}
                                        className="group w-full rounded-2xl overflow-hidden border border-[#DDD6C9] hover:border-[#146C43] bg-white text-left flex flex-col transition-colors disabled:opacity-60"
                                      >
                                        <div className="relative aspect-4/3 w-full bg-[#EFEAE1] overflow-hidden">
                                          <img
                                            src={cand.inlineImageBase64 || cand.previewUrl}
                                            alt={cand.title}
                                            loading="lazy"
                                            onError={() => markTokenBroken(cand.token)}
                                            className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-150"
                                          />
                                          {isSavingThis && (
                                            <div className="absolute inset-0 bg-white/75 flex items-center justify-center">
                                              <Loader2 className="w-5 h-5 animate-spin text-[#146C43]" />
                                            </div>
                                          )}
                                        </div>
                                        <div className="px-2 py-1.5 bg-white border-t border-[#F1ECE3] space-y-0.5">
                                          <div className="text-[10px] font-bold text-[#1E2421] truncate">
                                            {cand.title}
                                          </div>
                                          <div className="flex items-center justify-between gap-1">
                                            <span className="text-[10px] text-[#646E68] truncate">
                                              {cand.sourceKind === 'saved_page'
                                                ? 'From saved link'
                                                : cand.sourceDomain}
                                            </span>
                                            {addsLink && (
                                              <Link2
                                                className="w-2.5 h-2.5 text-[#146C43] shrink-0"
                                                aria-label="Also saves website link"
                                              />
                                            )}
                                          </div>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Open Photo Fallback Section */}
                            {openPhotoInline.length > 0 && (
                              <div
                                className={`space-y-1.5 ${
                                  recipeSiteInline.length > 0
                                    ? 'pt-2 border-t border-[#EAE4D9]'
                                    : ''
                                }`}
                              >
                                <span className="text-[10px] font-bold uppercase tracking-wider text-[#646E68] block">
                                  Open photo fallback ({openPhotoInline.length})
                                </span>
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                  {openPhotoInline.map((cand) => {
                                    const isSavingThis = savingToken === cand.token;
                                    return (
                                      <button
                                        key={cand.token}
                                        type="button"
                                        disabled={isBusy}
                                        onClick={() => void handleSelectWebPhoto(recipe, cand)}
                                        title={`${cand.title} · ${cand.sourceDomain}`}
                                        className="group w-full rounded-2xl overflow-hidden border border-[#DDD6C9] hover:border-[#146C43] bg-white text-left flex flex-col transition-colors disabled:opacity-60"
                                      >
                                        <div className="relative aspect-4/3 w-full bg-[#EFEAE1] overflow-hidden">
                                          <img
                                            src={cand.previewUrl}
                                            alt={cand.title}
                                            loading="lazy"
                                            onError={() => markTokenBroken(cand.token)}
                                            className="w-full h-full object-cover group-hover:scale-[1.04] transition-transform duration-150"
                                          />
                                          {isSavingThis && (
                                            <div className="absolute inset-0 bg-white/75 flex items-center justify-center">
                                              <Loader2 className="w-5 h-5 animate-spin text-[#146C43]" />
                                            </div>
                                          )}
                                        </div>
                                        <div className="px-2 py-1.5 bg-white border-t border-[#F1ECE3] space-y-0.5">
                                          <div className="text-[10px] font-bold text-[#1E2421] truncate">
                                            {cand.title}
                                          </div>
                                          <div className="text-[10px] text-[#646E68] truncate">
                                            {cand.sourceDomain}
                                          </div>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}

                            {/* Broader suggestion hint when only 1-2 matches appeared */}
                            {suggestedBroadQuery && webSourceMode === 'search' && (
                              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[10px] text-[#646E68]">
                                <span>Want more options?</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void runWebPhotoSearch(recipe, suggestedBroadQuery)
                                  }
                                  className="font-bold text-[#146C43] hover:underline"
                                >
                                  Search &ldquo;{suggestedBroadQuery}&rdquo;
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-3 bg-[#FAF7F2] border-t border-[#EAE4D9] flex items-center justify-between gap-2 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <span className="text-[11px] text-[#646E68] truncate">
              {isSingleRecipeMode
                ? 'Add a chef or site name to pinpoint printed recipes.'
                : 'Tip: Include a website name (e.g. BBC Good Food) to match printed recipes.'}
            </span>
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[40px] px-4 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold shrink-0"
            >
              Done
            </button>
          </div>
        </div>

        <input
          ref={singleFileInputRef}
          type="file"
          accept="image/*"
          onChange={handleSingleFileSelected}
          className="hidden"
          aria-label="Choose recipe photo"
        />
        <input
          ref={bulkFileInputRef}
          type="file"
          accept="image/*"
          multiple
          onChange={handleBulkFilesSelected}
          className="hidden"
          aria-label="Bulk choose recipe photos"
        />
      </div>

      <InAppCameraModal
        isOpen={Boolean(cameraRecipeId)}
        title={cameraRecipe ? `Photo: ${cameraRecipe.title}` : 'Take Dish Photo'}
        subtitle="Frame the finished dish clearly, then tap shutter."
        maxEdge={960}
        quality={0.78}
        onCapture={(prepared) => void handleCameraCaptured(prepared)}
        onClose={() => setCameraRecipeId(null)}
      />
    </>
  );
};
