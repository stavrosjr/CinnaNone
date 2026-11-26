const OFF_ACCOUNT_STORAGE_KEY = 'cinnanone_off_account_v1';
const OFF_AUTH_EVENT = 'cinnanone-off-auth-changed';

export interface OffCredentials {
  username: string;
  password: string;
  verifiedAt: string;
}

export function loadOffCredentials(): OffCredentials | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFF_ACCOUNT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OffCredentials>;
    if (
      typeof parsed.username === 'string' &&
      parsed.username.trim().length > 0 &&
      typeof parsed.password === 'string' &&
      parsed.password.length > 0
    ) {
      return {
        username: parsed.username.trim(),
        password: parsed.password,
        verifiedAt: typeof parsed.verifiedAt === 'string' ? parsed.verifiedAt : '',
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function saveOffCredentials(creds: OffCredentials): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      OFF_ACCOUNT_STORAGE_KEY,
      JSON.stringify({
        username: creds.username.trim(),
        password: creds.password,
        verifiedAt: creds.verifiedAt || new Date().toISOString(),
      })
    );
    window.dispatchEvent(new CustomEvent(OFF_AUTH_EVENT));
  } catch {
    // Ignore storage write failures
  }
}

export function clearOffCredentials(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(OFF_ACCOUNT_STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(OFF_AUTH_EVENT));
  } catch {
    // Ignore storage removal errors
  }
}

export function subscribeOffCredentials(callback: (creds: OffCredentials | null) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback(loadOffCredentials());
  const storageHandler = (e: StorageEvent) => {
    if (e.key === OFF_ACCOUNT_STORAGE_KEY) {
      callback(loadOffCredentials());
    }
  };
  window.addEventListener(OFF_AUTH_EVENT, handler);
  window.addEventListener('storage', storageHandler);
  return () => {
    window.removeEventListener(OFF_AUTH_EVENT, handler);
    window.removeEventListener('storage', storageHandler);
  };
}
