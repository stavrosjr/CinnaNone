import React, { useEffect, useState } from 'react';
import { Loader2, LogIn, Users, X } from 'lucide-react';
import type { FamilyInvite, FamilyMemberColorKey } from '../types/allergen';
import { FamilyColorPicker } from './FamilyColorPicker';

interface FamilyInviteModalProps {
  isOpen: boolean;
  isSignedIn: boolean;
  defaultDisplayName: string;
  invite: FamilyInvite | null;
  isLoading: boolean;
  isJoining: boolean;
  error: string | null;
  onSignIn: () => void;
  onConfirmJoin: (displayName: string, colorKey: FamilyMemberColorKey) => void;
  onClose: () => void;
}

export const FamilyInviteModal: React.FC<FamilyInviteModalProps> = ({
  isOpen,
  isSignedIn,
  defaultDisplayName,
  invite,
  isLoading,
  isJoining,
  error,
  onSignIn,
  onConfirmJoin,
  onClose,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [colorKey, setColorKey] = useState<FamilyMemberColorKey>('terracotta');

  useEffect(() => {
    if (!isOpen) return;
    if (invite) {
      setDisplayName(invite.suggestedName || defaultDisplayName || 'Me');
      setColorKey(invite.suggestedColor || 'terracotta');
    } else {
      setDisplayName(defaultDisplayName || 'Me');
      setColorKey('terracotta');
    }
  }, [isOpen, invite, defaultDisplayName]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = displayName.trim();
    if (!clean || isJoining) return;
    onConfirmJoin(clean, colorKey);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="family-invite-modal-title"
      className="fixed inset-0 z-50 bg-[#1E2421]/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE4D9] shadow-2xl overflow-hidden">
        <div className="px-5 pt-4 pb-3 border-b border-[#F1ECE3] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#E7F2EC] text-[#146C43] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="family-invite-modal-title"
                className="text-sm font-extrabold text-[#1E2421] truncate font-display"
              >
                Family Shopping List Invite
              </h2>
              <p className="text-[11px] text-[#646E68] truncate">
                Your own list feeds into the shared central basket
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite"
            className="min-w-[44px] min-h-[44px] rounded-xl text-[#646E68] hover:text-[#1E2421] hover:bg-[#FAF7F2] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {!isSignedIn ? (
            <div className="space-y-4 text-center py-2">
              <p className="text-xs text-[#646E68] leading-relaxed">
                Sign in with Google to open this family invite link, manage your own list, and send items to the central shopping list.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={onSignIn}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-[#146C43] hover:bg-[#198251] text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <LogIn className="w-4 h-4" />
                  Sign in with Google
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2.5 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                >
                  Not Now
                </button>
              </div>
            </div>
          ) : isLoading ? (
            <div className="py-8 flex flex-col items-center gap-2.5 text-center">
              <Loader2 className="w-6 h-6 text-[#146C43] animate-spin" />
              <p className="text-xs font-semibold text-[#646E68]">
                Checking family list invite...
              </p>
            </div>
          ) : error || !invite ? (
            <div className="space-y-4 text-center py-2">
              <p className="text-xs font-semibold text-[#9E3E14]">
                {error || 'This family invite link has expired or been revoked.'}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
              >
                Close
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="rounded-2xl bg-[#E7F2EC]/70 border border-[#146C43]/20 p-3.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#146C43]">
                  Joining Central List
                </div>
                <div className="text-base font-extrabold text-[#1E2421] mt-0.5 truncate">
                  {invite.listTitle}
                </div>
                <p className="text-[11px] text-[#4B544F] mt-1">
                  Items you add to your list appear on the organiser&apos;s central list tagged with your name.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="family-join-display-name"
                  className="block text-xs font-bold text-[#1E2421]"
                >
                  Your name on this list
                </label>
                <input
                  id="family-join-display-name"
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={40}
                  required
                  placeholder="e.g. Sarah, Dad, Sam"
                  className="w-full min-h-[44px] bg-[#FAF7F2] border border-[#DDD6C9] focus:border-[#146C43] focus:bg-white rounded-xl px-3.5 py-2 text-sm text-[#1E2421] outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#1E2421]">
                  Highlight colour
                </span>
                <FamilyColorPicker value={colorKey} onChange={setColorKey} align="right" />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#FAF7F2] hover:bg-[#EFEAE1] border border-[#DDD6C9] text-xs font-bold text-[#1E2421]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!displayName.trim() || isJoining}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#146C43] hover:bg-[#198251] disabled:opacity-55 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                >
                  {isJoining ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Joining...</span>
                    </>
                  ) : (
                    <span>Join &amp; Open My List</span>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
