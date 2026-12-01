function sleepWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Request aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Request aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isHtmlBody(text: string, contentType: string | null): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const trimmed = text.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html') || trimmed.startsWith('<head');
}

function isWarmupOrGatewayResponse(status: number, text: string): boolean {
  if (status === 502 || status === 503 || status === 504) return true;
  const lower = text.toLowerCase();
  return (
    lower.includes('waking up') ||
    lower.includes('warmup') ||
    lower.includes('starting up') ||
    lower.includes('bad gateway') ||
    lower.includes('gateway time-out') ||
    lower.includes('service unavailable')
  );
}

function formatNonJsonError(status: number, text: string, fallbackError: string): string {
  const lower = text.toLowerCase();
  if (isWarmupOrGatewayResponse(status, text)) {
    return 'The server was momentarily waking up. Please try again in a moment.';
  }
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('accounts.google.com') ||
    lower.includes('sign in') ||
    lower.includes('forbidden')
  ) {
    return 'Your preview session refreshed or expired. Please reload the page and try again.';
  }
  if (status === 413 || lower.includes('request entity too large')) {
    return 'The selected upload is too large. Please try smaller files or fewer pages at once.';
  }
  return `${fallbackError} (HTTP ${status || 'error'}).`;
}

export interface FetchApiJsonOptions extends RequestInit {
  retryOnWarmup?: boolean;
  fallbackError?: string;
}

export async function fetchApiJson<T>(
  url: string,
  options: FetchApiJsonOptions = {}
): Promise<{ res: Response; data: T }> {
  const {
    retryOnWarmup = true,
    fallbackError = 'The server returned an unexpected response. Please try again.',
    ...init
  } = options;

  const maxAttempts = retryOnWarmup ? 2 : 1;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const res = await fetch(url, init);
    const rawText = await res.text();
    const contentType = res.headers.get('content-type');
    const html = isHtmlBody(rawText, contentType);

    if (html || !rawText.trim()) {
      if (attempt + 1 < maxAttempts && !init.signal?.aborted) {
        await sleepWithSignal(1800, init.signal);
        continue;
      }
      throw new Error(formatNonJsonError(res.status, rawText, fallbackError));
    }

    try {
      const data = JSON.parse(rawText) as T;
      return { res, data };
    } catch {
      if (res.status === 502 || res.status === 503 || res.status === 504 || isWarmupOrGatewayResponse(res.status, rawText)) {
        if (attempt + 1 < maxAttempts && !init.signal?.aborted) {
          await sleepWithSignal(1800, init.signal);
          continue;
        }
        throw new Error(formatNonJsonError(res.status, rawText, fallbackError));
      }
      if (attempt + 1 < maxAttempts && !init.signal?.aborted && !res.ok) {
        await sleepWithSignal(1500, init.signal);
        continue;
      }
      throw new Error(
        res.ok
          ? fallbackError
          : `${fallbackError} (HTTP ${res.status}).`
      );
    }
  }

  throw new Error(fallbackError);
}
