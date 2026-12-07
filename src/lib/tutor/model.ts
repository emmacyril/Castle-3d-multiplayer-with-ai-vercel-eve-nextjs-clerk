// src/lib/tutor/model.ts
// The tutor's model id and the gateway credential check (docs/PRO_TUTOR.md §5.6).
//
// Which provider answers is decided by AI_PROVIDER (src/lib/ai/provider.ts), and the
// two branches never fall through to one another:
//
//   gemini   → Google's endpoint direct, via src/lib/ai/gemini.ts.
//              Credential: GOOGLE_GENERATIVE_AI_API_KEY.
//   gateway  → the Vercel AI Gateway. Credential: AI_GATEWAY_API_KEY, or the
//              VERCEL_OIDC_TOKEN whose awkward resolution is most of this file.
//
// Whichever is selected, a missing credential is reported BEFORE the quota is
// charged, so the route answers 503 instead of spending one of the game's 40 turns
// on a request that could never reach a model.
import { createGateway, type LanguageModel } from "ai";
import { getContext } from "@vercel/oidc";
import {
  GEMINI_GATEWAY_MODEL_ID,
  GEMINI_MODEL_ID,
  GEMINI_PREVIOUS_MODEL_ID,
  geminiDirectModel,
  googleCredentialPresent,
} from "@/lib/ai/gemini";
import { aiProvider, usingGemini } from "@/lib/ai/provider";

/** The id sent to the configured provider — native for Google, prefixed for the gateway. */
export const TUTOR_MODEL_ID = GEMINI_GATEWAY_MODEL_ID;

/** The same model as the direct Google endpoint names it. */
export const TUTOR_DIRECT_MODEL_ID = GEMINI_MODEL_ID;

/**
 * Fallback if the catalogue is ever unreadable: the Gemini generation before this
 * one. Nothing reads this today — it is here so the next person can see what the
 * fallback was meant to be without re-reading the brief.
 */
export const TUTOR_FALLBACK_MODEL_ID = GEMINI_PREVIOUS_MODEL_ID;

/**
 * Whether the CONFIGURED provider has a usable credential. Only that provider is
 * consulted: with AI_PROVIDER=gemini a gateway token sitting in the environment is
 * irrelevant and must not make this return true.
 *
 * An OIDC token that has EXPIRED counts as no credential on the gateway branch. It
 * is worth the few lines: `vercel env pull` writes a token that lasts hours, so a
 * `.env.local` left over from yesterday is the ordinary case, and the gateway's
 * answer to it ("authentication failed") would otherwise arrive halfway through a
 * stream — the member would see "the tutor did not answer" and retry forever,
 * having been charged each time.
 */
export function tutorCredentialPresent(requestHeaders?: Headers): boolean {
  if (usingGemini()) return googleCredentialPresent();
  if (hasValue(process.env.AI_GATEWAY_API_KEY)) return true;
  const oidc = resolveOidcToken(requestHeaders);
  return hasValue(oidc) && !isExpiredJwt(oidc);
}

/**
 * Where the credential was (not) found; safe to log. `provider` is first because it
 * is the field that explains the rest: with `gemini` selected, every gateway flag
 * below is noise.
 */
export function describeTutorCredential(
  requestHeaders?: Headers,
): Record<string, boolean | string> {
  const ctx = getContext();
  return {
    provider: aiProvider(),
    googleApiKey: googleCredentialPresent(),
    apiKey: hasValue(process.env.AI_GATEWAY_API_KEY),
    requestHeader: hasValue(requestHeaders?.get(OIDC_HEADER) ?? undefined),
    contextHeaders: ctx.headers !== undefined,
    contextHeader: hasValue(ctx.headers?.[OIDC_HEADER]),
    env: hasValue(process.env.VERCEL_OIDC_TOKEN),
  };
}

const OIDC_HEADER = "x-vercel-oidc-token";

/**
 * The token as `@vercel/oidc` (and therefore the AI SDK's gateway provider) resolves
 * it — the per-request `x-vercel-oidc-token` header on Vercel, else the local
 * `VERCEL_OIDC_TOKEN` that `vercel env pull` wrote — plus the incoming request's own
 * header, which is where Vercel puts the token before any runtime context exists.
 * Reading only the environment variable answered 503 in production while the
 * opponent's agent, on the same credential, was answering fine.
 */
export function resolveOidcToken(requestHeaders?: Headers): string | undefined {
  // Trusted sources first: the runtime context and the environment cannot be set by
  // a caller. The inbound header is the last resort, and only when it is shaped like
  // a token Vercel minted. A caller who forges one changes nothing for anyone else —
  // the route has already required Clerk auth and the Pro feature, the token is only
  // ever presented to the AI Gateway as a bearer, and a bad one fails there for that
  // caller's own request — but it should never outrank the platform's own copy.
  const fromContext = getContext().headers?.[OIDC_HEADER];
  if (hasValue(fromContext)) return fromContext;
  if (hasValue(process.env.VERCEL_OIDC_TOKEN)) return process.env.VERCEL_OIDC_TOKEN;
  const fromRequest = requestHeaders?.get(OIDC_HEADER) ?? undefined;
  return hasValue(fromRequest) && isVercelOidcIssued(fromRequest) ? fromRequest : undefined;
}

/** Vercel's OIDC issuer for every team is `https://oidc.vercel.com/<team-slug>`. */
export function isVercelOidcIssued(token: string): boolean {
  const payload = token.split(".")[1];
  if (payload === undefined) return false;
  try {
    const claims: unknown = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof claims !== "object" || claims === null) return false;
    const iss = (claims as { iss?: unknown }).iss;
    return typeof iss === "string" && iss.startsWith("https://oidc.vercel.com/");
  } catch {
    return false;
  }
}

function hasValue(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * True only when the token is a readable JWT whose `exp` has passed. An opaque or
 * unparseable credential is given the benefit of the doubt — refusing to call the
 * gateway because we could not read a token we do not own would be worse than
 * letting the gateway answer for itself.
 */
export function isExpiredJwt(token: string, now: number = Date.now()): boolean {
  const payload = token.split(".")[1];
  if (payload === undefined) return false;
  try {
    const json = Buffer.from(payload, "base64url").toString("utf8");
    const claims: unknown = JSON.parse(json);
    if (typeof claims !== "object" || claims === null) return false;
    const exp = (claims as { exp?: unknown }).exp;
    return typeof exp === "number" && exp * 1000 <= now;
  } catch {
    return false;
  }
}

/**
 * The model the route streams from, or null when the configured provider has no
 * usable credential.
 *
 * On the gemini branch the AI SDK talks to Google directly; no gateway is involved.
 *
 * On the gateway branch the credential is resolved HERE rather than left to the
 * provider. With `AI_GATEWAY_API_KEY` the plain id string is enough (the SDK reads
 * the key). On the OIDC path the provider would call `getVercelOidcToken()`, which
 * reads the runtime request context — empty in this deployment's route handlers even
 * though the token rides in on the request itself — so the token found by
 * `resolveOidcToken` is handed to `createGateway({ apiKey })` explicitly. The gateway
 * accepts an OIDC token there (verified 2026-09-11: a local token as `apiKey`
 * answered "ok").
 */
export function resolveTutorModel(requestHeaders?: Headers): LanguageModel | null {
  // Selected provider only — never a cross-provider fallback.
  if (usingGemini()) return geminiDirectModel();
  if (hasValue(process.env.AI_GATEWAY_API_KEY)) return TUTOR_MODEL_ID;
  const oidc = resolveOidcToken(requestHeaders);
  if (!hasValue(oidc) || isExpiredJwt(oidc)) return null;
  return createGateway({ apiKey: oidc }).languageModel(TUTOR_MODEL_ID);
}
