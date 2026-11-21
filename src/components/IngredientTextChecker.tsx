import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Leaf,
  OctagonAlert,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { analyzeIngredientText } from '../lib/allergenEngine';
import type { UserProfile } from '../types/allergen';

interface IngredientTextCheckerProps {
  profile: UserProfile;
  onOpenProfile: () => void;
}

const SAMPLE_LABELS = [
  {
    label: 'Bakery Cinnamon Bun',
    text: 'Wheat Flour (Wheat Flour, Calcium Carbonate, Iron, Niacin, Thiamin), Water, Sugar, Butter (Milk), Brown Sugar, Yeast, Cinnamon (1.5%), Free Range Egg, Salt. May contain nuts and sesame.',
  },
  {
    label: 'UK Curry Sauce (Hidden Spices)',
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
}) => {
  const [rawText, setRawText] = useState('');

  const analysis = useMemo(() => {
    if (!rawText.trim()) return null;
    return analyzeIngredientText(rawText, profile);
  }, [rawText, profile]);

  const activeNames = profile.triggers
    .filter((t) => t.enabled)
    .map((t) => t.name)
    .join(', ');

  return (
    <section className="bg-white rounded-[28px] p-5 sm:p-6 border border-[#DDE4DE] shadow-xs space-y-5">
      <div>
        <h2 className="text-xl font-bold text-[#191C1A]">Ingredient Text Checker</h2>
        <p className="text-sm text-[#404943] mt-1">
          Paste any ingredient list from Tesco, Sainsbury&apos;s, Ocado, Waitrose, or a bakery label to check triggers and Vegetarian/Vegan suitability for{' '}
          <span className="font-medium text-[#191C1A]">{profile.name}</span>.
        </p>
        <p className="text-xs text-[#404943] mt-1">
          Active triggers: {activeNames || 'None selected'}{' '}
          <button type="button" onClick={onOpenProfile} className="underline hover:text-[#191C1A]">
            Edit profile
          </button>
        </p>
      </div>

      <div>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <label htmlFor="paste-ingredients" className="text-xs font-medium text-[#404943]">
            Ingredients Text
          </label>
          {rawText && (
            <button
              type="button"
              onClick={() => setRawText('')}
              className="text-xs font-medium text-[#404943] hover:text-[#191C1A] underline"
            >
              Clear text
            </button>
          )}
        </div>
        <textarea
          id="paste-ingredients"
          rows={5}
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          placeholder="Paste ingredient list here, e.g. Wheat flour, sugar, vegetable oils, soya flour, cinnamon, spices..."
          className="w-full p-4 rounded-2xl border border-[#707973]/60 text-sm text-[#191C1A] placeholder:text-[#707973] focus:outline-none focus:ring-2 focus:ring-[#0D6E52] leading-relaxed"
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-[#707973]">Load sample label:</span>
        {SAMPLE_LABELS.map((sample) => (
          <button
            key={sample.label}
            type="button"
            onClick={() => setRawText(sample.text)}
            className="min-h-[36px] px-3 py-1 rounded-lg bg-[#EFF4F0] hover:bg-[#D3E8DD] text-xs font-medium text-[#191C1A] transition-colors"
          >
            {sample.label}
          </button>
        ))}
      </div>

      {analysis && (
        <div className="space-y-4 pt-3 border-t border-[#E8EEE9]">
          {analysis.verdict === 'avoid' && (
            <div className="rounded-2xl bg-[#FFDAD6] p-4 flex items-start gap-3">
              <OctagonAlert className="w-5 h-5 text-[#BA1A1A] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#410002]">
                  Flagged Triggers Found ({analysis.matches.length})
                </h3>
                <p className="text-xs text-[#410002] mt-1">
                  {analysis.matches
                    .map((m) => `${m.triggerName}: "${m.matchedTerms.join(', ')}"`)
                    .join(' · ')}
                </p>
              </div>
            </div>
          )}

          {analysis.verdict === 'hidden_risk' && (
            <div className="rounded-2xl bg-[#FFDF9E] p-4 flex items-start gap-3">
              <TriangleAlert className="w-5 h-5 text-[#8C5000] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#3B2800]">
                  Possible Hidden Source Detected
                </h3>
                <p className="text-xs text-[#3B2800] mt-1">
                  {analysis.matches
                    .map((m) => `${m.triggerName}: "${m.matchedTerms.join(', ')}"`)
                    .join(' · ')}
                </p>
              </div>
            </div>
          )}

          {analysis.verdict === 'may_contain' && (
            <div className="rounded-2xl bg-[#FFDF9E] p-4 flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#8C5000] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#3B2800]">
                  May Contain Trace Warning
                </h3>
                <p className="text-xs text-[#3B2800] mt-1">
                  {analysis.matches
                    .map((m) => `${m.triggerName}: "${m.matchedTerms.join(', ')}"`)
                    .join(' · ')}
                </p>
              </div>
            </div>
          )}

          {analysis.verdict === 'safe' && (
            <div className="rounded-2xl bg-[#BCEFD8] p-4 flex items-start gap-3">
              <ShieldCheck className="w-5 h-5 text-[#0D6E52] shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-bold text-[#002116]">
                  No Active Triggers Detected in Text
                </h3>
                <p className="text-xs text-[#002116] mt-1">
                  Checked against {analysis.activeTriggerCount} active profile{' '}
                  {analysis.activeTriggerCount === 1 ? 'trigger' : 'triggers'}.
                </p>
              </div>
            </div>
          )}

          {profile.dietaryPreference !== 'none' && (
            <div className="rounded-2xl bg-[#EFF4F0] p-3.5 flex items-start gap-2.5 text-xs text-[#191C1A]">
              <Leaf className="w-4 h-4 text-[#0D6E52] shrink-0 mt-0.5" />
              <span>{analysis.dietarySuitability.summary}</span>
            </div>
          )}

          <div className="rounded-2xl bg-[#EFF4F0] p-4 text-sm text-[#191C1A] leading-relaxed">
            {analysis.segments.map((seg, i) => {
              if (!seg.severity) {
                return <React.Fragment key={i}>{seg.text}</React.Fragment>;
              }
              const cls =
                seg.severity === 'direct'
                  ? 'bg-[#FFDAD6] text-[#410002] font-semibold px-1 rounded-xs underline decoration-[#BA1A1A] decoration-2 underline-offset-2'
                  : 'bg-[#FFDF9E] text-[#3B2800] font-semibold px-1 rounded-xs underline decoration-[#8C5000] decoration-dashed underline-offset-2';
              return (
                <mark key={i} title={`Matches: ${seg.triggerNames.join(', ')}`} className={cls}>
                  {seg.text}
                </mark>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
