export interface ChangelogEntry {
  version: string;
  title: string;
  changes: string[];
}

export const APP_CHANGELOG: ChangelogEntry[] = [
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
      'Added Family Shared Lists, Cooking Timers, and UK Recipe Book sync.',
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
      'UK barcode and ingredient scanner for cinnamon, allergens, and diets.',
      'Personal dietary profiles, Scan History, Pantry Marks, and UK supermarket prices.',
    ],
  },
];
