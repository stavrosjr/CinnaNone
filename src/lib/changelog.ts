export interface ChangelogEntry {
  version: string;
  title: string;
  changes: string[];
}

export const APP_CHANGELOG: ChangelogEntry[] = [
  {
    version: '1.4.0',
    title: 'Recipe Bundle Import & Backup',
    changes: [
      'Replaced Paprika import with offline .cinnanone.json / .json recipe-bundle import (picker, drag-and-drop, or paste) with full preview and duplicate skipping.',
      'Added one-tap Backup export inside Recipe Book (+ Add) to download all saved recipes as a .cinnanone.json file for safe keeping.',
    ],
  },
  {
    version: '1.3.0',
    title: 'Offline Non-AI Recipe Import',
    changes: [
      'Added a Paste Text (No AI) tab inside Import Photo or File to parse copied text from Google Lens, notes, or websites offline.',
      'Added an on-device browser OCR mode (powered by Tesseract.js) with zero AI credits required and a one-tap fallback button when AI scanning hits credit or busy errors.',
    ],
  },
  {
    version: '1.2.1',
    title: 'Scanner Credit Error Fix',
    changes: [
      'Fixed recipe and label OCR showing "scanner is busy" when AI prepayment credits are depleted (HTTP 402) and stopped wasted fallback retries.',
    ],
  },
  {
    version: '1.2.0',
    title: 'Tablet Recipe Reader Redesign',
    changes: [
      'Redesigned the tablet Recipe Reader with a pinned slim action bar and a Hide/Show info toggle so Ingredients and Method glide smoothly over the dish photo and metadata.',
      'Folded quiet Safe dietary status into the collapsible hero while keeping allergen Alerts pinned right under the action bar.',
    ],
  },
  {
    version: '1.1.1',
    title: 'Household Sync Permission Fix',
    changes: [
      'Fixed a Firestore list-query permissions error when detecting linked RememberThings households on sign-in.',
    ],
  },
  {
    version: '1.1.0',
    title: 'Custom Member Colours, Recipe List Import & School Ingredient Tags',
    changes: [
      'Added full custom hex colour pickers and editable #RRGGBB codes alongside quick presets for household members, rendered across Profile Manager, Recipes, Shopping List, and In Shop mode.',
      'Added an Add Ingredients to List checklist picker on saved recipes to send selected ingredients to the shared Family Shopping List under a chosen person’s name and optionally schedule a household food event.',
      'Added person filtering tabs, Group by person sections, and compact School badges for food lesson items imported from RememberThings in both Family Shopping List and In Shop mode.',
    ],
  },
  {
    version: '1.0.24',
    title: 'Google Recipe Photo Search, Auto Source Linking & Bulk Approval Queue',
    changes: [
      'Upgraded Web Photo search to use live Google Search recipe-page matching (via server-side search grounding) so searching specific dishes, chefs, or websites like BBC Good Food, Mary Berry, or Pinch of Nom finds the real dish photo—great for printed recipes scanned into your book.',
      'Fixed the repeated-photo bug by sending your exact search text verbatim (no more silent word stripping or falling back to only the last two words in a small catalogue), with uncached fresh queries and an optional Include key ingredients toggle chip.',
      'Checks a recipe’s own saved website link first when present, and automatically supplements with Wikimedia Commons and exact-match TheMealDB only when Google Search returns fewer than 6 unique photos—plus displays each photo’s real source domain via a reliable server preview proxy that auto-hides blocked images.',
      'Automatically saves the matched recipe webpage link when you pick a website photo for a recipe that does not already have a source link (leaving existing links untouched and ignoring generic open photos).',
      'Added a manual backup bar with a Paste URL box (accepting either a direct JPG/PNG/WebP image link or a full recipe webpage URL to extract all its dish photos) alongside a pre-filled Open Google Images shortcut.',
      'Replaced blind bulk Auto-fill with a Find Matches to Review approval queue featuring Pause/Resume progress, quick-tap 4-photo review strips per recipe, Skip and Edit search controls, and an optional Approve all #1 button.',
    ],
  },
  {
    version: '1.0.23',
    title: 'Full-Screen Camera, 15-Page Batched OCR, Allergen Deep Check & Message Import',
    changes: [
      'Upgraded the in-app camera to an edge-to-edge full-screen viewfinder with a Full Frame / Fill toggle and continuous multi-page capture (snap all recipe pages in a row with a live thumbnail strip, then tap Done).',
      'Raised the recipe photo/file import limit from 6 to 15 pages with automatic 3-page batching, progress bar, Cancel support (saving completed batches), and faster lite-model fallbacks so multi-page AI scans no longer lock up.',
      'Fixed Append Page in Recipe Editor & Reader: raised the limit to 15 auto-batched pages, stripped large base64 dish photos from merge payloads, added both Take Pages (camera) and Choose Files options, kept file inputs always mounted, and surfaced live progress and error banners directly inside the modal.',
      'Upgraded AI Deep Check to inspect hidden allergens and intolerances alongside vegetarian/vegan status (e.g. flagging hot cross buns, mince pies, gingerbread, and Biscoff for cinnamon/mixed spice), fixed mid-word summary truncation, expanded instant local cinnamon hidden-risk detection, and wired AI allergen alerts into the Recipe Reader header badge.',
      'Added WhatsApp / app message import to Shop: registered Android PWA Share Target (Share → CinnaNone) plus an in-app Paste button that extracts items, quantities, and notes with free-tier AI (or offline Quick Split) and checks every item against your active allergen profile.',
      'Added a free Mass-Add Recipe Photos manager (under Recipe Book → + Add) supporting multi-photo gallery upload with filename auto-matching, camera capture, and free public food photo search via TheMealDB & Wikimedia Commons (also available as a quick Web Photo button in Recipe Reader and Editor).',
      'Added a third Categories view toggle alongside List and Tiles in Recipe Book with collapsible category sections, counts, and Expand/Collapse all controls.',
    ],
  },
  {
    version: '1.0.22',
    title: 'Unified Compact Tab UX Across All Tabs',
    changes: [
      'Kept Dietary, Ingredients to use, and Meal focus always expanded inside Find Recipes with a full-width dish search bar, and moved the Sort menu to appear alongside results once recipes load.',
      'Redesigned Shop to match Recipe Book: Shopping List is the default view with a top-right Price Watch button (and back button to return), merging the header and search/add bar into one compact card on mobile while keeping the two-column split layout on desktop.',
      'Compacted Scan History to match Recipe Book with a single-row Search, Filters, shared Sort menu, and List/Tiles toolbar, compact Export and Clear All icon buttons with tooltips, rounded-xl filter/category chips, and removed the redundant signed-in email badge.',
      'Aligned Scan and Timers headers with the same title scale, spacing, muted counts, and top-right action buttons (+ Custom in Timers, Edit in Scan).',
      'Extended phone Back button support to close History Filters/Clear confirmation, Shop mobile drawers, and step back from Price Watch to Shopping List.',
    ],
  },
  {
    version: '1.0.21',
    title: 'Recipe Book Default, 2-Row Header & Quick Listing Toggles',
    changes: [
      'Made Recipe Book the default tab when opening Recipes, with a clean Find Recipes button in the top-right corner (and a back button to return to Recipe Book).',
      'Compacted the Recipe Book header into two tidy rows: Search, a single expandable + Add/Import button (URL, Photo/File, Add Custom), Filters, compact Sort, and List/Tiles view toggle — with Dietary mode, UK/Original default units, and Shop target tucked inside the Filters drawer (and Dietary inside Find Recipes Options).',
      'Added quick-toggle Favourite and Try Later icon buttons directly on both Tile cards and List rows so you can flag or unflag recipes at a glance without opening them.',
      'Updated Copycat recipe naming to "Item Name (Copycat)" for both newly generated and existing saved copycat recipes.',
      'Extended phone hardware/gesture Back button navigation so open Add/Import and Filters drawers close first, and pressing Back from Find Recipes steps back to Recipe Book.',
    ],
  },
  {
    version: '1.0.20',
    title: 'Compact Recipe Book & Streamlined Recipe Reader',
    changes: [
      'Redesigned Recipe Book tile cards and list rows into compact, single-glance layouts showing title, cook time, optional star rating, Favourite/Try Later markers, and crisp safety icons.',
      'Added soft warm-tinted category icon thumbnails whenever a recipe has no photo (or if a photo fails to load) so photo and no-photo recipes align at identical heights across both Tile and List views.',
      'Removed the duplicated recipe title in the Recipe Reader and placed Favourite and Try Later toggles right at the top of the summary card beside compact icon actions (Share, Add Page, Open Link, Edit, Delete, and Add photo) with hover tooltips.',
      'Added a floating frosted photo-control pill (Change photo · Remove) on dish photos, collapsed the dietary verdict and AI Deep Dietary Check into a single-line expandable accordion, merged shopping/scaling/swaps and hairline ingredient rows into one unified card, and tightened Method steps.',
    ],
  },
  {
    version: '1.0.19',
    title: 'Unified File Upload, Optional Recipe Flags & Star Ratings',
    changes: [
      'Folded Paprika (.paprikarecipe / .paprikarecipes) imports directly into the single Choose Files button (removing the separate Paprika button) with unrestricted mobile picking so Android never greys out Paprika files.',
      'Made Favourite and Try Later optional toggle flags — newly imported and custom recipes now save unflagged in your Recipe Book by default, and tapping an active flag turns it off without deleting the recipe.',
      'Added a 1–5 star rating system across the Recipe Reader, Add/Edit Recipe editor, Recipe Book cards, and Sort menu (Highest rated), synced across devices and automatically importing star ratings from Paprika exports.',
    ],
  },
  {
    version: '1.0.18',
    title: 'Recipe Food Photos, Paprika Import & Icon Clarity',
    changes: [
      'Added optional dish photos to saved recipes — capture with the camera, pick from your gallery, auto-fetch from imported recipe URLs, or import embedded photos from Paprika.',
      'Photos are automatically compressed on-device and synced across your devices via cloud sync, with clean thumbnails on Recipe Book tiles/lists and a compact banner in the Recipe Reader.',
      'Added Paprika importer supporting both single .paprikarecipe files and bulk .paprikarecipes archive bundles with full AI UK metric conversion, allergy/vegetarian swaps, local fallback if busy, live progress, and automatic duplicate skipping.',
      'Renamed "Staples" / "Frequent Staples" to "Frequently bought" across Shopping Lists.',
      'Reserved the sparkle star icon strictly for AI-powered features and replaced it with clearer icons across Shop, Nutrition badges, and the App Tour.',
    ],
  },
  {
    version: '1.0.17',
    title: 'AI Deep Scan Recipe OCR, Multi-Card Import & Speed Polish',
    changes: [
      'Fixed recipe image OCR timeouts by switching to the stronger vision model first, raising server time budgets, hardening JSON parsing, and adding clear timeout/busy error messages.',
      'Added a two-step AI Deep Scan reader (with automatic fallback) tailored for low-contrast pastel recipe cards, 2-column layouts, watermarked titles, and inverted black-and-white photos.',
      'Improved image preparation so recipe cards are no longer upscaled/blurred and tall screenshots keep crisp text width.',
      'Added a Combine into 1 / Separate recipes toggle when staging multiple recipe cards, live scan step progress with Cancel, inline Retry / Deep Scan buttons, Recipe Book search clear button, and hid the duplicate background error banner.',
      'Added Undo and confirmation toasts for crossing off, removing, and sharing items in Shopping Lists.',
    ],
  },
  {
    version: '1.0.16',
    title: 'Phone Back Navigation, Full Filter Labels & Sort Polish',
    changes: [
      'Added phone hardware/gesture Back button navigation that closes open popups, readers, and drawers layer-by-layer before stepping back through your visited tabs.',
      'Restored full Favourites and Try Later wording in Recipe Book filters with a clean 2×2 mobile grid and 4-column desktop row.',
      'Fixed the Sort menu position on narrow screens so it never clips past the left edge.',
    ],
  },
  {
    version: '1.0.15',
    title: 'Recipe Sorting Across Book & Find',
    changes: [
      'Added a compact Sort button beside Filters in Recipe Book and beside Options in Find Recipes.',
      'Added sorting by Newest/Oldest saved, Name (A–Z and Z–A), and Quickest/Longest cook time, with Recipe Book sort preference saved automatically.',
    ],
  },
  {
    version: '1.0.14',
    title: 'Split Recipe Reader, Clear Add-All & Cleaner Chrome',
    changes: [
      'Froze both Ingredients and Method columns in the tablet and desktop Recipe Reader so each pane scrolls independently side-by-side.',
      'Elevated Add All Ingredients into a bold primary action right above your recipe ingredients alongside Recipe List (N).',
      'Removed Sample Labels from Scan Paste Text and hid all Tour buttons everywhere except the top-right Profile menu.',
    ],
  },
  {
    version: '1.0.13',
    title: 'Smart Recipe Lists & Cleaner Mobile Layouts',
    changes: [
      'Routed recipe ingredient checks, adds, and removals strictly to your currently selected Personal or Family shopping list.',
      'Changed Listed to Added (tap to remove), added a Recipe source tag and filter in Shop, plus a Recipe List popup directly inside Recipes.',
      'Collapsed secondary filter, supermarket, and staple rows on mobile and flattened nested boxes across Scan, History, Shop, Recipes, Timers, and Profile.',
    ],
  },
  {
    version: '1.0.12',
    title: 'Android Filters, Shopping Rows & Recipe Units',
    changes: [
      'Restricted 16px anti-zoom input sizing to iOS so search bars and dropdown filters stay crisp on Android and desktop.',
      'Tightened Shopping List item rows for cleaner spacing and compact store availability details.',
      'Restored UK unit labels in Recipes and Profile settings, and suppressed false conversion notes on already-UK ingredients.',
    ],
  },
  {
    version: '1.0.11',
    title: 'Cross-Device Scaling & Natural Local Copy',
    changes: [
      'Fixed input focus auto-zoom, safe-area padding, and dynamic viewport scaling across iPhone, Android, tablets, and PC displays.',
      'Removed redundant "UK" wording across recipes, shopping, price watch, and nutrition guides.',
    ],
  },
  {
    version: '1.0.10',
    title: 'Safari & Amazon Silk Install Support',
    changes: [
      'Added browser detection and tailored install guides for iPhone, iPad, Mac Safari, and Amazon Silk on Fire tablets.',
      'Added embedded-frame notice and one-tap Copy App URL button inside the install dialog.',
    ],
  },
  {
    version: '1.0.9',
    title: 'Install Popup & Recipe Prep Fixes',
    changes: [
      'Portaled the Install CinnaNone dialog to the viewport root so it never clips above the header.',
      'Preserved cutting and prep instructions next to imported ingredients (such as thinly sliced or cut into cubes) plus page sub-headings and mixed fractions.',
    ],
  },
  {
    version: '1.0.8',
    title: 'Version Changelog',
    changes: [
      'Made the version row in the Profile menu subtly tappable to open release notes.',
      'Added full concise change history from v1.0.0 onward for quick device checks.',
    ],
  },
  {
    version: '1.0.7',
    title: 'Unified Automatic Cloud Sync',
    changes: [
      'Replaced multi-collection sync with a unified Google Cloud Sync store.',
      'Added newest-wins merging across devices with deletion tombstones.',
      'Added one-time automatic migration for older cloud scan records.',
    ],
  },
  {
    version: '1.0.6',
    title: 'Sync Validation & Mobile Sign-In',
    changes: [
      'Fixed nutrition rounding edge cases (-0) during cloud sync validation.',
      'Improved mobile Google sign-in feedback and error handling.',
    ],
  },
  {
    version: '1.0.5',
    title: 'Reliable Scan Queueing',
    changes: [
      'Serialized barcode cloud writes to prevent concurrent upload clashes.',
      'Retained unsynced scan queues safely across page reloads.',
    ],
  },
  {
    version: '1.0.4',
    title: 'Historical Timestamp Preservation',
    changes: [
      'Preserved original scan timestamps on initial cloud uploads.',
      'Added clearer diagnostic context when a cloud scan write fails.',
    ],
  },
  {
    version: '1.0.3',
    title: 'Pantry Sync & Version Tracking',
    changes: [
      'Fixed Pantry Mark and personal note cloud sync permissions.',
      'Added incremental version tracking inside the Profile menu.',
    ],
  },
  {
    version: '1.0.2',
    title: 'Shop Tab, Family Lists & Kitchen Tools',
    changes: [
      'Added unified Shop tab for Buy Again, Shopping List, and Price Watch.',
      'Added Family Shared Lists, Cooking Timers, and Recipe Book sync.',
    ],
  },
  {
    version: '1.0.1',
    title: 'Profile Menu & Cloud Foundations',
    changes: [
      'Added Google sign-in foundations for multi-device account sync.',
      'Added version display to the top-right Profile dropdown menu.',
    ],
  },
  {
    version: '1.0.0',
    title: 'Initial CinnaNone Release',
    changes: [
      'Barcode and ingredient scanner for cinnamon, allergens, and diets.',
      'Personal dietary profiles, Scan History, Pantry Marks, and supermarket prices.',
    ],
  },
];
