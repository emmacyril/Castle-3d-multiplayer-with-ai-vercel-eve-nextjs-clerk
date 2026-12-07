// agent/agent.ts — §F.2
//
// Mounted at /eve/v1/* by `withEve(nextConfig)` in next.config.ts; there is no route
// handler for eve's own routes and no second dev process.
import { defineAgent } from "eve";
import { createGoogleGenerativeAI } from "@ai-sdk/google";

// Gemini 3.8 Flash, the newest model in the catalogue (evidence and id in
// src/lib/ai/gemini.ts — not imported here: eve compiles `agent/` as its own entry,
// and a provider package import is the documented way to configure a direct model).
//
// AI_PROVIDER picks the route, exactly as src/lib/ai/provider.ts does for the rest
// of the app; the two are kept in step by hand because of that compile boundary.
const MODEL_ID = "gemini-3.8-flash";
const USING_GEMINI = (process.env.AI_PROVIDER?.trim().toLowerCase() || "gemini") === "gemini";

export default defineAgent({
  // gemini  → Google's endpoint direct, keyed by GOOGLE_GENERATIVE_AI_API_KEY.
  // gateway → the Vercel AI Gateway (AI_GATEWAY_API_KEY / VERCEL_OIDC_TOKEN).
  // Flash for latency: FR-38 targets < 3 s end to end, and this is a single-step
  // structured turn.
  //
  // Note: a direct-provider LanguageModel makes this config a RUNTIME entry rather
  // than compile-only (eve docs, agent-config.md) — expected, not a misconfiguration.
  model: USING_GEMINI
    ? createGoogleGenerativeAI({
        apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim(),
      }).languageModel(MODEL_ID)
    : `google/${MODEL_ID}`,
  // A chess move from a ranked candidate list needs no chain of thought, and any
  // reasoning tokens land squarely inside the latency budget.
  reasoning: "none",
  // Do not advertise bash / read_file / write_file / web_fetch / web_search /
  // load_skill: ~2.5 k input tokens per step for tools this agent must never call.
  // `agent/tools/*` stays available (eve-agent.md §5, verified field
  // `defaultTools?: boolean` in shared/agent-definition.d.ts).
  defaultTools: false,
  limits: {
    maxOutputTokensPerSession: 40_000,
    maxTokenCostUsdPerSession: 0.5,
    sessionTimeoutMs: 7 * 24 * 60 * 60 * 1000,
  },
  compaction: { thresholdPercent: 0.75 },
});
