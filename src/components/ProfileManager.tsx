import React, { useState } from 'react';
import {
  BookmarkCheck,
  BookmarkX,
  Check,
  ChevronDown,
  ChevronUp,
  Leaf,
  Plus,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { createCustomTrigger, createDefaultProfile } from '../lib/allergenEngine';
import type {
  DietaryPreference,
  PantryMark,
  TriggerKind,
  UserProfile,
} from '../types/allergen';

interface ProfileManagerProps {
  profiles: UserProfile[];
  activeProfile: UserProfile;
  pantryMarks: Record<string, PantryMark>;
  onSelectProfile: (profileId: string) => void;
  onUpdateProfile: (updated: UserProfile) => void;
  onCreateProfile: (newProfile: UserProfile) => void;
  onDeleteProfile: (profileId: string) => void;
  onRemovePantryMark: (barcode: string) => void;
  onSelectBarcode: (barcode: string) => void;
}

export const ProfileManager: React.FC<ProfileManagerProps> = ({
  profiles,
  activeProfile,
  pantryMarks,
  onSelectProfile,
  onUpdateProfile,
  onCreateProfile,
  onDeleteProfile,
  onRemovePantryMark,
  onSelectBarcode,
}) => {
  const [newProfileName, setNewProfileName] = useState('');
  const [showNewProfileInput, setShowNewProfileInput] = useState(false);

  const [customName, setCustomName] = useState('');
  const [customKind, setCustomKind] = useState<TriggerKind>('intolerance');
  const [customAliases, setCustomAliases] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  const [expandedTriggerId, setExpandedTriggerId] = useState<string | null>(null);

  const enabledTriggers = activeProfile.triggers.filter((t) => t.enabled);
  const customTriggers = activeProfile.triggers.filter((t) => t.isCustom);
  const presetTriggers = activeProfile.triggers.filter((t) => !t.isCustom);
  const pantryList = Object.values(pantryMarks).sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );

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
    onUpdateProfile({
      ...activeProfile,
      triggers: activeProfile.triggers.filter((t) => t.id !== triggerId),
    });
  };

  const handleAddCustomTrigger = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = customName.trim();
    if (trimmed.length < 2) {
      setCustomError('Enter an ingredient or allergen name (at least 2 characters).');
      return;
    }
    const duplicate = activeProfile.triggers.some(
      (t) => t.name.toLowerCase() === trimmed.toLowerCase()
    );
    if (duplicate) {
      setCustomError(`"${trimmed}" is already in this profile.`);
      return;
    }

    const trigger = createCustomTrigger(trimmed, customKind, customAliases);
    onUpdateProfile({
      ...activeProfile,
      triggers: [...activeProfile.triggers, trigger],
    });
    setCustomName('');
    setCustomAliases('');
    setCustomError(null);
  };

  const handleCreateProfileSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProfileName.trim();
    if (!trimmed) return;
    const base = createDefaultProfile(trimmed);
    base.id = `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    onCreateProfile(base);
    setNewProfileName('');
    setShowNewProfileInput(false);
  };

  const handleSetDietaryPreference = (pref: DietaryPreference) => {
    onUpdateProfile({
      ...activeProfile,
      dietaryPreference: pref,
    });
  };

  return (
    <div className="space-y-6">
      {/* Profile Switcher & Rules */}
      <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-[#191C1A]">Dietary &amp; Allergen Profile</h2>
            <p className="text-sm text-[#404943] mt-1">
              Select all allergens, intolerances, and Vegetarian/Vegan rules for CinnaNone to flag.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowNewProfileInput((prev) => !prev)}
            className="min-h-[44px] px-4 py-2 rounded-full bg-[#EFF4F0] hover:bg-[#D3E8DD] text-sm font-medium text-[#191C1A] inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors"
          >
            <UserPlus className="w-4 h-4" />
            New Profile
          </button>
        </div>

        {/* Profile Selector */}
        <div className="flex flex-wrap items-center gap-2">
          {profiles.map((prof) => {
            const isActive = prof.id === activeProfile.id;
            const count = prof.triggers.filter((t) => t.enabled).length;
            return (
              <div key={prof.id} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => onSelectProfile(prof.id)}
                  className={`min-h-[44px] px-4 py-2 rounded-full text-sm font-medium transition-colors inline-flex items-center gap-2 whitespace-nowrap ${
                    isActive
                      ? 'bg-[#0D6E52] text-white'
                      : 'bg-[#EFF4F0] text-[#404943] hover:bg-[#E8EEE9]'
                  }`}
                >
                  {isActive && <Check className="w-4 h-4" />}
                  <span>{prof.name}</span>
                  <span className={`text-xs ${isActive ? 'text-[#BCEFD8]' : 'text-[#707973]'}`}>
                    ({count})
                  </span>
                </button>
                {profiles.length > 1 && isActive && (
                  <button
                    type="button"
                    onClick={() => onDeleteProfile(prof.id)}
                    aria-label={`Delete ${prof.name}`}
                    title={`Delete ${prof.name}`}
                    className="ml-1 min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#707973] hover:text-[#BA1A1A] hover:bg-[#FFDAD6]/60 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })}
        </div>

        {showNewProfileInput && (
          <form
            onSubmit={handleCreateProfileSubmit}
            className="flex flex-col sm:flex-row gap-2 pt-2 border-t border-[#E8EEE9]"
          >
            <input
              type="text"
              value={newProfileName}
              onChange={(e) => setNewProfileName(e.target.value)}
              placeholder="Profile name (e.g. Family Shop, Kids, Strict Allergy)"
              className="flex-1 min-h-[44px] px-4 py-2 rounded-xl border border-[#707973]/60 text-sm text-[#191C1A] focus:outline-none focus:ring-2 focus:ring-[#0D6E52]"
            />
            <button
              type="submit"
              className="min-h-[44px] px-5 py-2 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 whitespace-nowrap"
            >
              Create Profile
            </button>
          </form>
        )}

        {/* Optional Vegetarian & Vegan Preference Segmented Control */}
        <div className="rounded-2xl bg-[#EFF4F0] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-[#191C1A]">
              <Leaf className="w-4 h-4 text-[#0D6E52]" />
              Vegetarian / Vegan Check (Optional)
            </span>
            <span className="text-xs text-[#404943]">
              Turn on to also scan &amp; flag non-vegetarian or non-vegan ingredients
            </span>
          </div>

          <div
            role="group"
            aria-label="Dietary preference"
            className="grid grid-cols-1 sm:grid-cols-3 rounded-2xl border border-[#707973]/50 overflow-hidden bg-white"
          >
            {(
              [
                {
                  id: 'none',
                  title: 'Off (Default)',
                  sub: 'Only check your selected allergens & intolerances',
                },
                {
                  id: 'vegetarian',
                  title: 'Vegetarian',
                  sub: 'Flag gelatine, rennet, meat, fish & cochineal',
                },
                {
                  id: 'vegan',
                  title: 'Vegan',
                  sub: 'Flag all meat, dairy, eggs, honey & beeswax',
                },
              ] as const
            ).map((opt, idx) => {
              const active = activeProfile.dietaryPreference === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSetDietaryPreference(opt.id)}
                  className={`p-3 text-left transition-colors ${
                    idx > 0 ? 'border-t sm:border-t-0 sm:border-l border-[#707973]/40' : ''
                  } ${
                    active
                      ? 'bg-[#D3E8DD] text-[#0E2018]'
                      : 'hover:bg-[#F7FAF7] text-[#404943]'
                  }`}
                >
                  <span className="flex items-center gap-1.5 text-sm font-semibold">
                    {active && <Check className="w-4 h-4 shrink-0" />}
                    {opt.title}
                  </span>
                  <span className="block text-xs mt-0.5 opacity-85">{opt.sub}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Triggers Readout & Matching Rules */}
        <div className="rounded-2xl bg-[#EFF4F0] p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="text-xs font-semibold text-[#191C1A]">
              Currently Checking ({enabledTriggers.length}{' '}
              {enabledTriggers.length === 1 ? 'trigger' : 'triggers'})
            </span>
            <span className="text-xs text-[#404943]">
              {enabledTriggers.length === 0
                ? 'Select at least one trigger below'
                : enabledTriggers.map((t) => `${t.name} (${t.kind})`).join(' · ')}
            </span>
          </div>

          <div className="mt-4 pt-3 border-t border-[#DDE4DE] grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="flex items-start gap-3 cursor-pointer p-2.5 rounded-xl hover:bg-white/70 transition-colors">
              <input
                type="checkbox"
                checked={activeProfile.flagHiddenRisks}
                onChange={(e) =>
                  onUpdateProfile({
                    ...activeProfile,
                    flagHiddenRisks: e.target.checked,
                  })
                }
                className="mt-1 w-4 h-4 accent-[#0D6E52] rounded"
              />
              <span>
                <span className="block text-sm font-medium text-[#191C1A]">
                  Flag hidden &amp; ambiguous terms
                </span>
                <span className="block text-xs text-[#404943] mt-0.5">
                  Flags UK umbrella terms like &ldquo;Spices&rdquo;, &ldquo;Mixed Spice&rdquo;, &ldquo;Spice Extracts&rdquo;, and &ldquo;Flavourings&rdquo;.
                </span>
              </span>
            </label>

            <label className="flex items-start gap-3 cursor-pointer p-2.5 rounded-xl hover:bg-white/70 transition-colors">
              <input
                type="checkbox"
                checked={activeProfile.flagMayContain}
                onChange={(e) =>
                  onUpdateProfile({
                    ...activeProfile,
                    flagMayContain: e.target.checked,
                  })
                }
                className="mt-1 w-4 h-4 accent-[#0D6E52] rounded"
              />
              <span>
                <span className="block text-sm font-medium text-[#191C1A]">
                  Flag &ldquo;May contain&rdquo; trace warnings
                </span>
                <span className="block text-xs text-[#404943] mt-0.5">
                  Warns when factory cross-contamination statements match your allergens or intolerances.
                </span>
              </span>
            </label>
          </div>
        </div>
      </section>

      {/* Add Custom Allergen / Intolerance */}
      <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs">
        <h3 className="text-base font-semibold text-[#191C1A]">
          Add Custom Allergen or Intolerance
        </h3>
        <p className="text-xs text-[#404943] mt-1">
          Add any specific ingredient, spice, E-number, or additive not in the standard UK list (e.g., nutmeg, coriander, sorbitol, palm oil, MSG, apple).
        </p>

        <form onSubmit={handleAddCustomTrigger} className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-3">
          <div className="md:col-span-4">
            <label htmlFor="custom-trigger-name" className="block text-xs font-medium text-[#404943] mb-1">
              Ingredient / Allergen Name
            </label>
            <input
              id="custom-trigger-name"
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="e.g. Coriander, MSG, Apple"
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#707973]/60 text-sm text-[#191C1A] focus:outline-none focus:ring-2 focus:ring-[#0D6E52]"
            />
          </div>

          <div className="md:col-span-4">
            <label htmlFor="custom-trigger-aliases" className="block text-xs font-medium text-[#404943] mb-1">
              Optional Extra Keywords / E-numbers
            </label>
            <input
              id="custom-trigger-aliases"
              type="text"
              value={customAliases}
              onChange={(e) => setCustomAliases(e.target.value)}
              placeholder="e.g. cilantro, e621, yeast"
              className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#707973]/60 text-sm text-[#191C1A] focus:outline-none focus:ring-2 focus:ring-[#0D6E52]"
            />
          </div>

          <div className="md:col-span-2">
            <span className="block text-xs font-medium text-[#404943] mb-1">Type</span>
            <div className="grid grid-cols-2 rounded-xl border border-[#707973]/60 overflow-hidden min-h-[44px]">
              <button
                type="button"
                onClick={() => setCustomKind('allergy')}
                className={`text-xs font-medium transition-colors ${
                  customKind === 'allergy'
                    ? 'bg-[#D3E8DD] text-[#0E2018]'
                    : 'bg-white text-[#404943] hover:bg-[#EFF4F0]'
                }`}
              >
                Allergy
              </button>
              <button
                type="button"
                onClick={() => setCustomKind('intolerance')}
                className={`text-xs font-medium border-l border-[#707973]/40 transition-colors ${
                  customKind === 'intolerance'
                    ? 'bg-[#D3E8DD] text-[#0E2018]'
                    : 'bg-white text-[#404943] hover:bg-[#EFF4F0]'
                }`}
              >
                Intol.
              </button>
            </div>
          </div>

          <div className="md:col-span-2 flex items-end">
            <button
              type="submit"
              className="w-full min-h-[44px] px-4 py-2 rounded-full bg-[#0D6E52] text-white text-sm font-medium hover:brightness-110 transition-all inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Trigger
            </button>
          </div>
        </form>

        {customError && (
          <p role="alert" className="mt-2 text-xs text-[#BA1A1A]">
            {customError}
          </p>
        )}

        {customTriggers.length > 0 && (
          <div className="mt-5 pt-4 border-t border-[#E8EEE9] space-y-2">
            <h4 className="text-xs font-semibold text-[#404943]">Your Custom Triggers</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {customTriggers.map((trigger) => (
                <div
                  key={trigger.id}
                  className={`flex items-center justify-between gap-3 p-3.5 rounded-2xl border ${
                    trigger.enabled
                      ? 'border-[#0D6E52]/40 bg-[#BCEFD8]/30'
                      : 'border-[#DDE4DE] bg-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleToggleTrigger(trigger.id)}
                    className="flex items-center gap-3 text-left min-w-0 flex-1 min-h-[40px]"
                  >
                    <span
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                        trigger.enabled
                          ? 'bg-[#0D6E52] border-[#0D6E52] text-white'
                          : 'border-[#707973] bg-white'
                      }`}
                    >
                      {trigger.enabled && <Check className="w-3.5 h-3.5" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-[#191C1A] truncate">
                        {trigger.name}{' '}
                        <span className="text-xs font-normal text-[#404943]">
                          · {trigger.kind}
                        </span>
                      </span>
                      <span className="block text-xs text-[#404943] truncate">
                        Checks: {trigger.directKeywords.join(', ')}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleRemoveCustomTrigger(trigger.id)}
                    aria-label={`Remove ${trigger.name}`}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#707973] hover:text-[#BA1A1A] hover:bg-[#FFDAD6]/60 transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Standard UK Allergens & Intolerances Presets */}
      <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs">
        <div className="mb-4">
          <h3 className="text-base font-semibold text-[#191C1A]">
            UK Allergens &amp; Common Intolerances
          </h3>
          <p className="text-xs text-[#404943] mt-1">
            Includes Cinnamon (pre-enabled) plus the 14 UK regulated allergens and common sensitivities.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {presetTriggers.map((trigger) => {
            const isExpanded = expandedTriggerId === trigger.id;
            return (
              <div
                key={trigger.id}
                className={`rounded-2xl border p-4 transition-colors ${
                  trigger.enabled
                    ? 'border-[#0D6E52]/40 bg-[#BCEFD8]/25'
                    : 'border-[#DDE4DE] bg-white hover:bg-[#F7FAF7]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => handleToggleTrigger(trigger.id)}
                    className="flex items-start gap-3 text-left flex-1 min-w-0"
                  >
                    <span
                      className={`mt-0.5 w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                        trigger.enabled
                          ? 'bg-[#0D6E52] border-[#0D6E52] text-white'
                          : 'border-[#707973] bg-white'
                      }`}
                    >
                      {trigger.enabled && <Check className="w-3.5 h-3.5" />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold text-[#191C1A]">
                        {trigger.name}
                      </span>
                      <span className="block text-xs text-[#404943] mt-0.5 leading-relaxed">
                        {trigger.description}
                      </span>
                    </span>
                  </button>
                </div>

                <div className="mt-3 pt-2.5 border-t border-[#DDE4DE]/80 flex items-center justify-between gap-2">
                  <div className="inline-flex rounded-lg border border-[#707973]/40 overflow-hidden bg-white">
                    <button
                      type="button"
                      onClick={() => handleChangeTriggerKind(trigger.id, 'allergy')}
                      className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        trigger.kind === 'allergy'
                          ? 'bg-[#D3E8DD] text-[#0E2018]'
                          : 'text-[#404943] hover:bg-[#EFF4F0]'
                      }`}
                    >
                      Allergy
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangeTriggerKind(trigger.id, 'intolerance')}
                      className={`px-2.5 py-1 text-[11px] font-medium border-l border-[#707973]/40 transition-colors ${
                        trigger.kind === 'intolerance'
                          ? 'bg-[#D3E8DD] text-[#0E2018]'
                          : 'text-[#404943] hover:bg-[#EFF4F0]'
                      }`}
                    >
                      Intolerance
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedTriggerId(isExpanded ? null : trigger.id)}
                    className="text-xs font-medium text-[#404943] hover:text-[#191C1A] inline-flex items-center gap-1 py-1"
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
                  <div className="mt-2.5 pt-2.5 border-t border-[#DDE4DE]/80 text-[11px] text-[#404943] space-y-1.5">
                    <p>
                      <span className="font-semibold text-[#191C1A]">Direct matches:</span>{' '}
                      {trigger.directKeywords.join(', ')}
                    </p>
                    {trigger.hiddenRiskKeywords.length > 0 && (
                      <p>
                        <span className="font-semibold text-[#191C1A]">Hidden risk terms:</span>{' '}
                        {trigger.hiddenRiskKeywords.join(', ')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Saved Safe & Avoid Pantry Marks */}
      {pantryList.length > 0 && (
        <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs">
          <h3 className="text-base font-semibold text-[#191C1A]">
            Saved Pantry Products ({pantryList.length})
          </h3>
          <p className="text-xs text-[#404943] mt-1">
            Products you personally marked as Safe or Avoid after checking the label.
          </p>

          <div className="mt-4 divide-y divide-[#E8EEE9] border border-[#DDE4DE] rounded-2xl overflow-hidden">
            {pantryList.map((item) => (
              <div
                key={item.barcode}
                className="flex items-center justify-between gap-3 px-4 py-3 bg-white hover:bg-[#F7FAF7]"
              >
                <button
                  type="button"
                  onClick={() => onSelectBarcode(item.barcode)}
                  className="flex items-start gap-3 text-left flex-1 min-w-0"
                >
                  <span
                    className={`mt-0.5 w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                      item.status === 'safe'
                        ? 'bg-[#BCEFD8] text-[#002116]'
                        : 'bg-[#FFDAD6] text-[#410002]'
                    }`}
                  >
                    {item.status === 'safe' ? (
                      <BookmarkCheck className="w-4 h-4" />
                    ) : (
                      <BookmarkX className="w-4 h-4" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-[#191C1A] truncate">
                      {item.productName}
                    </span>
                    <span className="block text-xs text-[#404943]">
                      {item.status === 'safe' ? 'Saved Safe' : 'Marked Avoid'} · EAN{' '}
                      <span className="font-mono tabular-nums">{item.barcode}</span>
                      {item.brand ? ` · ${item.brand}` : ''}
                    </span>
                    {item.note && (
                      <span className="block text-xs text-[#191C1A] mt-1">{item.note}</span>
                    )}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => onRemovePantryMark(item.barcode)}
                  aria-label={`Remove ${item.productName} from pantry list`}
                  className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#707973] hover:text-[#BA1A1A] hover:bg-[#FFDAD6]/60 shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
