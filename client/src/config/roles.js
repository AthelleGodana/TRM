// Maps each role to the area of the app it lands in. Menus inside each
// area are driven by role + organisation feature flags (see navigation.js
// once added), never by organisation-profile checks.
export const ROLE_HOME = {
  SUPER_ADMIN: '/platform',
  ORG_ADMIN: '/admin',
  FLEET_MANAGER: '/admin',
  DRIVER: '/driver',
  STUDENT: '/student',
  PARENT: '/parent',
};

export function homeForRole(role) {
  return ROLE_HOME[role] || '/login';
}

// Where to go after signing in: the page asked for in `next`, but only
// inside the user's own area (never an outside address).
export function safeDestination(next, role) {
  const home = homeForRole(role);
  return next && next.startsWith(`${home}/`) && !next.startsWith('//') ? next : home;
}

// Redirect-mode sign-in leaves the app, so the page to return to is kept
// for the tab's lifetime and picked up by /auth/callback.
const NEXT_KEY = 'transtrack.next';
export const rememberNext = (next) => {
  try { if (next) sessionStorage.setItem(NEXT_KEY, next); else sessionStorage.removeItem(NEXT_KEY); } catch { /* storage blocked */ }
};
export const takeRememberedNext = () => {
  try { const v = sessionStorage.getItem(NEXT_KEY); sessionStorage.removeItem(NEXT_KEY); return v; } catch { return null; }
};
