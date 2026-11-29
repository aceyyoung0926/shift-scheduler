// Small UI bits shared by every page.

let userName = '';

/** Set once the viewer is known (after sign-in). */
export function setUserName(name: string): void {
  userName = name;
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** The signed-in person's name, shown at the right end of the green header. */
export function userBadge(): string {
  return userName ? `<span class="who">${esc(userName)}</span>` : '<span class="nav-space"></span>';
}

/**
 * Starts a new screen at the top. Call it after the new content is on the
 * page. iOS ignores a scroll request made while the page is still gliding
 * (momentum after a swipe) or before the new layout exists, so it is repeated
 * on the next frame.
 */
export function toTop(): void {
  const go = () => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  };
  go();
  requestAnimationFrame(go);
}
