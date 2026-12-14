/**
 * Canonical absolute base-URL resolver for links that leave the app —
 * signing invites, review-portal links, client-portal links, DSAR portal
 * links, reminder emails. These are embedded in emails, so they MUST be
 * absolute: a root-relative `/sign/<token>` renders in a mail client as the
 * broken `http:///sign/<token>` (no host).
 *
 * Resolution order (first non-empty wins):
 *   1. APP_BASE_URL                     — explicit operator override
 *   2. NEXT_PUBLIC_APP_URL              — explicit (public) override
 *   3. VERCEL_PROJECT_PRODUCTION_URL    — Vercel's stable production domain
 *                                         (the custom domain when one is set,
 *                                          else the <project>.vercel.app host)
 *   4. VERCEL_URL                       — the current deployment's host
 *   5. PRODUCTION_FALLBACK              — the known production host, so a
 *                                         zero-config deploy still emits a
 *                                         working link (never a host-less one)
 *
 * The Vercel-provided vars carry a bare host (no scheme); we prefix https://.
 */

const PRODUCTION_FALLBACK = "https://onelegal.si";

function withScheme(value: string): string {
  const v = value.trim();
  if (!v) return "";
  if (/^https?:\/\//i.test(v)) return v;
  return `https://${v}`;
}

/** Absolute base URL (no trailing slash). Always returns a host. */
export function resolveAppBaseUrl(): string {
  const candidate =
    process.env.APP_BASE_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL ||
    process.env.VERCEL_URL ||
    "";
  const base = withScheme(candidate) || PRODUCTION_FALLBACK;
  return base.replace(/\/+$/, "");
}

/** Absolute URL for an in-app path. `path` should start with `/`. */
export function buildAppUrl(path: string): string {
  const base = resolveAppBaseUrl();
  const suffix = path.startsWith("/") ? path : `/${path}`;
  return `${base}${suffix}`;
}
