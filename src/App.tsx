import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Bookmark,
  FileText,
  ScanBarcode,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { BarcodeScanner } from './components/BarcodeScanner';
import { IngredientTextChecker } from './components/IngredientTextChecker';
import { ProductSearch } from './components/ProductSearch';
import { ProfileManager } from './components/ProfileManager';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { SavedScansLibrary } from './components/SavedScansLibrary';
import { ScanHistory } from './components/ScanHistory';
import { VerdictPanel } from './components/VerdictPanel';
import { analyzeProduct } from './lib/allergenEngine';
import { auth, signInWithGoogle, signOutUser } from './lib/firebase';
import {
  deleteCustomTriggerFromCloud,
  deleteProfileFromCloud,
  deleteScanFromCloud,
  loadCloudProfiles,
  saveUserActiveProfileId,
  subscribeToCloudScans,
  upsertProfileToCloud,
  upsertScanToCloud,
  updateScanPantryMarkInCloud,
} from './lib/firestoreStore';
import {
  loadActiveProfileId,
  loadHistory,
  loadPantryMarks,
  loadProfiles,
  saveActiveProfileId,
  saveHistory,
  savePantryMarks,
  saveProfiles,
} from './lib/storage';
import type {
  DietaryPreference,
  PantryMark,
  ProductData,
  ScanHistoryItem,
  UserProfile,
} from './types/allergen';

type AppTab = 'scanner' | 'saved' | 'search' | 'text' | 'profile';

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('scanner');

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [profiles, setProfiles] = useState<UserProfile[]>(() => loadProfiles());
  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    loadActiveProfileId(loadProfiles())
  );
  const [history, setHistory] = useState<ScanHistoryItem[]>(() => loadHistory());
  const [pantryMarks, setPantryMarks] = useState<Record<string, PantryMark>>(() =>
    loadPantryMarks()
  );

  const [currentProduct, setCurrentProduct] = useState<ProductData | null>(null);
  const [isLoadingProduct, setIsLoadingProduct] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [notFoundBarcode, setNotFoundBarcode] = useState<string | null>(null);

  const localHistoryRef = useRef(history);
  localHistoryRef.current = history;

  const localProfilesRef = useRef(profiles);
  localProfilesRef.current = profiles;

  const activeProfile = useMemo(() => {
    return profiles.find((p) => p.id === activeProfileId) || profiles[0];
  }, [profiles, activeProfileId]);

  useEffect(() => {
    saveProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    saveActiveProfileId(activeProfile.id);
  }, [activeProfile.id]);

  useEffect(() => {
    saveHistory(history);
  }, [history]);

  useEffect(() => {
    savePantryMarks(pantryMarks);
  }, [pantryMarks]);

  // Firebase Auth & Real-Time Firestore Sync
  useEffect(() => {
    let unsubscribeScans: (() => void) | undefined;

    const unsubscribeAuth = onAuthStateChanged(auth, async (user) => {
      setAuthUser(user);
      if (unsubscribeScans) {
        unsubscribeScans();
        unsubscribeScans = undefined;
      }

      if (!user) {
        return;
      }

      try {
        const cloud = await loadCloudProfiles(user.uid);
        if (cloud.profiles.length > 0) {
          setProfiles(cloud.profiles);
          if (
            cloud.activeProfileId &&
            cloud.profiles.some((p) => p.id === cloud.activeProfileId)
          ) {
            setActiveProfileId(cloud.activeProfileId);
          } else {
            setActiveProfileId(cloud.profiles[0].id);
          }
        } else {
          // Seed cloud with current local profiles on first sign-in
          for (const prof of localProfilesRef.current) {
            await upsertProfileToCloud(user.uid, prof);
          }
          await saveUserActiveProfileId(
            user.uid,
            localProfilesRef.current[0]?.id || 'default-profile'
          );
        }

        // Push any locally scanned items to cloud so nothing is lost
        const localScans = localHistoryRef.current;
        if (localScans.length > 0) {
          for (const item of localScans) {
            await upsertScanToCloud(user.uid, item);
          }
        }

        unsubscribeScans = subscribeToCloudScans(user.uid, (cloudScans) => {
          setHistory(cloudScans);
          setPantryMarks((prev) => {
            const next = { ...prev };
            for (const scan of cloudScans) {
              if (scan.pantryMark === 'safe' || scan.pantryMark === 'avoid') {
                next[scan.barcode] = {
                  barcode: scan.barcode,
                  productName: scan.productName,
                  brand: scan.brand,
                  status: scan.pantryMark,
                  note: scan.note || '',
                  updatedAt: scan.scannedAt,
                };
              }
            }
            return next;
          });
        });
      } catch (err) {
        console.error('Cloud sync error:', err);
        setAuthNotice('Signed in, but could not sync cloud records right now.');
      }
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeScans) unsubscribeScans();
    };
  }, []);

  const handleSignIn = async () => {
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled';
      if (!msg.toLowerCase().includes('popup-closed')) {
        setAuthNotice('Could not complete Google sign-in. Please allow popups and try again.');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    setAuthBusy(true);
    setAuthNotice(null);
    try {
      await signOutUser();
    } finally {
      setAuthBusy(false);
    }
  };

  const currentAnalysis = useMemo(() => {
    if (!currentProduct) return null;
    return analyzeProduct(currentProduct, activeProfile);
  }, [currentProduct, activeProfile]);

  const recordScanToHistory = useCallback(
    (product: ProductData) => {
      const analysis = analyzeProduct(product, activeProfile);
      const matchedNames = Array.from(
        new Set(analysis.matches.map((m) => m.triggerName))
      );
      const existingMark = pantryMarks[product.barcode];

      const entry: ScanHistoryItem = {
        id: `${product.barcode}-${Date.now()}`,
        barcode: product.barcode,
        productName: product.name,
        brand: product.brand,
        thumbnailUrl: product.thumbnailUrl,
        productType: analysis.productType,
        verdict: analysis.verdict,
        veganStatus: analysis.dietarySuitability.veganStatus,
        vegetarianStatus: analysis.dietarySuitability.vegetarianStatus,
        matchedTriggerNames: matchedNames,
        pantryMark: existingMark?.status || 'none',
        note: existingMark?.note || '',
        scannedAt: new Date().toISOString(),
        product,
      };

      setHistory((prev) => {
        const deduped = prev.filter((item) => item.barcode !== product.barcode);
        return [entry, ...deduped];
      });

      if (authUser) {
        upsertScanToCloud(authUser.uid, entry).catch((err) =>
          console.error('Failed to save scan to cloud:', err)
        );
      }
    },
    [activeProfile, authUser, pantryMarks]
  );

  const handleBarcodeSubmit = useCallback(
    async (barcode: string) => {
      setActiveTab('scanner');
      setIsLoadingProduct(true);
      setLookupError(null);
      setNotFoundBarcode(null);

      try {
        const res = await fetch(`/api/product/${encodeURIComponent(barcode)}`);
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Could not look up this barcode.');
        }

        if (!data.found || !data.product) {
          setCurrentProduct(null);
          setNotFoundBarcode(barcode);
          return;
        }

        const product: ProductData = data.product;
        setCurrentProduct(product);
        recordScanToHistory(product);
      } catch (err) {
        setCurrentProduct(null);
        setLookupError(
          err instanceof Error
            ? err.message
            : 'Network error while reaching Open Food Facts UK.'
        );
      } finally {
        setIsLoadingProduct(false);
      }
    },
    [recordScanToHistory]
  );

  const handleSelectProductFromSearch = (product: ProductData) => {
    if (product.barcode && product.barcode.length >= 7) {
      handleBarcodeSubmit(product.barcode);
      return;
    }
    setLookupError(null);
    setNotFoundBarcode(null);
    setCurrentProduct(product);
    recordScanToHistory(product);
    setActiveTab('scanner');
  };

  const handleSelectHistoryItem = (item: ScanHistoryItem) => {
    setLookupError(null);
    setNotFoundBarcode(null);
    setCurrentProduct(item.product);
    setActiveTab('scanner');
  };

  const handleDeleteScan = (barcode: string) => {
    setHistory((prev) => prev.filter((item) => item.barcode !== barcode));
    if (authUser) {
      deleteScanFromCloud(authUser.uid, barcode).catch((err) =>
        console.error('Failed to delete cloud scan:', err)
      );
    }
  };

  const handleSelectProfile = (id: string) => {
    setActiveProfileId(id);
    if (authUser) {
      saveUserActiveProfileId(authUser.uid, id).catch((err) =>
        console.error('Failed to save active profile ID:', err)
      );
    }
  };

  const handleUpdateProfile = (updated: UserProfile) => {
    const previous = profiles.find((p) => p.id === updated.id);
    setProfiles((prev) =>
      prev.map((p) => (p.id === updated.id ? updated : p))
    );

    if (authUser) {
      // Delete any removed custom triggers from cloud
      if (previous) {
        const updatedCustomIds = new Set(
          updated.triggers.filter((t) => t.isCustom).map((t) => t.id)
        );
        for (const oldCustom of previous.triggers.filter((t) => t.isCustom)) {
          if (!updatedCustomIds.has(oldCustom.id)) {
            deleteCustomTriggerFromCloud(authUser.uid, oldCustom.id).catch((err) =>
              console.error('Failed to delete custom trigger:', err)
            );
          }
        }
      }
      upsertProfileToCloud(authUser.uid, updated).catch((err) =>
        console.error('Failed to sync profile:', err)
      );
    }
  };

  const handleChangeDietaryPreference = (pref: DietaryPreference) => {
    handleUpdateProfile({
      ...activeProfile,
      dietaryPreference: pref,
    });
  };

  const handleCreateProfile = (newProfile: UserProfile) => {
    setProfiles((prev) => [...prev, newProfile]);
    setActiveProfileId(newProfile.id);
    if (authUser) {
      upsertProfileToCloud(authUser.uid, newProfile)
        .then(() => saveUserActiveProfileId(authUser.uid, newProfile.id))
        .catch((err) => console.error('Failed to create cloud profile:', err));
    }
  };

  const handleDeleteProfile = (profileId: string) => {
    setProfiles((prev) => {
      if (prev.length <= 1) return prev;
      const remaining = prev.filter((p) => p.id !== profileId);
      if (activeProfileId === profileId && remaining[0]) {
        setActiveProfileId(remaining[0].id);
        if (authUser) {
          saveUserActiveProfileId(authUser.uid, remaining[0].id).catch(() => {});
        }
      }
      return remaining;
    });
    if (authUser) {
      deleteProfileFromCloud(authUser.uid, profileId).catch((err) =>
        console.error('Failed to delete cloud profile:', err)
      );
    }
  };

  const handleSavePantryMark = (
    product: ProductData,
    status: 'safe' | 'avoid',
    note: string
  ) => {
    const cleanNote = note.trim();
    setPantryMarks((prev) => ({
      ...prev,
      [product.barcode]: {
        barcode: product.barcode,
        productName: product.name,
        brand: product.brand,
        status,
        note: cleanNote,
        updatedAt: new Date().toISOString(),
      },
    }));

    setHistory((prev) =>
      prev.map((item) =>
        item.barcode === product.barcode
          ? { ...item, pantryMark: status, note: cleanNote }
          : item
      )
    );

    if (authUser) {
      const existingHistoryItem = history.find((h) => h.barcode === product.barcode);
      updateScanPantryMarkInCloud(
        authUser.uid,
        product.barcode,
        status,
        cleanNote,
        existingHistoryItem
      ).catch((err) => console.error('Failed to update pantry mark in cloud:', err));
    }
  };

  const handleRemovePantryMark = (barcode: string) => {
    setPantryMarks((prev) => {
      const next = { ...prev };
      delete next[barcode];
      return next;
    });

    setHistory((prev) =>
      prev.map((item) =>
        item.barcode === barcode ? { ...item, pantryMark: 'none' } : item
      )
    );

    if (authUser) {
      updateScanPantryMarkInCloud(authUser.uid, barcode, 'none', '').catch((err) =>
        console.error('Failed to clear pantry mark in cloud:', err)
      );
    }
  };

  const activeTriggers = activeProfile.triggers.filter((t) => t.enabled);

  return (
    <div className="min-h-screen flex flex-col bg-[#F7FAF7] text-[#191C1A]">
      {/* Material Design 3 Top App Bar (3-zone contract) */}
      <header className="sticky top-0 z-30 bg-[#EFF4F0]/95 backdrop-blur-md border-b border-[#DDE4DE]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-[52px] md:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Mark & Wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('scanner')}
            className="inline-flex items-center gap-2.5 text-xl font-bold tracking-tight whitespace-nowrap shrink-0 font-display text-left"
          >
            <img
              src="/logo-mark.png"
              alt=""
              width={34}
              height={34}
              className="w-8 h-8 md:w-9 md:h-9 object-contain shrink-0"
            />
            <span>
              <span className="text-[#C26520]">Cinna</span>
              <span className="text-[#2B2B2B]">None</span>
            </span>
          </button>

          {/* Zone 2: 5 concise single-line nav links (Desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 text-sm font-medium"
          >
            {(
              [
                { id: 'scanner', label: 'Scanner' },
                { id: 'saved', label: `Saved Scans (${history.length})` },
                { id: 'search', label: 'UK Search' },
                { id: 'text', label: 'Text Check' },
                { id: 'profile', label: 'My Profile' },
              ] as const
            ).map((navItem) => {
              const isActive = activeTab === navItem.id;
              return (
                <button
                  key={navItem.id}
                  type="button"
                  onClick={() => setActiveTab(navItem.id)}
                  className={`py-2 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-[#0D6E52] text-[#002116]'
                      : 'border-transparent text-[#404943] hover:text-[#191C1A]'
                  }`}
                >
                  {navItem.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action (Google Cloud Save / Sign Out) */}
          <div className="flex items-center shrink-0">
            {authUser ? (
              <button
                type="button"
                onClick={handleSignOut}
                disabled={authBusy}
                className="min-h-[40px] md:min-h-[42px] px-4 py-2 rounded-full bg-[#D3E8DD] text-[#0E2018] text-xs sm:text-sm font-medium hover:brightness-95 transition-all whitespace-nowrap shrink-0"
              >
                {authBusy ? 'Signing out...' : 'Synced · Sign Out'}
              </button>
            ) : (
              <button
                type="button"
                onClick={handleSignIn}
                disabled={authBusy}
                className="min-h-[40px] md:min-h-[42px] px-4 py-2 rounded-full bg-[#0D6E52] text-white text-xs sm:text-sm font-medium hover:brightness-110 transition-all whitespace-nowrap shrink-0"
              >
                {authBusy ? 'Connecting...' : 'Sign In to Save'}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 pt-5 pb-24 md:pb-12 space-y-5">
        {authNotice && (
          <div
            role="status"
            className="rounded-2xl bg-[#FFDF9E] px-4 py-3 text-xs text-[#3B2800] flex items-center justify-between gap-3"
          >
            <span>{authNotice}</span>
            <button
              type="button"
              onClick={() => setAuthNotice(null)}
              className="underline font-medium shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Hero Intro & Active Profile Context Strip */}
        <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 pb-4 border-b border-[#DDE4DE]">
          <div className="max-w-2xl">
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#191C1A] text-balance">
              UK Food Barcode Allergen &amp; Cinnamon Scanner
            </h1>
            <p className="text-sm text-[#404943] mt-1.5 leading-relaxed">
              Scan UK supermarket barcodes for cinnamon, custom allergens, and Vegetarian/Vegan suitability—and save every item by product type.
            </p>
          </div>

          <div className="bg-white border border-[#DDE4DE] rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-4 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-[#404943]">
                <span>Active profile:</span>
                {profiles.length > 1 ? (
                  <select
                    aria-label="Switch active dietary profile"
                    value={activeProfile.id}
                    onChange={(e) => handleSelectProfile(e.target.value)}
                    className="font-semibold text-[#191C1A] bg-transparent focus:outline-none underline cursor-pointer"
                  >
                    {profiles.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="font-semibold text-[#191C1A]">
                    {activeProfile.name}
                  </span>
                )}
                {activeProfile.dietaryPreference !== 'none' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#0D6E52] capitalize">
                      {activeProfile.dietaryPreference}
                    </span>
                  </>
                )}
              </div>
              <p className="text-xs text-[#404943] mt-0.5 max-w-md truncate">
                {activeTriggers.length > 0
                  ? `Flagging: ${activeTriggers.map((t) => t.name).join(' · ')}`
                  : 'No triggers active — add triggers in My Profile'}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={() => setActiveTab('profile')}
                className="min-h-[40px] px-3.5 py-1.5 rounded-full bg-[#EFF4F0] hover:bg-[#D3E8DD] text-xs font-medium text-[#191C1A] whitespace-nowrap shrink-0 transition-colors"
              >
                Edit Profile
              </button>
            </div>
          </div>
        </section>

        {/* Active View */}
        {activeTab === 'scanner' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            <div className="lg:col-span-5 space-y-6">
              <BarcodeScanner
                onBarcodeSubmit={handleBarcodeSubmit}
                isLoading={isLoadingProduct}
                lastScannedBarcode={currentProduct?.barcode}
                dietaryPreference={activeProfile.dietaryPreference}
                onChangeDietaryPreference={handleChangeDietaryPreference}
              />
            </div>

            <div className="lg:col-span-7 space-y-6">
              <VerdictPanel
                product={currentProduct}
                analysis={currentAnalysis}
                showDietarySuitability={activeProfile.dietaryPreference !== 'none'}
                isLoading={isLoadingProduct}
                error={lookupError}
                notFoundBarcode={notFoundBarcode}
                pantryMark={
                  currentProduct ? pantryMarks[currentProduct.barcode] : undefined
                }
                onSavePantryMark={handleSavePantryMark}
                onRemovePantryMark={handleRemovePantryMark}
                onOpenProfile={() => setActiveTab('profile')}
                onOpenTextChecker={() => setActiveTab('text')}
              />

              <ScanHistory
                history={history}
                profile={activeProfile}
                onSelectHistoryItem={handleSelectHistoryItem}
                onViewAllSaved={() => setActiveTab('saved')}
              />
            </div>
          </div>
        )}

        {activeTab === 'saved' && (
          <SavedScansLibrary
            history={history}
            profile={activeProfile}
            pantryMarks={pantryMarks}
            isSignedIn={Boolean(authUser)}
            userEmail={authUser?.email}
            onSignIn={handleSignIn}
            onSelectScan={handleSelectHistoryItem}
            onDeleteScan={handleDeleteScan}
            onGoToScanner={() => setActiveTab('scanner')}
          />
        )}

        {activeTab === 'search' && (
          <ProductSearch
            profile={activeProfile}
            onSelectProduct={handleSelectProductFromSearch}
          />
        )}

        {activeTab === 'text' && (
          <IngredientTextChecker
            profile={activeProfile}
            onOpenProfile={() => setActiveTab('profile')}
          />
        )}

        {activeTab === 'profile' && (
          <ProfileManager
            profiles={profiles}
            activeProfile={activeProfile}
            pantryMarks={pantryMarks}
            onSelectProfile={handleSelectProfile}
            onUpdateProfile={handleUpdateProfile}
            onCreateProfile={handleCreateProfile}
            onDeleteProfile={handleDeleteProfile}
            onRemovePantryMark={handleRemovePantryMark}
            onSelectBarcode={handleBarcodeSubmit}
          />
        )}
      </main>

      {/* Desktop Footer */}
      <footer className="hidden md:block border-t border-[#DDE4DE] bg-[#EFF4F0]">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-[#404943]">
          <span>
            CinnaNone · Product data powered by Open Food Facts UK
          </span>
          <span>
            Informational aid only — always inspect physical UK food packaging before consumption.
          </span>
        </div>
      </footer>

      {/* M3 Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#EFF4F0]/95 backdrop-blur-md border-t border-[#DDE4DE] pb-safe"
      >
        <div className="grid grid-cols-5 items-center h-16">
          {(
            [
              { id: 'scanner', label: 'Scan', Icon: ScanBarcode },
              { id: 'saved', label: 'Saved', Icon: Bookmark },
              { id: 'search', label: 'Search', Icon: Search },
              { id: 'text', label: 'Text', Icon: FileText },
              { id: 'profile', label: 'Profile', Icon: SlidersHorizontal },
            ] as const
          ).map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className="min-h-[44px] h-full flex flex-col items-center justify-center transition-colors"
              >
                <span
                  className={`w-12 h-7 rounded-full flex items-center justify-center transition-colors ${
                    isActive
                      ? 'bg-[#BCEFD8] text-[#002116]'
                      : 'text-[#404943]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </span>
                <span
                  className={`text-[11px] font-medium tracking-tight mt-0.5 whitespace-nowrap ${
                    isActive ? 'text-[#002116] font-semibold' : 'text-[#404943]'
                  }`}
                >
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
      <OfflineIndicator />
    </div>
  );
}
