// src/lib/ai/provider.ts
// Which provider this deployment talks to. One env var decides it:
//
//   AI_PROVIDER=gemini    → Google's Generative Language endpoint, direct.
//                           Credential: GOOGLE_GENERATIVE_AI_API_KEY.
//   AI_PROVIDER=gateway   → the Vercel AI Gateway.
//                           Credential: AI_GATEWAY_API_KEY, or VERCEL_OIDC_TOKEN.
//
// The choice is EXCLUSIVE on purpose. An earlier revision tried the direct key and
// quietly fell through to the gateway when it failed, which meant a deployment could
// be billed by a provider nobody selected, and a broken key looked like a working
// one. If the selected provider has no usable credential the caller is told so —
// the tutor answers 503, the opponent falls back to Stockfish — rather than being
// silently rerouted.
//
// Neither branch is dead code: `gateway` stays a first-class provider so the app can
// be pointed back at it by changing one env var, with no code change.

export type AiProvider = "gemini" | "gateway";

/** Used when AI_PROVIDER is unset. */
export const DEFAULT_AI_PROVIDER: AiProvider = "gemini";

const VALID: readonly AiProvider[] = ["gemini", "gateway"];

/**
 * Read at call time rather than at module load: route handlers are long-lived, and
 * the tests below set the variable per case.
 *
 * An unrecognised value is a configuration mistake, not a reason to guess — it is
 * logged once and treated as the default so a typo cannot silently move spend to a
 * provider the operator did not choose.
 */
export function aiProvider(): AiProvider {
  const raw = process.env.AI_PROVIDER?.trim().toLowerCase();
  if (raw === undefined || raw.length === 0) return DEFAULT_AI_PROVIDER;
  if ((VALID as readonly string[]).includes(raw)) return raw as AiProvider;
  warnOnce(raw);
  return DEFAULT_AI_PROVIDER;
}

/** True when the direct Google endpoint is the configured route. */
export function usingGemini(): boolean {
  return aiProvider() === "gemini";
}

const warned = new Set<string>();
function warnOnce(value: string): void {
  if (warned.has(value)) return;
  warned.add(value);
  console.warn(
    `[ai] AI_PROVIDER="${value}" is not one of ${VALID.join(" | ")}; using "${DEFAULT_AI_PROVIDER}".`,
  );
}
