// The link in a 協調 mail (src/app/coordinationMail.ts): <Pages URL>?co=<request id>.
//
// The id is taken off the address at once (Google's redirect URI and a later reload must see the plain Pages URL)
// and kept in this tab's sessionStorage, which survives the trip to the Google sign-in. It is forgotten only when
// 休假登記 has really been shown, so an expired sign-in on the way does not lose it.

const LINK_KEY = 'coordinationLink';

/** The request id in an address' query, and the query without it. */
export function splitCoLink(search: string): { id: string; rest: string } {
  const params = new URLSearchParams(search);
  const id = params.get('co') ?? '';
  params.delete('co');
  const rest = params.toString();
  return { id, rest: rest ? `?${rest}` : '' };
}

export function keepCoLink(): void {
  const { id, rest } = splitCoLink(location.search);
  if (!id) return;
  history.replaceState(null, '', location.pathname + rest + location.hash);
  try {
    sessionStorage.setItem(LINK_KEY, id);
  } catch {
    // storage blocked: the app opens at home, where the 協調 banner is
  }
}

export function pendingCoLink(): string {
  try {
    return sessionStorage.getItem(LINK_KEY) ?? '';
  } catch {
    return '';
  }
}

export function dropCoLink(): void {
  try {
    sessionStorage.removeItem(LINK_KEY);
  } catch {
    // storage blocked
  }
}
