import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  createCustomTrigger,
  createDefaultProfile,
  getSuggestedAliasesForIngredient,
} from '../lib/allergenEngine';
import {
  clearOffCredentials,
  loadOffCredentials,
  saveOffCredentials,
  subscribeOffCredentials,
  type OffCredentials,
} from '../lib/offAuth';
import {
  FAMILY_MEMBER_COLOR_OPTIONS,
  getFamilyMemberColorStyle,
  normalizeHexColorInput,
} from '../lib/storage';
import { useBackHandler } from '../lib/useBackNavigation';
import type {
  DietaryPreference,
  FamilyMemberColorKey,
  HouseholdMemberProfile,
  MeasurementUnitDefault,
  RememberThingsHousehold,
  TriggerKind,
  UserProfile,
} from '../types/allergen';

interface ProfileManagerProps {
  profiles: UserProfile[];
  activeProfile: UserProfile;
  isFirstRunSetup?: boolean;
  onCompleteFirstRunSetup?: () => void;
  onDone?: () => void;
  defaultMeasurementUnit?: MeasurementUnitDefault;
  onChangeDefaultMeasurementUnit?: (unit: MeasurementUnitDefault) => void;
  onSelectProfile: (profileId: string) => void;
  onUpdateProfile: (updated: UserProfile) => void;
  onCreateProfile: (newProfile: UserProfile) => void;
  onDeleteProfile: (profileId: string) => void;
  isSignedIn?: boolean;
  authEmail?: string | null;
  authDisplayName?: string | null;
  onSignIn?: () => void;
  household?: RememberThingsHousehold | null;
  householdLoading?: boolean;
  householdError?: string | null;
  onJoinHousehold?: (inviteCode: string, displayName?: string) => Promise<RememberThingsHousehold>;
  onCreateHousehold?: (familyName: string, ownerName?: string) => Promise<RememberThingsHousehold>;
  onLeaveHousehold?: () => Promise<void>;
  onUpdateHouseholdMemberColor?: (
    memberId: string,
    colour: FamilyMemberColorKey
  ) => Promise<void>;
}

export const ProfileManager: React.FC<ProfileManagerProps> = ({
  profiles,
  activeProfile,
  isFirstRunSetup = false,
  onCompleteFirstRunSetup,
  onDone,
  defaultMeasurementUnit = 'uk',
  onChangeDefaultMeasurementUnit,
  onSelectProfile,
  onUpdateProfile,
  onCreateProfile,
  onDeleteProfile,
  isSignedIn = false,
  authEmail = null,
  authDisplayName = null,
  onSignIn,
  household = null,
  householdLoading = false,
  householdError = null,
  onJoinHousehold,
  onCreateHousehold,
  onLeaveHousehold,
  onUpdateHouseholdMemberColor,
}) => {
  const [isAllergensExpanded, setIsAllergensExpanded] = useState<boolean>(
    () => Boolean(isFirstRunSetup)
  );
  const [newProfileName, setNewProfileName] = useState('');
  const [showNewProfileModal, setShowNewProfileModal] = useState(false);
  const [showAddCustomModal, setShowAddCustomModal] = useState(false);
  const [showOffAccountModal, setShowOffAccountModal] = useState(false);

  // RememberThings Household linking state
  const [householdMode, setHouseholdMode] = useState<'join' | 'create'>('join');
  const [joinInviteCode, setJoinInviteCode] = useState('');
  const [joinDisplayName, setJoinDisplayName] = useState('');
  const [createFamilyName, setCreateFamilyName] = useState('');
  const [createOwnerName, setCreateOwnerName] = useState('');
  const [householdBusy, setHouseholdBusy] = useState(false);
  const [householdActionError, setHouseholdActionError] = useState<string | null>(null);
  const [householdActionNotice, setHouseholdActionNotice] = useState<string | null>(null);
  const [copiedHouseholdCode, setCopiedHouseholdCode] = useState(false);
  const [confirmLeaveHousehold, setConfirmLeaveHousehold] = useState(false);
  const [memberHexDrafts, setMemberHexDrafts] = useState<Record<string, string>>({});
  const [savingMemberColorId, setSavingMemberColorId] = useState<string | null>(null);
  const [openPresetsMemberId, setOpenPresetsMemberId] = useState<string | null>(null);

  useEffect(() => {
    if (!household?.members) {
      setMemberHexDrafts({});
      return;
    }
    const next: Record<string, string> = {};
    for (const m of household.members) {
      next[m.memberId] = getFamilyMemberColorStyle(m.colour || m.colorKey).swatchHex;
    }
    setMemberHexDrafts(next);
  }, [household?.members]);

  const commitHouseholdMemberColor = async (
    member: HouseholdMemberProfile,
    nextRawColor: FamilyMemberColorKey
  ) => {
    if (!onUpdateHouseholdMemberColor) return;
    const targetHex = getFamilyMemberColorStyle(nextRawColor).swatchHex;
    setMemberHexDrafts((prev) => ({ ...prev, [member.memberId]: targetHex }));
    setSavingMemberColorId(member.memberId);
    setHouseholdActionError(null);
    try {
      await onUpdateHouseholdMemberColor(member.memberId, targetHex);
      setHouseholdActionNotice(`Updated ${member.name}'s colour to ${targetHex}.`);
    } catch (err) {
      setHouseholdActionError(
        err instanceof Error ? err.message : `Could not update ${member.name}'s colour.`
      );
      setMemberHexDrafts((prev) => ({
        ...prev,
        [member.memberId]: getFamilyMemberColorStyle(member.colour || member.colorKey).swatchHex,
      }));
    } finally {
      setSavingMemberColorId((prev) => (prev === member.memberId ? null : prev));
    }
  };

  useBackHandler(showNewProfileModal, () => setShowNewProfileModal(false), 30);
  useBackHandler(showAddCustomModal, () => setShowAddCustomModal(false), 30);
  useBackHandler(showOffAccountModal, () => setShowOffAccountModal(false), 30);

  const [customName, setCustomName] = useState('');
  const [customKind, setCustomKind] = useState<TriggerKind>('intolerance');
  const [customAliases, setCustomAliases] = useState('');
  const [suggestedAliases, setSuggestedAliases] = useState<string[]>([]);
  const [selectedSuggestions, setSelectedSuggestions] = useState<string[]>([]);
  const [isLoadingAliases, setIsLoadingAliases] = useState(false);
  const [aliasNotice, setAliasNotice] = useState<string | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);

  const [expandedTriggerId, setExpandedTriggerId] = useState<string | null>(null);
  const [editingCustomId, setEditingCustomId] = useState<string | null>(null);
  const [editingTermsText, setEditingTermsText] = useState('');
  const [editingExtraAliases, setEditingExtraAliases] = useState<string[]>([]);
  const [isLoadingEditAliases, setIsLoadingEditAliases] = useState(false);

  // Open Food Facts Account State
  const [offCreds, setOffCreds] = useState<OffCredentials | null>(() =>
    loadOffCredentials()
  );
  const [offUsernameInput, setOffUsernameInput] = useState('');
  const [offPasswordInput, setOffPasswordInput] = useState('');
  const [offLoginBusy, setOffLoginBusy] = useState(false);
  const [offLoginError, setOffLoginError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeOffCredentials(setOffCreds);
  }, []);

  useEffect(() => {
    const defaultName = authDisplayName?.split(' ')[0] || activeProfile.name || '';
    if (!joinDisplayName && defaultName) {
      setJoinDisplayName(defaultName);
    }
    if (!createOwnerName && defaultName) {
      setCreateOwnerName(defaultName);
    }
  }, [authDisplayName, activeProfile.name, joinDisplayName, createOwnerName]);

  useEffect(() => {
    if (isFirstRunSetup) {
      setIsAllergensExpanded(true);
    }
  }, [isFirstRunSetup]);

  useEffect(() => {
    if (!showNewProfileModal && !showAddCustomModal && !showOffAccountModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowNewProfileModal(false);
        setShowAddCustomModal(false);
        setShowOffAccountModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showNewProfileModal, showAddCustomModal, showOffAccountModal]);

  const handleOffSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const username = offUsernameInput.trim();
    const password = offPasswordInput;
    if (!username || !password) {
      setOffLoginError('Enter both your Open Food Facts username and password.');
      return;
    }

    setOffLoginBusy(true);
    setOffLoginError(null);
    try {
      const res = await fetch('/api/openfoodfacts/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        username?: string;
        verifiedAt?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(
          data.error || 'Could not verify those Open Food Facts credentials.'
        );
      }

      const saved: OffCredentials = {
        username: data.username || username,
        password,
        verifiedAt: data.verifiedAt || new Date().toISOString(),
      };
      saveOffCredentials(saved);
      setOffCreds(saved);
      setOffUsernameInput('');
      setOffPasswordInput('');
    } catch (err) {
      setOffLoginError(
        err instanceof Error ? err.message : 'Open Food Facts sign-in failed.'
      );
    } finally {
      setOffLoginBusy(false);
    }
  };

  const handleOffSignOut = () => {
    clearOffCredentials();
    setOffCreds(null);
    setOffLoginError(null);
  };

  const enabledTriggers = activeProfile.triggers.filter((t) => t.enabled);
  const customTriggers = activeProfile.triggers.filter((t) => t.isCustom);
  const presetTriggers = activeProfile.triggers.filter((t) => !t.isCustom);
  const nonFoodPresetIds = new Set(['fragrance_allergens', 'cosmetic_sensitizers']);
  const foodPresetTriggers = presetTriggers.filter((t) => !nonFoodPresetIds.has(t.id));
  const nonFoodPresetTriggers = presetTriggers.filter((t) => nonFoodPresetIds.has(t.id));

  const handleCustomNameChange = (value: string) => {
    setCustomName(value);
    setAliasNotice(null);
    const nextSuggested = getSuggestedAliasesForIngredient(value);
    setSuggestedAliases(nextSuggested);
    setSelectedSuggestions(nextSuggested);
  };

  const handleFindMoreAlternatives = async () => {
    const trimmed = customName.trim();
    if (trimmed.length < 2) {
      setCustomError('Enter an ingredient name first to look up alternative names.');
      return;
    }
    setCustomError(null);
    setAliasNotice(null);
    setIsLoadingAliases(true);

    try {
      const res = await fetch('/api/ingredient-aliases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredient: trimmed }),
      });
      const data = (await res.json()) as { error?: string; aliases?: string[] };
      if (!res.ok) {
        throw new Error(data.error || 'Could not look up alternative ingredient names.');
      }

      const incoming = Array.isArray(data.aliases) ? data.aliases : [];
      const merged = Array.from(new Set([...suggestedAliases, ...incoming])).slice(0, 14);
      setSuggestedAliases(merged);
      setSelectedSuggestions((prev) =>
        Array.from(new Set([...prev, ...incoming])).slice(0, 14)
      );

      if (incoming.length === 0) {
        setAliasNotice('No extra label aliases found beyond what is listed.');
      }
    } catch (err) {
      setAliasNotice(
        err instanceof Error ? err.message : 'Could not fetch alternative ingredient names.'
      );
    } finally {
      setIsLoadingAliases(false);
    }
  };

  const handleFindAlternativesForExisting = async (ingredientName: string, currentTermsText: string) => {
    setIsLoadingEditAliases(true);
    try {
      const res = await fetch('/api/ingredient-aliases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ingredient: ingredientName }),
      });
      const data = (await res.json()) as { error?: string; aliases?: string[] };
      if (!res.ok) {
        throw new Error(data.error || 'Could not look up alternatives.');
      }
      const existingSet = new Set(
        currentTermsText
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );
      const local = getSuggestedAliasesForIngredient(ingredientName);
      const incoming = Array.isArray(data.aliases) ? data.aliases : [];
      const merged = Array.from(new Set([...local, ...incoming])).filter(
        (term) => !existingSet.has(term.toLowerCase())
      );
      setEditingExtraAliases(merged.slice(0, 14));
    } catch (err) {
      setCustomError(
        err instanceof Error ? err.message : 'Could not fetch alternative terms.'
      );
    } finally {
      setIsLoadingEditAliases(false);
    }
  };

  const handleToggleSuggestion = (term: string) => {
    setSelectedSuggestions((prev) =>
      prev.includes(term) ? prev.filter((item) => item !== term) : [...prev, term]
    );
  };

  const handleToggleTrigger = (triggerId: string) => {
    onUpdateProfile({
      ...activeProfile,
      triggers: activeProfile.triggers.map((t) =>
        t.id === triggerId ? { ...t, enabled: !t.enabled } : t
      ),
    });
  };

  const handleChangeTriggerKind = (triggerId: string, kind: TriggerKind) => {
    onUpdateProfile({
      ...activeProfile,
      triggers: activeProfile.triggers.map((t) =>
        t.id === triggerId ? { ...t, kind } : t
      ),
    });
  };

  const handleRemoveCustomTrigger = (triggerId: string) => {
    if (editingCustomId === triggerId) {
      setEditingCustomId(null);
      setEditingTermsText('');
      setEditingExtraAliases([]);
    }
    onUpdateProfile({
      ...activeProfile,
      triggers: activeProfile.triggers.filter((t) => t.id !== triggerId),
    });
  };

  const handleSaveCustomTerms = (triggerId: string) => {
    const trigger = activeProfile.triggers.find((t) => t.id === triggerId);
    if (!trigger) return;
    const baseLower = trigger.name.trim().toLowerCase();
    const parsed = editingTermsText
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const nextKeywords = Array.from(new Set([baseLower, ...parsed]));
    const nextAliases = nextKeywords.filter((k) => k !== baseLower);

    onUpdateProfile({
      ...activeProfile,
      triggers: activeProfile.triggers.map((t) =>
        t.id === triggerId
          ? {
              ...t,
              directKeywords: nextKeywords,
              customAliases: nextAliases,
              description: `Custom ${t.kind} trigger checking for ${nextKeywords.join(', ')}.`,
            }
          : t
      ),
    });
    setEditingCustomId(null);
    setEditingTermsText('');
    setEditingExtraAliases([]);
  };

  const handleAddCustomTrigger = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customName.trim();
    if (trimmed.length < 2) {
      setCustomError('Enter an ingredient or allergen name (at least 2 letters).');
      return;
    }
    const duplicate = activeProfile.triggers.some(
      (t) => t.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setCustomError(`"${trimmed}" is already in this profile.`);
      return;
    }

    const trigger = createCustomTrigger(
      trimmed,
      customKind,
      customAliases,
      selectedSuggestions
    );
    onUpdateProfile({
      ...activeProfile,
      triggers: [...activeProfile.triggers, trigger],
    });
    setCustomName('');
    setCustomAliases('');
    setSuggestedAliases([]);
    setSelectedSuggestions([]);
    setAliasNotice(null);
    setCustomError(null);
    setShowAddCustomModal(false);
    setIsAllergensExpanded(true);
  };

  const handleCreateProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    const base = createDefaultProfile(trimmed);
    base.id = `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    onCreateProfile(base);
    setNewProfileName('');
    setShowNewProfileModal(false);
  };

  return (
    <div className="space-y-3">
      {isFirstRunSetup && onCompleteFirstRunSetup && (
        <section
          aria-label="First-run allergen setup"
          className="rounded-3xl bg-[#E7F2EC]/80 border border-[#146C43]/35 p-3.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs"
        >
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-sm font-extrabold text-[#1E2421] font-display">
              Set up your allergens &amp; diet
            </h2>
            <p className="text-xs text-[#4B544F]">
              Choose what to flag when scanning products. You can change these anytime in Profile.
            </p>
          </div>
          <button
            type="button"
            onClick={onCompleteFirstRunSetup}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors shadow-xs"
          >
            <Check className="w-4 h-4" />
            <span>Done · Start Scanning</span>
          </button>
        </section>
      )}

      {/* RememberThings Household Link & Synced Members */}
      <section
        aria-label="RememberThings household connection"
        className="bg-white rounded-3xl p-3.5 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0 mt-0.5">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-extrabold text-[#1E2421] tracking-tight font-display">
                RememberThings Household
              </h2>
              <p className="text-xs text-[#646E68]">
                {household
                  ? 'Linked for shared member & child tagging across recipes and shopping lists.'
                  : 'Connect your household so recipes and shopping items tag the exact same family members.'}
              </p>
            </div>
          </div>

          {household && household.inviteCode && (
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(household.inviteCode);
                  setCopiedHouseholdCode(true);
                  window.setTimeout(() => setCopiedHouseholdCode(false), 2000);
                } catch {
                  // Clipboard unavailable
                }
              }}
              className="min-h-[36px] px-3 py-1 rounded-xl bg-[#FAF7F2] hover:bg-[#E7F2EC] border border-[#DDD6C9] text-xs font-extrabold text-[#146C43] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              {copiedHouseholdCode ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>Copied {household.inviteCode}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Code: {household.inviteCode}</span>
                </>
              )}
            </button>
          )}
        </div>

        {(householdError || householdActionError) && (
          <div
            role="alert"
            className="rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 px-3 py-2 text-xs font-semibold text-[#9E3E14]"
          >
            {householdActionError || householdError}
          </div>
        )}

        {householdActionNotice && (
          <div
            role="status"
            className="rounded-xl bg-[#E7F2EC] border border-[#146C43]/25 px-3 py-2 text-xs font-semibold text-[#146C43]"
          >
            {householdActionNotice}
          </div>
        )}

        {!isSignedIn ? (
          <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-[#1E2421]">
                Sign in with Google to auto-link your family
              </div>
              <p className="text-[11px] text-[#646E68]">
                If your account is already in RememberThings, your household and children load automatically.
              </p>
            </div>
            {onSignIn && (
              <button
                type="button"
                onClick={onSignIn}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>Sign in with Google</span>
              </button>
            )}
          </div>
        ) : householdLoading ? (
          <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] px-3.5 py-3 flex items-center gap-2 text-xs font-semibold text-[#646E68]">
            <Loader2 className="w-4 h-4 animate-spin text-[#146C43] shrink-0" />
            <span>Checking for your RememberThings household…</span>
          </div>
        ) : household ? (
          <div className="space-y-3">
            <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-extrabold text-[#1E2421] truncate">
                    {household.name}
                  </div>
                  <div className="text-[11px] text-[#646E68] truncate">
                    {authEmail ? `Linked as ${authEmail}` : 'Synced via RememberThings'} ·{' '}
                    {household.members.length}{' '}
                    {household.members.length === 1 ? 'member' : 'members'}
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#146C43] bg-[#E7F2EC] px-2.5 py-1 rounded-lg">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Synced</span>
                </span>
              </div>

              {household.members.length > 0 ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#646E68]">
                      Synced Member Profiles
                    </span>
                    {onUpdateHouseholdMemberColor && (
                      <span className="text-[10px] font-medium text-[#7A847D]">
                        Tap swatch or enter #RRGGBB
                      </span>
                    )}
                  </div>
                  <div className="space-y-1.5">
                    {household.members.map((member) => {
                      const cStyle = getFamilyMemberColorStyle(member.colour || member.colorKey);
                      const roleLabel =
                        member.role === 'child'
                          ? 'Child'
                          : member.role === 'parent'
                            ? 'Parent'
                            : 'Member';
                      const hexValue = memberHexDrafts[member.memberId] ?? cStyle.swatchHex;
                      const isSaving = savingMemberColorId === member.memberId;
                      const presetsOpen = openPresetsMemberId === member.memberId;
                      const initial = member.name.trim().slice(0, 1).toUpperCase() || 'M';

                      return (
                        <div
                          key={member.memberId}
                          className="rounded-xl bg-white border border-[#EAE4D9] p-2 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                aria-hidden="true"
                                className="w-7 h-7 rounded-full shrink-0 border border-black/10 flex items-center justify-center text-xs font-extrabold"
                                style={{
                                  backgroundColor: cStyle.swatchHex,
                                  color: cStyle.badgeTextHex,
                                }}
                              >
                                {member.avatarEmoji || initial}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#1E2421] truncate">
                                  {member.name}
                                </div>
                                <div className="text-[10px] font-semibold text-[#646E68]">
                                  {roleLabel}
                                </div>
                              </div>
                            </div>

                            {onUpdateHouseholdMemberColor && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <label
                                  title={`Pick custom colour for ${member.name}`}
                                  className="w-9 h-9 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] flex items-center justify-center cursor-pointer relative overflow-hidden shrink-0"
                                >
                                  <span
                                    aria-hidden="true"
                                    className="w-5 h-5 rounded-full border border-black/15"
                                    style={{ backgroundColor: cStyle.swatchHex }}
                                  />
                                  <input
                                    type="color"
                                    aria-label={`Choose colour for ${member.name}`}
                                    disabled={isSaving}
                                    value={cStyle.swatchHex}
                                    onChange={(e) => {
                                      const hex = normalizeHexColorInput(e.target.value);
                                      if (hex) {
                                        void commitHouseholdMemberColor(member, hex);
                                      }
                                    }}
                                    className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                                  />
                                </label>

                                <input
                                  type="text"
                                  value={hexValue}
                                  maxLength={7}
                                  spellCheck={false}
                                  disabled={isSaving}
                                  aria-label={`Hex colour code for ${member.name}`}
                                  onChange={(e) => {
                                    const raw = e.target.value.toUpperCase();
                                    const cleaned = raw.startsWith('#')
                                      ? `#${raw.slice(1).replace(/[^0-9A-F]/g, '').slice(0, 6)}`
                                      : `#${raw.replace(/[^0-9A-F]/g, '').slice(0, 6)}`;
                                    setMemberHexDrafts((prev) => ({
                                      ...prev,
                                      [member.memberId]: cleaned,
                                    }));
                                    if (/^#[0-9A-F]{6}$/.test(cleaned)) {
                                      void commitHouseholdMemberColor(member, cleaned);
                                    }
                                  }}
                                  onBlur={() => {
                                    const normalized = normalizeHexColorInput(hexValue);
                                    if (normalized) {
                                      if (normalized !== cStyle.swatchHex.toUpperCase()) {
                                        void commitHouseholdMemberColor(member, normalized);
                                      } else {
                                        setMemberHexDrafts((prev) => ({
                                          ...prev,
                                          [member.memberId]: normalized,
                                        }));
                                      }
                                    } else {
                                      setMemberHexDrafts((prev) => ({
                                        ...prev,
                                        [member.memberId]: cStyle.swatchHex,
                                      }));
                                    }
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      const normalized = normalizeHexColorInput(hexValue);
                                      if (normalized) {
                                        void commitHouseholdMemberColor(member, normalized);
                                      }
                                    }
                                  }}
                                  className="w-[84px] min-h-[36px] px-2 py-1 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] font-mono text-[11px] font-bold text-[#1E2421] tabular-nums outline-none uppercase"
                                />

                                <button
                                  type="button"
                                  disabled={isSaving}
                                  aria-expanded={presetsOpen}
                                  aria-label={`Preset colours for ${member.name}`}
                                  onClick={() =>
                                    setOpenPresetsMemberId((prev) =>
                                      prev === member.memberId ? null : member.memberId
                                    )
                                  }
                                  className="min-h-[36px] px-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[11px] font-bold text-[#4B544F] inline-flex items-center gap-1"
                                >
                                  {isSaving ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#146C43]" />
                                  ) : (
                                    <ChevronDown
                                      className={`w-3.5 h-3.5 transition-transform ${
                                        presetsOpen ? 'rotate-180' : ''
                                      }`}
                                    />
                                  )}
                                </button>
                              </div>
                            )}
                          </div>

                          {onUpdateHouseholdMemberColor && presetsOpen && (
                            <div className="pt-1.5 border-t border-[#F1ECE3] flex flex-wrap items-center gap-1.5">
                              {FAMILY_MEMBER_COLOR_OPTIONS.map((opt) => {
                                const selected =
                                  cStyle.swatchHex.toUpperCase() === opt.swatchHex.toUpperCase();
                                return (
                                  <button
                                    key={opt.key}
                                    type="button"
                                    title={opt.label}
                                    aria-label={`Set ${member.name} colour to ${opt.label}`}
                                    aria-pressed={selected}
                                    onClick={() => {
                                      setOpenPresetsMemberId(null);
                                      void commitHouseholdMemberColor(member, opt.swatchHex);
                                    }}
                                    className={`w-7 h-7 rounded-lg flex items-center justify-center border transition-transform active:scale-95 ${
                                      selected
                                        ? 'border-[#1E2421] ring-2 ring-[#1E2421]/20'
                                        : 'border-black/10 hover:scale-105'
                                    }`}
                                    style={{
                                      backgroundColor: opt.swatchHex,
                                      color: opt.badgeTextHex,
                                    }}
                                  >
                                    {selected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <p className="text-[11px] text-[#646E68]">
                  Connected to household, with no member profiles saved yet.
                </p>
              )}
            </div>

            {onLeaveHousehold && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                {!confirmLeaveHousehold ? (
                  <button
                    type="button"
                    onClick={() => setConfirmLeaveHousehold(true)}
                    className="text-xs font-bold text-[#646E68] hover:text-[#9E3E14] transition-colors"
                  >
                    Switch or unlink household…
                  </button>
                ) : (
                  <div className="w-full rounded-xl bg-[#FFF6F2] border border-[#C85A28]/30 p-2.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#9E3E14]">
                      Unlink this device from &ldquo;{household.name}&rdquo;?
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={householdBusy}
                        onClick={async () => {
                          setHouseholdBusy(true);
                          setHouseholdActionError(null);
                          try {
                            await onLeaveHousehold();
                            setConfirmLeaveHousehold(false);
                            setHouseholdActionNotice('Unlinked from household.');
                          } catch (err) {
                            setHouseholdActionError(
                              err instanceof Error ? err.message : 'Could not unlink household.'
                            );
                          } finally {
                            setHouseholdBusy(false);
                          }
                        }}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-[#C85A28] text-white text-xs font-bold"
                      >
                        Unlink
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmLeaveHousehold(false)}
                        className="min-h-[34px] px-3 py-1 rounded-lg bg-white border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div
              role="tablist"
              aria-label="Household setup mode"
              className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-[#EFEAE1] border border-[#E4DDD0]"
            >
              <button
                type="button"
                role="tab"
                aria-selected={householdMode === 'join'}
                onClick={() => {
                  setHouseholdMode('join');
                  setHouseholdActionError(null);
                  setHouseholdActionNotice(null);
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  householdMode === 'join'
                    ? 'bg-white text-[#1E2421] shadow-2xs'
                    : 'text-[#646E68] hover:text-[#1E2421]'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 text-[#146C43]" />
                <span>Join Existing Family</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={householdMode === 'create'}
                onClick={() => {
                  setHouseholdMode('create');
                  setHouseholdActionError(null);
                  setHouseholdActionNotice(null);
                }}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors ${
                  householdMode === 'create'
                    ? 'bg-white text-[#1E2421] shadow-2xs'
                    : 'text-[#646E68] hover:text-[#1E2421]'
                }`}
              >
                <Plus className="w-3.5 h-3.5 text-[#146C43]" />
                <span>Create New Family</span>
              </button>
            </div>

            {householdMode === 'join' ? (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!onJoinHousehold || householdBusy) return;
                  const code = joinInviteCode.trim();
                  if (!code) {
                    setHouseholdActionError('Enter your RememberThings household invite code.');
                    return;
                  }
                  setHouseholdBusy(true);
                  setHouseholdActionError(null);
                  setHouseholdActionNotice(null);
                  try {
                    const joined = await onJoinHousehold(code, joinDisplayName.trim() || undefined);
                    setJoinInviteCode('');
                    setHouseholdActionNotice(`Joined "${joined.name}".`);
                  } catch (err) {
                    setHouseholdActionError(
                      err instanceof Error
                        ? err.message
                        : 'Could not find a RememberThings household with that invite code.'
                    );
                  } finally {
                    setHouseholdBusy(false);
                  }
                }}
                className="space-y-2"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={joinInviteCode}
                    onChange={(e) => setJoinInviteCode(e.target.value)}
                    maxLength={64}
                    placeholder="RememberThings invite code"
                    aria-label="Household invite code"
                    className="min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs font-semibold text-[#1E2421] outline-none"
                  />
                  <input
                    type="text"
                    value={joinDisplayName}
                    onChange={(e) => setJoinDisplayName(e.target.value)}
                    maxLength={40}
                    placeholder="Your name (optional)"
                    aria-label="Your name in household"
                    className="min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-[#646E68]">
                    Paste the household invite code from RememberThings to link without creating a duplicate family.
                  </span>
                  <button
                    type="submit"
                    disabled={householdBusy || !joinInviteCode.trim()}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {householdBusy ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Joining…</span>
                      </>
                    ) : (
                      <span>Join Existing Family</span>
                    )}
                  </button>
                </div>
              </form>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!onCreateHousehold || householdBusy) return;
                  const famName = createFamilyName.trim() || 'Our Family';
                  setHouseholdBusy(true);
                  setHouseholdActionError(null);
                  setHouseholdActionNotice(null);
                  try {
                    const created = await onCreateHousehold(
                      famName,
                      createOwnerName.trim() || undefined
                    );
                    setCreateFamilyName('');
                    setHouseholdActionNotice(
                      `Created "${created.name}" · Code ${created.inviteCode}`
                    );
                  } catch (err) {
                    setHouseholdActionError(
                      err instanceof Error ? err.message : 'Could not create household.'
                    );
                  } finally {
                    setHouseholdBusy(false);
                  }
                }}
                className="space-y-2"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={createFamilyName}
                    onChange={(e) => setCreateFamilyName(e.target.value)}
                    maxLength={80}
                    placeholder="Family name (e.g. The Smiths)"
                    aria-label="New family name"
                    className="min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                  />
                  <input
                    type="text"
                    value={createOwnerName}
                    onChange={(e) => setCreateOwnerName(e.target.value)}
                    maxLength={40}
                    placeholder="Your name"
                    aria-label="Your name"
                    className="min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={householdBusy}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    {householdBusy ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Creating…</span>
                      </>
                    ) : (
                      <span>Create New Family</span>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </section>

      {/* Profile Switcher */}
      <section className="bg-white rounded-3xl p-3.5 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div>
            <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight font-display">
              My Profile
            </h2>
            <p className="text-xs text-[#646E68]">
              Choose what to flag when scanning.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowNewProfileModal(true)}
              className="min-h-[40px] px-3 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-bold text-[#1E2421] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <UserPlus className="w-3.5 h-3.5" />
              New Profile
            </button>
            {!isFirstRunSetup && onDone && (
              <button
                type="button"
                onClick={onDone}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                Done
              </button>
            )}
          </div>
        </div>

        {/* Profile Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {profiles.map((prof) => {
            const isActive = prof.id === activeProfile.id;
            const count = prof.triggers.filter((t) => t.enabled).length;
            return (
              <div
                key={prof.id}
                className={`rounded-2xl border p-2.5 sm:p-3 flex items-center justify-between gap-2 transition-all ${
                  isActive
                    ? 'bg-[#E7F2EC]/70 border-[#146C43]'
                    : 'bg-[#FAF7F2] border-[#E4DDD0] hover:border-[#CFC7B8]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectProfile(prof.id)}
                  className="text-left flex-1 min-w-0"
                >
                  <div className="flex items-center gap-1.5">
                    {isActive && <Check className="w-3.5 h-3.5 text-[#146C43] shrink-0" />}
                    <span className="text-xs font-extrabold text-[#1E2421] truncate">
                      {prof.name}
                    </span>
                  </div>
                  <span className="block text-[11px] text-[#646E68] mt-0.5 tabular-nums">
                    {count} active {count === 1 ? 'trigger' : 'triggers'}
                    {prof.dietaryPreference !== 'none'
                      ? ` · ${prof.dietaryPreference === 'vegan' ? 'Vegan' : 'Vegetarian'}`
                      : ''}
                  </span>
                </button>

                {profiles.length > 1 && isActive && (
                  <button
                    type="button"
                    onClick={() => onDeleteProfile(prof.id)}
                    aria-label={`Delete ${prof.name}`}
                    className="w-8 h-8 rounded-full text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Expandable Allergens & Intolerances (Elevated near top, expanded on 1st run, collapsed afterward) */}
      <section className="bg-white rounded-3xl p-3.5 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-3">
        <button
          type="button"
          onClick={() => setIsAllergensExpanded((prev) => !prev)}
          aria-expanded={isAllergensExpanded}
          className="w-full min-h-[44px] flex items-center justify-between gap-3 text-left"
        >
          <div className="min-w-0 flex-1 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-extrabold text-[#1E2421]">
                Allergens &amp; Intolerances
              </h3>
              <span className="text-xs font-bold text-[#146C43] tabular-nums">
                {enabledTriggers.length} active
              </span>
            </div>
            <p className="text-[11px] text-[#646E68] truncate">
              {enabledTriggers.length === 0
                ? 'None selected yet — tap to choose triggers'
                : enabledTriggers.map((t) => t.name).join(' · ')}
            </p>
          </div>

          <span className="min-h-[36px] px-3 py-1 rounded-xl bg-[#FAF7F2] border border-[#E4DDD0] text-xs font-bold text-[#146C43] inline-flex items-center gap-1 whitespace-nowrap shrink-0">
            <span>{isAllergensExpanded ? 'Hide' : 'Select'}</span>
            {isAllergensExpanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </span>
        </button>

        {isAllergensExpanded && (
          <div className="pt-3 border-t border-[#F1ECE3] space-y-3">
            <div className="space-y-2.5">
              <div>
                <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                  Food Allergens &amp; Intolerances
                </h4>
                <p className="text-[11px] text-[#646E68]">
                  Tap any item to turn flagging on or off. Food triggers also recognise cosmetic INCI names (e.g. Cinnamal, Prunus Amygdalus, Triticum Vulgare).
                </p>
              </div>

              <div className="rounded-2xl border border-[#EAE4D9] overflow-hidden divide-y divide-[#F1ECE3] md:border-0 md:rounded-none md:overflow-visible md:divide-y-0 md:grid md:grid-cols-2 md:gap-2 md:items-start">
                {foodPresetTriggers.map((trigger) => {
                  const isExpanded = expandedTriggerId === trigger.id;
                  return (
                    <div
                      key={trigger.id}
                      className={`p-2.5 md:rounded-xl md:border transition-colors ${
                        trigger.enabled
                          ? 'md:border-[#146C43]/40 bg-[#E7F2EC]/55'
                          : 'md:border-[#EAE4D9] bg-[#FAF7F2]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleTrigger(trigger.id)}
                        className="flex items-start gap-2.5 text-left w-full"
                      >
                        <span
                          className={`mt-0.5 w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 ${
                            trigger.enabled
                              ? 'bg-[#146C43] border-[#146C43] text-white'
                              : 'border-[#98A09B] bg-white'
                          }`}
                        >
                          {trigger.enabled && <Check className="w-3 h-3" />}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-xs font-extrabold text-[#1E2421]">
                            {trigger.name}
                          </span>
                          <span className="block text-[11px] text-[#646E68] mt-0.5 leading-snug">
                            {trigger.description}
                          </span>
                        </span>
                      </button>

                      <div className="mt-2.5 pt-2 border-t border-[#E4DDD0] flex items-center justify-between gap-2">
                        <div className="inline-flex rounded-lg border border-[#DDD6C9] overflow-hidden bg-white">
                          <button
                            type="button"
                            onClick={() => handleChangeTriggerKind(trigger.id, 'allergy')}
                            className={`px-2 py-0.5 text-[10px] font-bold transition-colors ${
                              trigger.kind === 'allergy'
                                ? 'bg-[#146C43] text-white'
                                : 'text-[#646E68] hover:text-[#1E2421]'
                            }`}
                          >
                            Allergy
                          </button>
                          <button
                            type="button"
                            onClick={() => handleChangeTriggerKind(trigger.id, 'intolerance')}
                            className={`px-2 py-0.5 text-[10px] font-bold border-l border-[#DDD6C9] transition-colors ${
                              trigger.kind === 'intolerance'
                                ? 'bg-[#146C43] text-white'
                                : 'text-[#646E68] hover:text-[#1E2421]'
                            }`}
                          >
                            Intolerance
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setExpandedTriggerId(isExpanded ? null : trigger.id)}
                          className="text-[11px] font-semibold text-[#646E68] hover:text-[#1E2421] inline-flex items-center gap-0.5"
                        >
                          Terms
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>

                      {isExpanded && (
                        <div className="mt-2 pt-2 border-t border-[#E4DDD0] text-[11px] text-[#646E68] space-y-1">
                          <p>
                            <strong className="text-[#1E2421]">Direct matches:</strong>{' '}
                            {trigger.directKeywords.join(', ')}
                          </p>
                          {trigger.hiddenRiskKeywords.length > 0 && (
                            <p>
                              <strong className="text-[#1E2421]">Hidden terms:</strong>{' '}
                              {trigger.hiddenRiskKeywords.join(', ')}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {nonFoodPresetTriggers.length > 0 && (
              <div className="pt-3 border-t border-[#F1ECE3] space-y-2.5">
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                    Cosmetics, Skincare &amp; Oral Care
                  </h4>
                  <p className="text-[11px] text-[#646E68]">
                    Optional checks for toiletries, lip balm, toothpaste, and skincare products.
                  </p>
                </div>

                <div className="rounded-2xl border border-[#EAE4D9] overflow-hidden divide-y divide-[#F1ECE3] md:border-0 md:rounded-none md:overflow-visible md:divide-y-0 md:grid md:grid-cols-2 md:gap-2 md:items-start">
                  {nonFoodPresetTriggers.map((trigger) => {
                    const isExpanded = expandedTriggerId === trigger.id;
                    return (
                      <div
                        key={trigger.id}
                        className={`p-2.5 md:rounded-xl md:border transition-colors ${
                          trigger.enabled
                            ? 'md:border-[#146C43]/40 bg-[#E7F2EC]/55'
                            : 'md:border-[#EAE4D9] bg-[#FAF7F2]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleTrigger(trigger.id)}
                          className="flex items-start gap-2.5 text-left w-full"
                        >
                          <span
                            className={`mt-0.5 w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 ${
                              trigger.enabled
                                ? 'bg-[#146C43] border-[#146C43] text-white'
                                : 'border-[#98A09B] bg-white'
                            }`}
                          >
                            {trigger.enabled && <Check className="w-3 h-3" />}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-xs font-extrabold text-[#1E2421]">
                              {trigger.name}
                            </span>
                            <span className="block text-[11px] text-[#646E68] mt-0.5 leading-snug">
                              {trigger.description}
                            </span>
                          </span>
                        </button>

                        <div className="mt-2.5 pt-2 border-t border-[#E4DDD0] flex items-center justify-between gap-2">
                          <div className="inline-flex rounded-lg border border-[#DDD6C9] overflow-hidden bg-white">
                            <button
                              type="button"
                              onClick={() => handleChangeTriggerKind(trigger.id, 'allergy')}
                              className={`px-2 py-0.5 text-[10px] font-bold transition-colors ${
                                trigger.kind === 'allergy'
                                  ? 'bg-[#146C43] text-white'
                                  : 'text-[#646E68] hover:text-[#1E2421]'
                              }`}
                            >
                              Allergy
                            </button>
                            <button
                              type="button"
                              onClick={() => handleChangeTriggerKind(trigger.id, 'intolerance')}
                              className={`px-2 py-0.5 text-[10px] font-bold border-l border-[#DDD6C9] transition-colors ${
                                trigger.kind === 'intolerance'
                                  ? 'bg-[#146C43] text-white'
                                  : 'text-[#646E68] hover:text-[#1E2421]'
                              }`}
                            >
                              Intolerance
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedTriggerId(isExpanded ? null : trigger.id)}
                            className="text-[11px] font-semibold text-[#646E68] hover:text-[#1E2421] inline-flex items-center gap-0.5"
                          >
                            Terms
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>

                        {isExpanded && (
                          <div className="mt-2 pt-2 border-t border-[#E4DDD0] text-[11px] text-[#646E68] space-y-1">
                            <p>
                              <strong className="text-[#1E2421]">Direct matches:</strong>{' '}
                              {trigger.directKeywords.join(', ')}
                            </p>
                            {trigger.hiddenRiskKeywords.length > 0 && (
                              <p>
                                <strong className="text-[#1E2421]">Hidden terms:</strong>{' '}
                                {trigger.hiddenRiskKeywords.join(', ')}
                              </p>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Custom Triggers inside Allergens & Intolerances */}
            <div className="pt-3 border-t border-[#F1ECE3] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#1E2421]">
                    Custom Ingredients ({customTriggers.length})
                  </h4>
                  <p className="text-[11px] text-[#646E68]">
                    Spices, additives, or specific ingredients you want flagged.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddCustomModal(true)}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] text-white text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Custom
                </button>
              </div>

              {customTriggers.length > 0 && (
                <div className="rounded-2xl border border-[#EAE4D9] overflow-hidden divide-y divide-[#F1ECE3] md:border-0 md:rounded-none md:overflow-visible md:divide-y-0 md:grid md:grid-cols-2 md:gap-2 md:items-start">
                  {customTriggers.map((trigger) => {
                    const isEditingTerms = editingCustomId === trigger.id;
                    const localExtra = getSuggestedAliasesForIngredient(trigger.name).filter(
                      (s) => !trigger.directKeywords.includes(s)
                    );
                    const extraSuggested = Array.from(
                      new Set([
                        ...localExtra,
                        ...(isEditingTerms ? editingExtraAliases : []),
                      ])
                    ).filter((s) => !trigger.directKeywords.includes(s));

                    return (
                      <div
                        key={trigger.id}
                        className={`p-2.5 md:rounded-xl md:border space-y-2 ${
                          trigger.enabled
                            ? 'md:border-[#146C43]/40 bg-[#E7F2EC]/60'
                            : 'md:border-[#EAE4D9] bg-[#FAF7F2]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleToggleTrigger(trigger.id)}
                            className="flex items-center gap-2.5 text-left min-w-0 flex-1"
                          >
                            <span
                              className={`w-4.5 h-4.5 rounded-md border flex items-center justify-center shrink-0 ${
                                trigger.enabled
                                  ? 'bg-[#146C43] border-[#146C43] text-white'
                                  : 'border-[#98A09B] bg-white'
                              }`}
                            >
                              {trigger.enabled && <Check className="w-3 h-3" />}
                            </span>
                            <span className="min-w-0">
                              <span className="block text-xs font-extrabold text-[#1E2421] truncate">
                                {trigger.name}{' '}
                                <span className="font-normal text-[#646E68]">· {trigger.kind}</span>
                              </span>
                              <span className="block text-[11px] text-[#646E68] line-clamp-2">
                                {trigger.directKeywords.join(', ')}
                              </span>
                            </span>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                if (isEditingTerms) {
                                  setEditingCustomId(null);
                                  setEditingTermsText('');
                                  setEditingExtraAliases([]);
                                } else {
                                  setEditingCustomId(trigger.id);
                                  setEditingTermsText(trigger.directKeywords.join(', '));
                                  setEditingExtraAliases([]);
                                }
                              }}
                              className="px-2 py-1 rounded-lg text-[11px] font-semibold text-[#146C43] hover:bg-white/80"
                            >
                              {isEditingTerms ? 'Close' : 'Edit terms'}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomTrigger(trigger.id)}
                              aria-label={`Remove ${trigger.name}`}
                              className="w-8 h-8 rounded-full text-[#8C948F] hover:text-[#C85A28] hover:bg-[#C85A28]/10 flex items-center justify-center shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditingTerms && (
                          <div className="pt-2 border-t border-[#E4DDD0] space-y-2">
                            <input
                              type="text"
                              value={editingTermsText}
                              onChange={(e) => setEditingTermsText(e.target.value)}
                              placeholder="Comma-separated terms to search for..."
                              className="w-full bg-white border border-[#DDD6C9] focus:border-[#146C43] rounded-xl px-3 py-2 text-xs text-[#1E2421] outline-none"
                            />
                            {extraSuggested.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {extraSuggested.map((term) => (
                                  <button
                                    key={term}
                                    type="button"
                                    onClick={() =>
                                      setEditingTermsText((prev) =>
                                        prev.trim() ? `${prev.trim()}, ${term}` : term
                                      )
                                    }
                                    className="px-2 py-0.5 rounded-md bg-white border border-[#DDD6C9] text-[10px] font-semibold text-[#146C43] hover:bg-[#E7F2EC]"
                                  >
                                    + {term}
                                  </button>
                                ))}
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                disabled={isLoadingEditAliases}
                                onClick={() =>
                                  handleFindAlternativesForExisting(trigger.name, editingTermsText)
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-white border border-[#DDD6C9] text-[11px] font-bold text-[#146C43] hover:bg-[#E7F2EC] inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                {isLoadingEditAliases ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                {isLoadingEditAliases ? 'Finding...' : 'Find alternatives'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveCustomTerms(trigger.id)}
                                className="px-3 py-1.5 rounded-lg bg-[#146C43] text-white text-[11px] font-bold"
                              >
                                Save Terms
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {isFirstRunSetup && onCompleteFirstRunSetup && (
              <div className="pt-2 border-t border-[#F1ECE3] flex justify-end">
                <button
                  type="button"
                  onClick={onCompleteFirstRunSetup}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors shadow-xs"
                >
                  <Check className="w-4 h-4" />
                  <span>Done · Start Scanning</span>
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Flattened Preferences: Dietary & Recipe Measurements */}
      <section className="bg-white rounded-3xl p-3.5 sm:p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9]">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 items-start">
          {/* Dietary Requirement + Matching Switches */}
          <div className="space-y-2.5">
            <div className="space-y-1.5">
              <h3 className="text-xs font-extrabold text-[#1E2421]">
                Dietary Preference
              </h3>
              <div
                role="group"
                aria-label="Dietary preference"
                className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#EFEAE1]"
              >
                {(
                  [
                    { value: 'none', label: 'None' },
                    { value: 'vegetarian', label: 'Vegetarian' },
                    { value: 'vegan', label: 'Vegan' },
                  ] as Array<{ value: DietaryPreference; label: string }>
                ).map((opt) => {
                  const selected = activeProfile.dietaryPreference === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        onUpdateProfile({
                          ...activeProfile,
                          dietaryPreference: opt.value,
                        })
                      }
                      className={`min-h-[38px] px-2 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap ${
                        selected
                          ? 'bg-white text-[#146C43] shadow-2xs'
                          : 'text-[#646E68] hover:text-[#1E2421]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2.5 border-t border-[#F1ECE3] space-y-2">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeProfile.flagHiddenRisks}
                  onChange={(e) =>
                    onUpdateProfile({
                      ...activeProfile,
                      flagHiddenRisks: e.target.checked,
                    })
                  }
                  className="mt-0.5 w-4 h-4 accent-[#146C43] rounded"
                />
                <span>
                  <span className="block text-xs font-bold text-[#1E2421]">
                    Flag hidden terms
                  </span>
                  <span className="block text-[11px] text-[#646E68]">
                    Warns on &ldquo;Spices&rdquo;, &ldquo;Mixed Spice&rdquo;, and &ldquo;Chai&rdquo;.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeProfile.flagMayContain}
                  onChange={(e) =>
                    onUpdateProfile({
                      ...activeProfile,
                      flagMayContain: e.target.checked,
                    })
                  }
                  className="mt-0.5 w-4 h-4 accent-[#146C43] rounded"
                />
                <span>
                  <span className="block text-xs font-bold text-[#1E2421]">
                    Flag &ldquo;May contain&rdquo; warnings
                  </span>
                  <span className="block text-[11px] text-[#646E68]">
                    Warns when factory trace notes match your list.
                  </span>
                </span>
              </label>
            </div>
          </div>

          {/* Recipe Measurements Default */}
          {onChangeDefaultMeasurementUnit && (
            <div className="pt-3 border-t md:pt-0 md:border-t-0 md:border-l md:pl-4 border-[#F1ECE3] space-y-2.5">
              <div>
                <h3 className="text-xs font-extrabold text-[#1E2421]">
                  Recipe Measurements Default
                </h3>
                <p className="text-[11px] text-[#646E68]">
                  Default units when opening imported recipes.
                </p>
              </div>
              <div
                role="group"
                aria-label="Default recipe measurement system"
                className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#EFEAE1]"
              >
                <button
                  type="button"
                  aria-pressed={defaultMeasurementUnit === 'uk'}
                  onClick={() => onChangeDefaultMeasurementUnit('uk')}
                  className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                    defaultMeasurementUnit === 'uk'
                      ? 'bg-white text-[#146C43] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  UK (g, ml, °C)
                </button>
                <button
                  type="button"
                  aria-pressed={defaultMeasurementUnit === 'original'}
                  onClick={() => onChangeDefaultMeasurementUnit('original')}
                  className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                    defaultMeasurementUnit === 'original'
                      ? 'bg-white text-[#C85A28] shadow-2xs'
                      : 'text-[#646E68] hover:text-[#1E2421]'
                  }`}
                >
                  Original / US (cups, °F)
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Compact Action Rows: Custom Ingredient + Open Food Facts Account */}
      <section className="bg-white rounded-3xl px-4 py-3 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] divide-y divide-[#F1ECE3]">
        <div className="pb-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-xs font-extrabold text-[#1E2421]">
              Custom Ingredients ({customTriggers.length})
            </h3>
            <p className="text-[11px] text-[#646E68] truncate">
              Add spices, additives, or extra ingredients to flag.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddCustomModal(true)}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Add Ingredient
          </button>
        </div>

        <div className="pt-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
              <Globe className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-extrabold text-[#1E2421] truncate">
                Open Food Facts Account
              </h3>
              <p className="text-[11px] text-[#646E68] truncate">
                {offCreds
                  ? `Signed in as ${offCreds.username}`
                  : 'Submit scanned label updates automatically'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowOffAccountModal(true)}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-[#1E2421] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            {offCreds ? 'Manage' : 'Sign In'}
          </button>
        </div>
      </section>

      {/* New Profile Modal */}
      {showNewProfileModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-profile-modal-title"
          onClick={() => setShowNewProfileModal(false)}
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-3xl p-5 border border-[#EAE4D9] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                id="new-profile-modal-title"
                className="text-base font-extrabold text-[#1E2421] font-display"
              >
                New Allergen Profile
              </h3>
              <button
                type="button"
                onClick={() => setShowNewProfileModal(false)}
                aria-label="Close modal"
                className="w-9 h-9 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateProfileSubmit} className="space-y-3">
              <div>
                <label
                  htmlFor="new-profile-name-input"
                  className="block text-[10px] font-bold uppercase tracking-wider text-[#646E68] mb-1"
                >
                  Profile Name
                </label>
                <input
                  id="new-profile-name-input"
                  type="text"
                  autoFocus
                  required
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="e.g. Kids, Family Shop, Work"
                  className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3.5 py-2 text-xs text-[#1E2421] outline-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowNewProfileModal(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-semibold text-[#1E2421] hover:bg-[#EFEAE1]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold whitespace-nowrap"
                >
                  Create Profile
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Custom Ingredient Modal */}
      {showAddCustomModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-custom-modal-title"
          onClick={() => setShowAddCustomModal(false)}
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[88dvh] overflow-y-auto bg-white rounded-3xl p-5 border border-[#EAE4D9] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3
                  id="add-custom-modal-title"
                  className="text-base font-extrabold text-[#1E2421] font-display"
                >
                  Add Custom Ingredient
                </h3>
                <p className="text-[11px] text-[#646E68]">
                  Add any spice, additive, or ingredient (e.g. cinnamon, coriander, MSG).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddCustomModal(false)}
                aria-label="Close modal"
                className="w-9 h-9 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAddCustomTrigger} className="space-y-3">
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    value={customName}
                    onChange={(e) => handleCustomNameChange(e.target.value)}
                    placeholder="Ingredient name (e.g. Cinnamon, Corn, MSG)"
                    className="flex-1 min-w-0 min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3.5 py-2 text-xs text-[#1E2421] outline-none"
                  />
                  <button
                    type="button"
                    disabled={isLoadingAliases || customName.trim().length < 2}
                    onClick={handleFindMoreAlternatives}
                    title="Look up alternative label names & derivatives"
                    className="min-h-[42px] px-3 py-2 rounded-xl bg-[#E7F2EC] hover:bg-[#D5E9DE] disabled:opacity-50 text-[#146C43] text-[11px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {isLoadingAliases ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {isLoadingAliases ? 'Finding...' : 'Aliases'}
                  </button>
                </div>

                <input
                  type="text"
                  value={customAliases}
                  onChange={(e) => setCustomAliases(e.target.value)}
                  placeholder="Extra terms / E-numbers (comma-separated)"
                  className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3.5 py-2 text-xs text-[#1E2421] outline-none"
                />
              </div>

              {aliasNotice && (
                <p className="text-[11px] font-medium text-[#646E68]">{aliasNotice}</p>
              )}

              {suggestedAliases.length > 0 && (
                <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#1E2421]">
                      Alternative names ({selectedSuggestions.length}/{suggestedAliases.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSuggestions(
                          selectedSuggestions.length === suggestedAliases.length
                            ? []
                            : [...suggestedAliases]
                        )
                      }
                      className="text-[11px] font-semibold text-[#146C43] hover:underline"
                    >
                      {selectedSuggestions.length === suggestedAliases.length
                        ? 'Clear all'
                        : 'Select all'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {suggestedAliases.map((term) => {
                      const active = selectedSuggestions.includes(term);
                      return (
                        <button
                          key={term}
                          type="button"
                          onClick={() => handleToggleSuggestion(term)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                            active
                              ? 'bg-[#E7F2EC] text-[#146C43] border border-[#146C43]/30'
                              : 'bg-white text-[#646E68] border border-[#DDD6C9]'
                          }`}
                        >
                          {active && <Check className="w-3 h-3 shrink-0" />}
                          {term}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {customError && (
                <p role="alert" className="text-xs font-medium text-[#C85A28]">
                  {customError}
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <div className="inline-flex rounded-xl border border-[#DDD6C9] overflow-hidden bg-[#FAF7F2]">
                  <button
                    type="button"
                    onClick={() => setCustomKind('allergy')}
                    className={`min-h-[42px] px-3 py-2 text-xs font-bold transition-colors ${
                      customKind === 'allergy'
                        ? 'bg-[#146C43] text-white'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    Allergy
                  </button>
                  <button
                    type="button"
                    onClick={() => setCustomKind('intolerance')}
                    className={`min-h-[42px] px-3 py-2 text-xs font-bold border-l border-[#DDD6C9] transition-colors ${
                      customKind === 'intolerance'
                        ? 'bg-[#146C43] text-white'
                        : 'text-[#646E68] hover:text-[#1E2421]'
                    }`}
                  >
                    Intolerance
                  </button>
                </div>

                <button
                  type="submit"
                  className="flex-1 min-h-[44px] py-2 px-4 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Trigger
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Open Food Facts Account Modal */}
      {showOffAccountModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="off-account-modal-title"
          onClick={() => setShowOffAccountModal(false)}
          className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[90dvh] overflow-y-auto bg-white rounded-3xl p-5 border border-[#EAE4D9] shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <h3
                    id="off-account-modal-title"
                    className="text-base font-extrabold text-[#1E2421] font-display"
                  >
                    Open Food Facts Account
                  </h3>
                  <p className="text-[11px] text-[#646E68]">
                    Submit scanned label updates automatically.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowOffAccountModal(false)}
                aria-label="Close modal"
                className="w-9 h-9 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] text-[#646E68] flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {offCreds ? (
              <div className="rounded-2xl bg-[#E7F2EC]/70 border border-[#146C43]/30 p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-[#146C43] shrink-0" />
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-[#1E2421] truncate">
                      Signed in as {offCreds.username}
                    </div>
                    <div className="text-[11px] text-[#646E68]">
                      Used when updating or adding products
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOffSignOut}
                  className="min-h-[38px] px-3 py-1.5 rounded-xl bg-white hover:bg-[#FAF7F2] border border-[#DDD6C9] text-xs font-bold text-[#B04819] inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign Out
                </button>
              </div>
            ) : (
              <form onSubmit={handleOffSignIn} className="space-y-3">
                <div className="space-y-2">
                  <input
                    type="text"
                    autoFocus
                    value={offUsernameInput}
                    onChange={(e) => setOffUsernameInput(e.target.value)}
                    placeholder="Open Food Facts username"
                    autoComplete="username"
                    aria-label="Open Food Facts username"
                    className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3.5 py-2 text-xs text-[#1E2421] outline-none"
                  />
                  <input
                    type="password"
                    value={offPasswordInput}
                    onChange={(e) => setOffPasswordInput(e.target.value)}
                    placeholder="Password"
                    autoComplete="current-password"
                    aria-label="Open Food Facts password"
                    className="w-full min-h-[42px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3.5 py-2 text-xs text-[#1E2421] outline-none"
                  />
                </div>

                {offLoginError && (
                  <p role="alert" className="text-xs font-medium text-[#C85A28]">
                    {offLoginError}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 pt-1">
                  <a
                    href="https://world.openfoodfacts.org/cgi/user.pl"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] font-semibold text-[#146C43] hover:underline inline-flex items-center gap-1"
                  >
                    Create free account
                    <ExternalLink className="w-3 h-3" />
                  </a>

                  <button
                    type="submit"
                    disabled={offLoginBusy}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-[#1E2421] hover:bg-[#2F3733] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {offLoginBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Globe className="w-3.5 h-3.5" />
                    )}
                    {offLoginBusy ? 'Signing in...' : 'Sign In'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
