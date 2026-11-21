import { ALLERGEN_PRESETS, classifyProductType, createDefaultProfile } from './allergenEngine';
import type { PantryMark, ScanHistoryItem, UserProfile } from '../types/allergen';

const PROFILES_KEY = 'cinnanone_profiles_v2';
const ACTIVE_PROFILE_KEY = 'cinnanone_active_profile_v2';
const HISTORY_KEY = 'cinnanone_history_v2';
const PANTRY_KEY = 'cinnanone_pantry_v2';

export function hydrateProfile(raw: Partial<UserProfile> & { triggers?: UserProfile['triggers'] }): UserProfile {
  const existingMap = new Map((raw.triggers || []).map((t) => [t.id, t]));
  const mergedPresets = ALLERGEN_PRESETS.map((preset) => {
    const saved = existingMap.get(preset.id);
    return {
      id: preset.id,
      name: preset.name,
      kind: saved?.kind ?? preset.defaultKind,
      isCustom: false,
      enabled: saved ? Boolean(saved.enabled) : preset.defaultEnabled,
      description: preset.description,
      directKeywords: [...preset.directKeywords],
      hiddenRiskKeywords: [...preset.hiddenRiskKeywords],
      offTags: [...preset.offTags],
      exclusions: preset.exclusions ? [...preset.exclusions] : [],
      customAliases: saved?.customAliases ?? [],
    };
  });

  const customTriggers = (raw.triggers || []).filter((t) => t.isCustom);

  return {
    id: raw.id || 'default-profile',
    name: raw.name || 'My Dietary Profile',
    dietaryPreference:
      raw.dietaryPreference === 'vegetarian' || raw.dietaryPreference === 'vegan'
        ? raw.dietaryPreference
        : 'none',
    flagMayContain: typeof raw.flagMayContain === 'boolean' ? raw.flagMayContain : true,
    flagHiddenRisks: typeof raw.flagHiddenRisks === 'boolean' ? raw.flagHiddenRisks : true,
    triggers: [...mergedPresets, ...customTriggers],
  };
}

export function loadProfiles(): UserProfile[] {
  try {
    const raw =
      localStorage.getItem(PROFILES_KEY) ||
      localStorage.getItem('labelguard_uk_profiles_v1');
    if (!raw) return [createDefaultProfile()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createDefaultProfile()];
    }
    return parsed.map(hydrateProfile);
  } catch {
    return [createDefaultProfile()];
  }
}

export function saveProfiles(profiles: UserProfile[]): void {
  try {
    localStorage.setItem(PROFILES_KEY, JSON.stringify(profiles));
  } catch {
    // Ignore quota errors
  }
}

export function loadActiveProfileId(profiles: UserProfile[]): string {
  try {
    const saved =
      localStorage.getItem(ACTIVE_PROFILE_KEY) ||
      localStorage.getItem('labelguard_uk_active_profile_v1');
    if (saved && profiles.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // Ignore storage errors
  }
  return profiles[0]?.id || 'default-profile';
}

export function saveActiveProfileId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_PROFILE_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export function loadHistory(): ScanHistoryItem[] {
  try {
    const raw =
      localStorage.getItem(HISTORY_KEY) ||
      localStorage.getItem('labelguard_uk_history_v1');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ({
      ...item,
      productType: item.productType || classifyProductType(item.product || { categories: '', name: item.productName || '' }),
      veganStatus: item.veganStatus || 'unknown',
      vegetarianStatus: item.vegetarianStatus || 'unknown',
    }));
  } catch {
    return [];
  }
}

export function saveHistory(items: ScanHistoryItem[]): void {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadPantryMarks(): Record<string, PantryMark> {
  try {
    const raw =
      localStorage.getItem(PANTRY_KEY) ||
      localStorage.getItem('labelguard_uk_pantry_v1');
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePantryMarks(marks: Record<string, PantryMark>): void {
  try {
    localStorage.setItem(PANTRY_KEY, JSON.stringify(marks));
  } catch {
    // Ignore storage errors
  }
}
