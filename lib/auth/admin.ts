/**
 * SINGLE SOURCE OF TRUTH for "is this Supabase user an admin?".
 *
 * Why this exists: `NEXT_PUBLIC_ADMIN_EMAIL` is a build-time inlined value. Any
 * authorization decision based ONLY on it is frozen into the deployment that was
 * built at that moment — so adding/removing an admin forces a rebuild, and older
 * deployments keep rejecting the new admin ("Access denied: Not authorized for
 * admin portal.").
 *
 * The database is the real source of truth (see `public.is_admin()`):
 *   1. `auth.users.raw_app_meta_data->>'role' = 'admin'`  ← set by
 *      `scripts/create-admin.mjs` / `scripts/apply-security-lock.mjs`
 *   2. else the `public.admin_users` email allow-list (checked by RLS/RPCs)
 *
 * This module mirrors (1) for the edge/server guards and keeps the env list as a
 * backward-compatible fallback for stores that have not been migrated yet.
 *
 * Used by: `middleware.ts`, `lib/auth/requireAdmin.ts`, `app/api/admin/login/route.ts`.
 */

type AdminCandidate = {
  email?: string | null;
  app_metadata?: Record<string, unknown> | null;
} | null | undefined;

/** Comma-separated `NEXT_PUBLIC_ADMIN_EMAIL` allow-list, normalized. */
export function getAllowedAdminEmails(): string[] {
  return (process.env.NEXT_PUBLIC_ADMIN_EMAIL || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * Authorized admin = JWT `app_metadata.role === 'admin'` (DB truth), OR email in
 * the env allow-list. When neither source is configured, any authenticated
 * Supabase user is accepted (single-tenant fallback — matches legacy behaviour).
 */
export function isAdminUser(user: AdminCandidate): boolean {
  if (!user) return false;

  if (user.app_metadata?.role === 'admin') return true;

  const allowed = getAllowedAdminEmails();
  const email = (user.email || '').toLowerCase();

  if (allowed.length > 0) return allowed.includes(email);

  // No allow-list and no DB role → legacy single-tenant fallback.
  return true;
}
