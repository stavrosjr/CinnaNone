import React from 'react';
import {
  Bookmark,
  BookOpen,
  CakeSlice,
  ChefHat,
  Coffee,
  CupSoda,
  Flame,
  Heart,
  Sandwich,
  Soup,
  UtensilsCrossed,
  Wheat,
} from 'lucide-react';
import type { RecipeBookStatus } from '../types/allergen';

interface CategoryVisual {
  bgClass: string;
  iconClass: string;
  Icon: React.ComponentType<{ className?: string }>;
}

const CATEGORY_VISUALS: Record<string, CategoryVisual> = {
  'Mains & Dinners': {
    bgClass: 'bg-[#EAF1EC]',
    iconClass: 'text-[#146C43]/75',
    Icon: UtensilsCrossed,
  },
  'Pasta & Rice': {
    bgClass: 'bg-[#F5F0E4]',
    iconClass: 'text-[#8A6518]/75',
    Icon: Wheat,
  },
  'Breakfast & Brunch': {
    bgClass: 'bg-[#F6EFE2]',
    iconClass: 'text-[#9A6316]/75',
    Icon: Coffee,
  },
  'Soups & Salads': {
    bgClass: 'bg-[#E8F2EC]',
    iconClass: 'text-[#1F6E4A]/75',
    Icon: Soup,
  },
  'Light Bites & Sides': {
    bgClass: 'bg-[#F2ECE2]',
    iconClass: 'text-[#6B5E4C]/75',
    Icon: Sandwich,
  },
  'Baking & Desserts': {
    bgClass: 'bg-[#F7EBE6]',
    iconClass: 'text-[#B04819]/75',
    Icon: CakeSlice,
  },
  'Drinks & Smoothies': {
    bgClass: 'bg-[#E8F1F0]',
    iconClass: 'text-[#1E6560]/75',
    Icon: CupSoda,
  },
  'Sauces & Basics': {
    bgClass: 'bg-[#F5ECE7]',
    iconClass: 'text-[#9E3E14]/75',
    Icon: Flame,
  },
  'Copycat Recipes': {
    bgClass: 'bg-[#E7F2EC]',
    iconClass: 'text-[#146C43]/80',
    Icon: ChefHat,
  },
};

const DEFAULT_CATEGORY_VISUAL: CategoryVisual = {
  bgClass: 'bg-[#EFECE6]',
  iconClass: 'text-[#646E68]/75',
  Icon: BookOpen,
};

function getCategoryVisual(category: string): CategoryVisual {
  return CATEGORY_VISUALS[category] || DEFAULT_CATEGORY_VISUAL;
}

interface RecipeThumbnailProps {
  photoUrl?: string;
  title: string;
  category: string;
  variant: 'tile' | 'list';
  bookStatus?: RecipeBookStatus;
  hideStatusBadge?: boolean;
  onPhotoError?: () => void;
}

export const RecipeThumbnail: React.FC<RecipeThumbnailProps> = ({
  photoUrl,
  title,
  category,
  variant,
  bookStatus,
  hideStatusBadge = false,
  onPhotoError,
}) => {
  const { bgClass, iconClass, Icon } = getCategoryVisual(category);

  if (variant === 'tile') {
    return (
      <div
        className={`relative aspect-[16/9] w-full overflow-hidden border-b border-[#F1ECE3] shrink-0 flex items-center justify-center ${
          photoUrl ? 'bg-[#FAF7F2]' : bgClass
        }`}
      >
        {photoUrl ? (
          <img
            src={photoUrl}
            alt={title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={onPhotoError}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="flex flex-col items-center justify-center gap-1 select-none" aria-hidden="true">
            <Icon className={`w-7 h-7 stroke-[1.75] ${iconClass}`} />
          </div>
        )}

        {!hideStatusBadge && bookStatus && bookStatus !== 'saved' && (
          <span
            aria-label={bookStatus === 'favourite' ? 'Favourite recipe' : 'Try Later recipe'}
            title={bookStatus === 'favourite' ? 'Favourite' : 'Try Later'}
            className="absolute top-1.5 right-1.5 w-6 h-6 rounded-full bg-white/92 backdrop-blur-xs border border-[#EAE4D9]/80 shadow-2xs flex items-center justify-center"
          >
            {bookStatus === 'favourite' ? (
              <Heart className="w-3 h-3 fill-[#C85A28] text-[#C85A28]" />
            ) : (
              <Bookmark className="w-3 h-3 fill-[#146C43] text-[#146C43]" />
            )}
          </span>
        )}
      </div>
    );
  }

  return (
    <div
      className={`w-12 h-12 sm:w-[52px] sm:h-[52px] rounded-xl overflow-hidden shrink-0 border border-[#EAE4D9] flex items-center justify-center ${
        photoUrl ? 'bg-[#FAF7F2]' : bgClass
      }`}
    >
      {photoUrl ? (
        <img
          src={photoUrl}
          alt={title}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={onPhotoError}
          className="w-full h-full object-cover"
        />
      ) : (
        <Icon className={`w-5 h-5 stroke-[1.75] ${iconClass}`} aria-hidden="true" />
      )}
    </div>
  );
};

interface ReaderIconActionProps {
  label: string;
  ariaLabel?: string;
  tooltipAlign?: 'center' | 'right';
  disabled?: boolean;
  tone?: 'default' | 'accent' | 'danger';
  href?: string;
  onClick?: () => void;
  children: React.ReactNode;
}

export const ReaderIconAction: React.FC<ReaderIconActionProps> = ({
  label,
  ariaLabel,
  tooltipAlign = 'center',
  disabled = false,
  tone = 'default',
  href,
  onClick,
  children,
}) => {
  const toneClass =
    tone === 'danger'
      ? 'text-[#9E3E14] hover:bg-[#C85A28]/10 hover:text-[#8A320C]'
      : tone === 'accent'
        ? 'text-[#146C43] hover:bg-[#E7F2EC]'
        : 'text-[#4B544F] hover:bg-[#EFEAE1] hover:text-[#1E2421]';

  const baseClass = `w-8 h-8 sm:w-9 sm:h-9 rounded-lg flex items-center justify-center transition-colors disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#146C43] ${toneClass}`;

  const tooltipPosClass =
    tooltipAlign === 'right'
      ? 'right-0'
      : 'left-1/2 -translate-x-1/2';

  return (
    <span className="relative inline-flex group/tip">
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={ariaLabel || label}
          title={label}
          className={baseClass}
        >
          {children}
        </a>
      ) : (
        <button
          type="button"
          onClick={onClick}
          disabled={disabled}
          aria-label={ariaLabel || label}
          title={label}
          className={baseClass}
        >
          {children}
        </button>
      )}
      <span
        role="tooltip"
        className={`pointer-events-none absolute top-full mt-1.5 z-30 ${tooltipPosClass} px-2 py-1 rounded-md bg-[#1E2421] text-white text-[10px] font-semibold leading-none whitespace-nowrap shadow-sm opacity-0 scale-95 group-hover/tip:opacity-100 group-hover/tip:scale-100 group-focus-within/tip:opacity-100 group-focus-within/tip:scale-100 transition-[opacity,transform] duration-150 hidden sm:block`}
      >
        {label}
      </span>
    </span>
  );
};
