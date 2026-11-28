// Pull-to-refresh for the home-screen app, which has no browser reload button.
// Plain touch events, so the same code runs on iOS and Android phones and
// tablets, installed or in the browser (where it replaces the native pull).
// Pulling down from the very top shows a hint; past the threshold, releasing
// calls `onRefresh` (the current page reloads its own data).

const THRESHOLD = 70;
const MAX_PULL = 110;

export function installPullToRefresh(onRefresh: () => Promise<unknown>): void {
  const hint = document.createElement('div');
  hint.className = 'ptr';
  document.body.prepend(hint);

  let startY: number | null = null;
  let startX = 0;
  let pull = 0;
  let busy = false;

  const show = (distance: number, text: string) => {
    hint.textContent = text;
    hint.style.transform = `translateY(${Math.min(distance, MAX_PULL) - 48}px)`;
    hint.style.opacity = String(Math.min(1, distance / THRESHOLD));
  };
  const hide = () => {
    hint.style.transform = 'translateY(-48px)';
    hint.style.opacity = '0';
  };
  hide();

  window.addEventListener(
    'touchstart',
    (e) => {
      startY = !busy && window.scrollY <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
      startX = e.touches[0]?.clientX ?? 0;
      pull = 0;
    },
    { passive: true },
  );

  window.addEventListener(
    'touchmove',
    (e) => {
      if (startY === null) return;
      const dx = Math.abs(e.touches[0].clientX - startX);
      const dy = e.touches[0].clientY - startY;
      if (dx < 10 && Math.abs(dy) < 10) return; // too small to tell the direction yet
      // Mostly sideways (week swipe, scrolling the 6-week grid): not a pull.
      if (dx > Math.abs(dy)) {
        startY = null;
        pull = 0;
        hide();
        return;
      }
      pull = dy * 0.6;
      if (pull <= 0 || window.scrollY > 0) {
        hide();
        return;
      }
      show(pull, pull >= THRESHOLD ? '放開以更新' : '↓ 下拉更新');
    },
    { passive: true },
  );

  window.addEventListener('touchend', async () => {
    if (startY === null) return;
    startY = null;
    if (pull < THRESHOLD) return hide();
    busy = true;
    show(THRESHOLD, '更新中…');
    try {
      await onRefresh();
    } finally {
      busy = false;
      hide();
    }
  });
}
