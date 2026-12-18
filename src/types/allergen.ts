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
  | 'Toiletries & Skincare'
  | 'Oral Care & Lip Balm'
  | 'Medicines & Supplements'
  | 'Other';

export type OpenFactsDatabase =
  | 'openfoodfacts'
  | 'openbeautyfacts'
  | 'openproductsfacts';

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

export type NutritionBasis = '100g' | '100ml';

export interface NutritionMetrics {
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

export interface ProductNutrition {
  basis: NutritionBasis;
  servingSize: string;
  per100: NutritionMetrics;
  perServing?: NutritionMetrics | null;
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
  lastModifiedAt?: string;
  isUserUpdated?: boolean;
  customProductType?: ProductType;
  openFactsDatabase?: OpenFactsDatabase;
  isNonFood?: boolean;
  nutrition?: ProductNutrition | null;
}

export interface NearbyShop {
  placeId: string;
  name: string;
  address: string;
  primaryTypeLabel: string;
  distanceMeters: number;
  googleMapsUri: string | null;
  storeSlug: string | null;
}

export type MainSupermarketSlug = 'asda' | 'tesco' | 'sainsburys' | 'morrisons';

export interface SupermarketCacheStatus {
  slug: MainSupermarketSlug;
  name: string;
  cachedCount: number;
  totalAvailable: number | null;
  completed: boolean;
  updatedAt: string | null;
}

export interface OfflineCacheStats {
  productCount: number;
  shopCount: number;
  radiusMeters: number | null;
  updatedAt: string | null;
  closestShop: NearbyShop | null;
  shops: NearbyShop[];
  supermarkets: Record<MainSupermarketSlug, SupermarketCacheStatus>;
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

export interface DietaryReasonItem {
  term: string;
  scope: 'vegetarian' | 'vegan' | 'both';
  reason: string;
}

export interface DietarySuitability {
  veganStatus: VeganStatus;
  vegetarianStatus: VegetarianStatus;
  nonVegetarianTerms: string[];
  nonVeganOnlyTerms: string[];
  ambiguousTerms: string[];
  definiteReasons?: DietaryReasonItem[];
  ambiguousReasons?: DietaryReasonItem[];
  summary: string;
}

export type AiDietaryFindingStatus =
  | 'not_vegetarian'
  | 'not_vegan'
  | 'maybe_not_vegetarian'
  | 'maybe_not_vegan'
  | 'suitable';

export interface AiDietaryFinding {
  ingredient: string;
  status: AiDietaryFindingStatus;
  reason: string;
  vegetarianAlternative?: string;
}

export type AiAllergenFindingStatus = 'contains_trigger' | 'possible_trigger';

export interface AiAllergenFinding {
  ingredient: string;
  matchedTriggers: string[];
  status: AiAllergenFindingStatus;
  reason: string;
  safeAlternative?: string;
}

export interface AiDietaryCheckResult {
  vegetarianStatus: 'vegetarian' | 'non_vegetarian' | 'maybe_vegetarian';
  veganStatus: 'vegan' | 'non_vegan' | 'maybe_vegan';
  allergenStatus?: 'clear' | 'possible_trigger' | 'contains_trigger';
  allergenFindings?: AiAllergenFinding[];
  summary: string;
  findings: AiDietaryFinding[];
  checkedAt: string;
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
  isNonFood: boolean;
  dietarySuitability: DietarySuitability;
}

export interface ScanHistoryItem {
  id: string;
  barcode: string;
  productName: string;
  brand: string;
  thumbnailUrl: string | null;
  productType: ProductType;
  isNonFood?: boolean;
  verdict: ScanVerdict;
  veganStatus: VeganStatus;
  vegetarianStatus: VegetarianStatus;
  matchedTriggerNames: string[];
  pantryMark?: 'none' | 'safe' | 'avoid' | 'details';
  note?: string;
  scannedAt: string;
  product: ProductData;
}

export interface PantryMark {
  barcode: string;
  productName: string;
  brand: string;
  status: 'safe' | 'avoid' | 'details';
  note: string;
  updatedAt: string;
}

export type PriceMatchTier = 'exact' | 'equivalent' | 'similar';

export interface SupermarketPriceOffer {
  storeSlug: string;
  storeName: string;
  matchedProductTitle: string;
  packSize?: string;
  matchTier: PriceMatchTier;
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
}

export interface SupermarketComparisonResponse {
  barcode: string;
  productName: string;
  brand?: string;
  quantity?: string;
  checkedAt: string;
  offers: SupermarketPriceOffer[];
}

export interface PriceSearchItem {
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
}

export interface PriceHistoryPoint {
  price: number;
  storeName: string;
  isOffer: boolean;
  loyaltyScheme: string;
  checkedAt: string;
}

export interface ShoppingListItem {
  id: string;
  title: string;
  brand: string;
  packSize: string;
  barcode: string;
  stores: string;
  imageUrl: string | null;
  source: string;
  directProductUrl?: string;
  bestStoreName: string;
  bestPrice: number | null;
  bestUnitPriceLabel?: string;
  bestLoyaltyScheme?: string;
  hasSpecialOffer?: boolean;
  offerSummary?: string;
  offerStoreName?: string;
  offerPrice?: number | null;
  lowestPriceSeen?: number | null;
  lowestPriceStore?: string;
  lowestPriceAt?: string;
  priceHistory?: PriceHistoryPoint[];
  exactCount: number;
  lastCheckedAt: string;
  createdAt: string;
}

export type RecipeMealFocus = 'any' | 'quick' | 'one_pot' | 'sweet';

export type RecipeDietarySwapMode = 'standard' | 'vegetarian' | 'vegan';

export type RecipeVariationOption = 'all' | 'meat' | 'veg';

export type MeasurementUnitDefault = 'uk' | 'original';

export const RECIPE_CATEGORIES = [
  'Mains & Dinners',
  'Pasta & Rice',
  'Breakfast & Brunch',
  'Soups & Salads',
  'Light Bites & Sides',
  'Baking & Desserts',
  'Drinks & Smoothies',
  'Sauces & Basics',
  'Copycat Recipes',
  'Other',
] as const;

export type RecipeCategory = (typeof RECIPE_CATEGORIES)[number];

export interface RecipeIngredientItem {
  item: string;
  amount: string;
  isPlantBased: boolean;
  vegetarianSwap: string;
  veganSwap: string;
  originalItem?: string;
  originalAmount?: string;
  ukEquivalentNote?: string;
  isUkConverted?: boolean;
  section?: string;
  variation?: RecipeVariationOption;
}

export interface RecipeSuggestion {
  id: string;
  title: string;
  summary: string;
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  servings: number;
  category?: RecipeCategory;
  matchedUserIngredients: string[];
  ingredients: RecipeIngredientItem[];
  steps: string[];
  stepVariations?: RecipeVariationOption[];
}

export type RecipeBookStatus = 'saved' | 'favourite' | 'try_later';

export type SavedRecipeSource = 'ai' | 'custom' | 'url' | 'ocr' | 'copycat';

export interface SavedRecipe extends RecipeSuggestion {
  bookStatus: RecipeBookStatus;
  rating?: number;
  source: SavedRecipeSource;
  sourceUrl?: string;
  photoUrl?: string;
  hasNonUkOrigin?: boolean;
  originalTemperatureNote?: string;
  originalSteps?: string[];
  notes?: string;
  taggedMembers?: HouseholdMemberTag[];
  savedAt: string;
  updatedAt: string;
}

export interface RecipeItemStorePrice {
  storeSlug: string;
  storeName: string;
  price: number;
  loyaltyPrice?: number | null;
  loyaltyScheme?: string | null;
  unitPriceLabel?: string | null;
  matchedTitle?: string;
  packSize?: string;
  storeUrl?: string;
}

export interface RecipeChecklistItem {
  id: string;
  name: string;
  amount: string;
  quantityCount?: number;
  recipeTitle: string;
  dietaryMode: RecipeDietarySwapMode;
  checked: boolean;
  addedAt: string;
  priceQuotes?: RecipeItemStorePrice[];
  priceCheckedAt?: string;
  priceStatus?: 'idle' | 'loading' | 'loaded' | 'unavailable';
  matchedProductTitle?: string;
  matchedPackSize?: string;
  forMemberId?: string;
  forMemberName?: string;
  memberColour?: FamilyMemberColorKey;
}

export interface RestockItem {
  id: string;
  name: string;
  brand: string;
  packSize: string;
  barcode: string;
  imageUrl: string | null;
  directProductUrl?: string;
  quantityCount: number;
  note: string;
  bought: boolean;
  bestStoreName: string;
  bestPrice: number | null;
  bestUnitPriceLabel?: string;
  loyaltyScheme?: string;
  loyaltyPrice?: number | null;
  matchedProductTitle?: string;
  storeQuotes?: RecipeItemStorePrice[];
  priceCheckedAt: string;
  priceStatus?: 'idle' | 'loading' | 'loaded' | 'unavailable';
  forMemberId?: string;
  forMemberName?: string;
  memberColour?: FamilyMemberColorKey;
  createdAt: string;
  updatedAt: string;
}

export type FamilyMemberPresetColorKey =
  | 'forest'
  | 'terracotta'
  | 'plum'
  | 'ocean'
  | 'amber'
  | 'slate'
  | 'rose'
  | 'teal'
  | 'indigo'
  | 'berry'
  | 'crimson'
  | 'lime';

export type FamilyMemberColorKey = FamilyMemberPresetColorKey | (string & {});

export interface FamilyList {
  listId: string;
  ownerUid: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface FamilyMember {
  listId: string;
  userId: string;
  ownerUid: string;
  displayName: string;
  colorKey: FamilyMemberColorKey;
  role: 'owner' | 'member';
  inviteCode: string;
  joinedAt: string;
  updatedAt: string;
}

export interface FamilyInvite {
  inviteCode: string;
  listId: string;
  ownerUid: string;
  listTitle: string;
  suggestedName: string;
  suggestedColor: FamilyMemberColorKey;
  createdAt: string;
}

export interface FamilyListItem {
  listId: string;
  itemId: string;
  ownerUid: string;
  addedByUid: string;
  addedByName: string;
  addedByColor: FamilyMemberColorKey;
  name: string;
  amount: string;
  quantityCount?: number;
  note: string;
  recipeTitle: string;
  checked: boolean;
  checkedByName: string;
  priceQuotes?: RecipeItemStorePrice[];
  priceCheckedAt?: string;
  priceStatus?: 'idle' | 'loading' | 'loaded' | 'unavailable';
  matchedProductTitle?: string;
  matchedPackSize?: string;
  forMemberId?: string;
  forMemberName?: string;
  assignedMemberId?: string;
  assignedMemberName?: string;
  memberColour?: FamilyMemberColorKey;
  sourceApp?: string;
  lessonTitle?: string;
  householdFamilyId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface JoinedFamilyListRef {
  userId: string;
  listId: string;
  ownerUid: string;
  title: string;
  inviteCode: string;
  displayName: string;
  colorKey: FamilyMemberColorKey;
  role: 'owner' | 'member';
  joinedAt: string;
  updatedAt: string;
}

export type CookingTimerStatus = 'running' | 'paused' | 'finished';

export interface CookingTimer {
  id: string;
  name: string;
  totalSeconds: number;
  remainingSeconds: number;
  endAtMs: number | null;
  status: CookingTimerStatus;
  recipeTitle?: string;
  stepKey?: string;
  createdAtMs: number;
}

export type HouseholdMemberRole = 'parent' | 'child' | 'member';

export interface HouseholdMemberTag {
  memberId: string;
  name: string;
}

export interface HouseholdMemberProfile {
  memberId: string;
  uid?: string;
  name: string;
  role: HouseholdMemberRole;
  colorKey?: FamilyMemberColorKey;
  colour?: string;
  avatarEmoji?: string;
}

export interface RememberThingsHousehold {
  familyId: string;
  name: string;
  inviteCode: string;
  ownerUid: string;
  memberUids: string[];
  members: HouseholdMemberProfile[];
  updatedAt: string;
}

export interface RememberThingsFoodEvent {
  eventId: string;
  familyId: string;
  type: 'food';
  title: string;
  date: string; // YYYY-MM-DD
  assignedMemberId?: string;
  assignedMemberName?: string;
  memberColour?: FamilyMemberColorKey;
  recipeId?: string;
  recipeTitle?: string;
  notes?: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}
