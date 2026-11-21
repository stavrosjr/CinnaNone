export type TriggerKind = 'allergy' | 'intolerance';

export type DietaryPreference = 'none' | 'vegetarian' | 'vegan';

export type VeganStatus = 'vegan' | 'non_vegan' | 'maybe_vegan' | 'unknown';
export type VegetarianStatus =
  | 'vegetarian'
  | 'non_vegetarian'
  | 'maybe_vegetarian'
  | 'unknown';

export type ProductType =
  | 'Biscuits & Cakes'
  | 'Bread & Bakery'
  | 'Cereals & Breakfast'
  | 'Chocolate & Confectionery'
  | 'Sauces & Condiments'
  | 'Dairy & Alternatives'
  | 'Snacks & Crisps'
  | 'Drinks & Teas'
  | 'Meals & Ready Foods'
  | 'Baking & Pantry'
  | 'Other';

export type MatchSeverity = 'direct' | 'hidden_risk' | 'may_contain';

export type ScanVerdict =
  | 'avoid'
  | 'hidden_risk'
  | 'may_contain'
  | 'safe'
  | 'unknown';

export interface AllergenTrigger {
  id: string;
  name: string;
  kind: TriggerKind;
  isCustom: boolean;
  enabled: boolean;
  description: string;
  directKeywords: string[];
  hiddenRiskKeywords: string[];
  offTags: string[];
  exclusions?: string[];
  customAliases?: string[];
}

export interface UserProfile {
  id: string;
  name: string;
  dietaryPreference: DietaryPreference;
  flagMayContain: boolean;
  flagHiddenRisks: boolean;
  triggers: AllergenTrigger[];
}

export interface ProductData {
  barcode: string;
  name: string;
  brand: string;
  quantity: string;
  imageUrl: string | null;
  thumbnailUrl: string | null;
  ingredientsText: string;
  allergensText: string;
  allergensTags: string[];
  tracesText: string;
  tracesTags: string[];
  ingredientsAnalysisTags?: string[];
  labelsTags?: string[];
  categories: string;
  categoriesTags?: string[];
  stores: string;
  isUkListed: boolean;
  openFoodFactsUrl: string;
}

export interface TriggerMatch {
  triggerId: string;
  triggerName: string;
  triggerKind: TriggerKind | 'dietary';
  severity: MatchSeverity;
  matchedTerms: string[];
  source: 'ingredients' | 'allergen_tag' | 'traces' | 'dietary_analysis';
  note?: string;
}

export interface HighlightSegment {
  text: string;
  severity: MatchSeverity | null;
  triggerNames: string[];
}

export interface DietarySuitability {
  veganStatus: VeganStatus;
  vegetarianStatus: VegetarianStatus;
  nonVegetarianTerms: string[];
  nonVeganOnlyTerms: string[];
  ambiguousTerms: string[];
  summary: string;
}

export interface AnalysisResult {
  verdict: ScanVerdict;
  cleanedIngredientsText: string;
  matches: TriggerMatch[];
  segments: HighlightSegment[];
  hasIngredients: boolean;
  profileName: string;
  activeTriggerCount: number;
  productType: ProductType;
  dietarySuitability: DietarySuitability;
}

export interface ScanHistoryItem {
  id: string;
  barcode: string;
  productName: string;
  brand: string;
  thumbnailUrl: string | null;
  productType: ProductType;
  verdict: ScanVerdict;
  veganStatus: VeganStatus;
  vegetarianStatus: VegetarianStatus;
  matchedTriggerNames: string[];
  pantryMark?: 'none' | 'safe' | 'avoid';
  note?: string;
  scannedAt: string;
  product: ProductData;
}

export interface PantryMark {
  barcode: string;
  productName: string;
  brand: string;
  status: 'safe' | 'avoid';
  note: string;
  updatedAt: string;
}
