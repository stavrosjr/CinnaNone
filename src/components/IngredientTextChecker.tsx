import React, { useMemo, useState } from 'react';
import { analyzeIngredientText } from '../lib/allergenEngine';
import type { UserProfile } from '../types/allergen';
import { DietaryCheckPanel } from './DietaryCheckPanel';
import { DietaryTicks, ResultBanner } from './StatusBadge';

interface IngredientTextCheckerProps {
  profile: UserProfile;
  onOpenProfile: () => void;
  embedded?: boolean;
}

const SAMPLE_LABELS = [
  {
    label: 'Cinnamon Bun',
    text: 'Wheat Flour (Wheat Flour, Calcium Carbonate, Iron, Niacin, Thiamin), Water, Sugar, Butter (Milk), Brown Sugar, Yeast, Cinnamon (1.5%), Free Range Egg, Salt. May contain nuts and sesame.',
  },
  {
    label: 'Curry Sauce (Spices)',
    text: 'Water, Tomatoes (28%), Onion, Cream (Milk), Rapeseed Oil, Sugar, Modified Maize Starch, Garlic Puree, Ginger Puree, Spices, Salt, Coriander Leaf, Concentrated Lemon Juice.',
  },
  {
    label: 'Vegan Chocolate Biscuit',
    text: 'Wheat Flour, Sugar, Palm Oil, Fat-Reduced Cocoa Powder, Glucose-Fructose Syrup, Wheat Starch, Raising Agents, Salt, Emulsifier (Soya Lecithin), Natural Vanilla Flavouring.',
  },
];

export const IngredientTextChecker: React.FC<IngredientTextCheckerProps> = ({
  profile,
  onOpenProfile,
  embedded = false,
}) => {
  const [rawText, setRawText] = useState('');

  const analysis = useMemo(() => {
    if (!rawText.trim()) return null;
    return analyzeIngredientText(rawText, profile, { includeCulinaryAmbiguity: true });
  }, [rawText, profile]);

  const parsedIngredientItems = useMemo(() => {
    return rawText
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2)
      .slice(0, 40);
  }, [rawText]);

  const activeNames = profile.triggers
    .filter((t) => t.enabled)
    .map((t) => t.name)
    .join(', ');

  const Wrapper = embedded ? 'div' : 'section';
  const wrapperClass = embedded
    ? 'space-y-4'
    : 'bg-white rounded-3xl p-4 shadow-[0_4px_20px_rgba(30,36,33,0.05)] border border-[#EAE4D9] space-y-4';

  return (
    <Wrapper className={wrapperClass}>
      <div>
        {!embedded && (
          <h2 className="text-lg font-extrabold text-[#1E2421] tracking-tight">
            Paste Ingredient List
          </h2>
        )}
        <p className="text-xs text-[#646E68]">
          Checking pasted text against{' '}
          <span className="font-semibold text-[#1E2421]">
            {activeNames || 'No triggers selected'}
          </span>{' '}
          ·{' '}
          <button
            type="button"
            onClick={onOpenProfile}
            className="font-semibold text-[#146C43] underline"
          >
            Edit profile
          </button>
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <label
            htmlFor="paste-ingredients"
            className="text-[11px] font-bold uppercase tracking-wider text-[#6E7771]"
          >
            Ingredients
          </label>
          {rawText && (
            <button
              type="button"
              onClick={() => setRawText('')}
              className="text-xs font-semibold text-[#646E68] hover:text-[#1E2421] underline"
            >
              Clear
            </button>
          )}
        </div>
        <textarea
          id="paste-ingredients"
          rows={5}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="Paste ingredients from any pack, menu, or website (e.g. Wheat flour, sugar, soya flour, cinnamon, spices...)"
          className="w-full p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white text-xs text-[#1E2421] placeholder:text-[#98A09B] outline-none leading-relaxed transition-all"
        />
      </div>

      <div className="space-y-1.5">
        <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E7771]">
          Sample Labels
        </span>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
          {SAMPLE_LABELS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              onClick={() => setRawText(sample.text)}
              className="shrink-0 px-3 py-1.5 rounded-full bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#E4DDD0] text-xs font-semibold text-[#1E2421] transition-colors whitespace-nowrap"
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      {analysis && (
        <div className="space-y-3 pt-3 border-t border-[#F1ECE3]">
          <ResultBanner analysis={analysis} />

          <div className="space-y-2">
            <DietaryTicks suitability={analysis.dietarySuitability} />
            <DietaryCheckPanel
              title="Pasted Ingredient List"
              ingredients={parsedIngredientItems}
              profile={profile}
              suitability={analysis.dietarySuitability}
            />
          </div>

          <div className="rounded-2xl bg-[#FAF7F2] border border-[#EAE4D9] p-3.5 text-xs text-[#2F3733] leading-relaxed">
            {analysis.segments.map((seg, i) => {
              if (!seg.severity) {
                return <React.Fragment key={i}>{seg.text}</React.Fragment>;
              }
              const cls =
                seg.severity === 'direct'
                  ? 'bg-[#C85A28]/15 text-[#9E3E14] font-bold px-1 py-0.5 rounded-md border border-[#C85A28]/30'
                  : 'bg-amber-500/20 text-amber-900 font-bold px-1 py-0.5 rounded-md border border-amber-500/40';
              return (
                <mark key={i} title={`Matches: ${seg.triggerNames.join(', ')}`} className={cls}>
                  {seg.text}
                </mark>
              );
            })}
          </div>
        </div>
      )}
    </Wrapper>
  );
};
