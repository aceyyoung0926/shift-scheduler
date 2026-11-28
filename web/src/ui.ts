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
