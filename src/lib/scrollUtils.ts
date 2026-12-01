function blurActiveScrollButton(): void {
  if (typeof document === 'undefined') return;
  const active = document.activeElement;
  if (
    active instanceof HTMLElement &&
    (active.tagName === 'BUTTON' || active.getAttribute('role') === 'tab')
  ) {
    active.blur();
  }
}

function getStickyHeaderBottom(): number {
  if (typeof document === 'undefined') return 0;
  const header = document.querySelector('header');
  if (!header) return 0;
  const rect = header.getBoundingClientRect();
  if (rect.top <= 4 && rect.bottom > 0 && rect.height < 140) {
    return rect.bottom;
  }
  return 0;
}

function setWindowScrollInstant(top: number): void {
  const target = Math.max(0, Math.round(top));
  try {
    window.scrollTo({ top: target, left: 0, behavior: 'instant' as ScrollBehavior });
  } catch {
    window.scrollTo(0, target);
  }
  if (target === 0) {
    if (document.documentElement) document.documentElement.scrollTop = 0;
    if (document.body) document.body.scrollTop = 0;
  } else {
    if (document.documentElement) document.documentElement.scrollTop = target;
  }
}

export function scrollPageToTop(): void {
  if (typeof window === 'undefined') return;
  blurActiveScrollButton();
  setWindowScrollInstant(0);
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      setWindowScrollInstant(0);
      window.requestAnimationFrame(() => {
        if (window.scrollY > 2) {
          setWindowScrollInstant(0);
        }
      });
    });
  }
  window.setTimeout(() => {
    if (window.scrollY > 2) {
      setWindowScrollInstant(0);
    }
  }, 60);
}

export function scrollToElementTop(
  element: HTMLElement | null | undefined,
  extraGapPx = 10
): void {
  if (typeof window === 'undefined') return;
  if (!element) {
    scrollPageToTop();
    return;
  }
  blurActiveScrollButton();

  const apply = () => {
    if (!element.isConnected) return;
    const headerBottom = getStickyHeaderBottom();
    const rect = element.getBoundingClientRect();
    const currentY =
      window.scrollY ||
      document.documentElement?.scrollTop ||
      document.body?.scrollTop ||
      0;
    const targetY = Math.max(0, currentY + rect.top - headerBottom - extraGapPx);
    setWindowScrollInstant(targetY);
  };

  apply();
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      apply();
      window.requestAnimationFrame(() => {
        apply();
      });
    });
  }
  window.setTimeout(apply, 60);
}
