// src/lib/pro-mode.ts
// Whether Castle Pro is really sold, or merely simulated for development.
//
//   NEXT_PUBLIC_PRO_MODE=live   Clerk decides. `has({ feature: "tutor" })` is the
//                               only answer, exactly as in production. The default.
//   NEXT_PUBLIC_PRO_MODE=test   The billing gate is BYPASSED: every signed-in member
//                               is treated as Pro and the tutor unlocks with no plan,
//                               no feature and no checkout.
//
// `NEXT_PUBLIC_` because both sides of the gate ask: the panel in the browser
// (components/tutor/access.tsx) and the route on the server (lib/tutor/guard.ts).
// One answer, so the UI can never offer what the route refuses, or vice versa.
//
// -------------------------------------------------------------------- the guard
// This is a paywall bypass, so it carries one refusal that is not configurable: it
// will not engage on a LIVE Clerk instance. `pk_live_` means real plans and real
// cards, where "test mode" has no meaning and switching it on — by a stray value in
// a deployment's environment, a copied .env, a promoted preview — would hand the paid
// feature to everyone. On a `pk_test_` instance nothing is really charged anyway, so
// the bypass costs nothing and saves a checkout on every fresh database.
//
// The signed-in check is NOT bypassed. `guardTutorRequest` still answers 401 to an
// anonymous caller in either mode; only step 2, the entitlement, is skipped.

export type ProMode = "live" | "test";

/** Used when NEXT_PUBLIC_PRO_MODE is unset or unrecognised. */
export const DEFAULT_PRO_MODE: ProMode = "live";

/**
 * The configured mode, before the live-instance guard is applied. Anything other
 * than an exact `test` is `live`: a paywall must fail closed, so a typo has to mean
 * "keep charging", never "give it away".
 */
export function proMode(): ProMode {
  // Referenced as a full literal: Next inlines NEXT_PUBLIC_* at build time, and a
  // computed key would be left as a runtime lookup that is empty in the browser.
  const raw = process.env.NEXT_PUBLIC_PRO_MODE?.trim().toLowerCase();
  return raw === "test" ? "test" : DEFAULT_PRO_MODE;
}

/** True when this checkout points at a production Clerk instance. */
export function onLiveClerkInstance(): boolean {
  const key = process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.trim();
  return key !== undefined && key.startsWith("pk_live_");
}

/**
 * Whether the entitlement check should be skipped. The single question both gates
 * ask — never read `proMode()` directly at a gate, or the live-instance refusal is
 * only as good as whoever remembered it.
 */
export function proBypassEnabled(): boolean {
  if (proMode() !== "test") return false;
  if (onLiveClerkInstance()) {
    warnOnce();
    return false;
  }
  return true;
}

let warned = false;
function warnOnce(): void {
  if (warned) return;
  warned = true;
  console.warn(
    "[pro] NEXT_PUBLIC_PRO_MODE=test was ignored: this is a live Clerk instance " +
      "(pk_live_), where the billing gate is never bypassed. Set it to `live`.",
  );
}
