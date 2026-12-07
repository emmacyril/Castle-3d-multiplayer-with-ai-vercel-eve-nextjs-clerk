// src/lib/ai/gemini.ts
// The one place that names a Gemini model and resolves a credential for it.
//
// ---------------------------------------------------------------- catalogue evidence
// Read live on 2026-09-11 from the public catalogue:
//   curl -s https://ai-gateway.vercel.sh/v1/models   →  200, 375 models.
// The Gemini *language* ids it listed (image/embedding/transcribe variants omitted):
//   gemini-2.5-flash, gemini-2.5-flash-lite, gemini-2.5-pro, gemini-3-flash,
//   gemini-3.1-flash-lite, gemini-3.1-pro-preview, gemini-3.5-flash,
//   gemini-3.5-flash-lite, gemini-3.6-flash, gemini-3.7-flash, gemini-3.8-flash,
//   gemini-omni-flash-preview
// Newest of them: `google/gemini-3.8-flash` ("Gemini 3.8 Flash", released
// 2026-09-01, 1 M context, 65 536 max output, tags include `tool-use` and
// `reasoning`). The Pro line is BEHIND it — `gemini-3.1-pro-preview` is from
// 2026-02 and is still a preview — so 3.8 Flash is both the newest Gemini and the
// newest *stable* one.
//
// One model serves both jobs here, which is a change from the Anthropic setup this
// replaced (Haiku for the opponent, Sonnet for the tutor):
//   * the opponent has a < 3 s budget (FR-38) and Flash is the fast line;
//   * the tutor needs tool-use and reasoning to read engine lines and draw on the
//     board, and 3.8 Flash carries both tags — Google describe it as "the primary
//     agentic workhorse ... delivers Pro-level agentic capabilities".
//
// ------------------------------------------------------------------- credentials
// This file only knows the DIRECT route: Google's own Generative Language endpoint,
// authenticated with GOOGLE_GENERATIVE_AI_API_KEY. It is used when AI_PROVIDER is
// `gemini` (see provider.ts). It never reaches for a gateway credential — choosing
// the provider is provider.ts's job, and falling back across providers is exactly
// what that module refuses to do.
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import type { LanguageModel } from "ai";

/** Native id, for the direct Google provider. */
export const GEMINI_MODEL_ID = "gemini-3.8-flash";

/** The same model routed through the AI Gateway. Note the `google/` prefix. */
export const GEMINI_GATEWAY_MODEL_ID = "google/gemini-3.8-flash";

/**
 * Previous generation, kept only so the next person can see what to drop to if
 * 3.8 Flash is ever withdrawn. Nothing reads this today.
 */
export const GEMINI_PREVIOUS_MODEL_ID = "google/gemini-3.7-flash";

const GOOGLE_KEY = "GOOGLE_GENERATIVE_AI_API_KEY";

function hasValue(value: string | undefined): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** The direct Google credential, if one is configured. */
export function googleApiKey(): string | undefined {
  const key = process.env[GOOGLE_KEY];
  return hasValue(key) ? key.trim() : undefined;
}

/** True when a direct Google key is present — says nothing about it being valid. */
export function googleCredentialPresent(): boolean {
  return googleApiKey() !== undefined;
}

/**
 * Gemini through the direct Google provider, or null when no key is configured.
 * The key is passed explicitly rather than left to the provider's own env lookup
 * so that the two credential routes are resolved in one readable place.
 */
export function geminiDirectModel(modelId: string = GEMINI_MODEL_ID): LanguageModel | null {
  const apiKey = googleApiKey();
  if (apiKey === undefined) return null;
  return createGoogleGenerativeAI({ apiKey }).languageModel(modelId);
}
