// scripts/check-gemini.mjs
// Answers one question: can this checkout actually reach the Gemini model it names?
//
//   node --env-file=.env.local scripts/check-gemini.mjs     (or: pnpm check:gemini)
//
// AI_PROVIDER decides which provider the app actually uses, and the two never fall
// back to one another — so only the SELECTED one determines the exit code. The other
// is still probed and reported, because "the provider you are not using works" is
// exactly the fact you want when deciding whether to switch.
const MODEL = "gemini-3.8-flash";
const GATEWAY_MODEL = `google/${MODEL}`;

const green = (s) => `\x1b[32m${s}\x1b[0m`;
const red = (s) => `\x1b[31m${s}\x1b[0m`;
const dim = (s) => `\x1b[2m${s}\x1b[0m`;

async function checkDirect() {
  const key = process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim();
  if (!key) return { ok: false, skipped: true, detail: "GOOGLE_GENERATIVE_AI_API_KEY is not set" };

  const list = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", {
    headers: { "x-goog-api-key": key },
  });
  if (!list.ok) {
    const body = await list.text();
    const message = JSON.parse(body)?.error?.message ?? body.slice(0, 200);
    return { ok: false, detail: `HTTP ${list.status} — ${message}` };
  }

  const models = (await list.json()).models ?? [];
  const ids = models
    .map((m) => String(m.name).replace(/^models\//, ""))
    .filter((id) => id.startsWith("gemini") && !/embedding|image|tts|transcribe/.test(id));
  const present = ids.includes(MODEL);
  console.log(dim(`  ${ids.length} gemini text models visible to this key`));
  console.log(dim(`  newest few: ${ids.slice(-6).join(", ")}`));
  if (!present) {
    return { ok: false, detail: `this key cannot see "${MODEL}" — pick one of the ids above` };
  }
  return { ok: true, detail: `"${MODEL}" is available` };
}

async function checkGateway() {
  const key = process.env.AI_GATEWAY_API_KEY?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim();
  if (!key) {
    return { ok: false, skipped: true, detail: "no AI_GATEWAY_API_KEY and no VERCEL_OIDC_TOKEN" };
  }
  // An OIDC token is a JWT and expires; say so plainly rather than reporting a 401.
  const payload = key.split(".")[1];
  if (payload) {
    try {
      const exp = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).exp;
      if (typeof exp === "number" && exp * 1000 <= Date.now()) {
        return { ok: false, detail: "the OIDC token has expired — run `vercel env pull`" };
      }
    } catch {
      /* opaque token: let the gateway answer for itself */
    }
  }

  const res = await fetch("https://ai-gateway.vercel.sh/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: GATEWAY_MODEL, max_tokens: 4, messages: [{ role: "user", content: "ping" }] }),
  });
  if (!res.ok) {
    const body = await res.text();
    return { ok: false, detail: `HTTP ${res.status} — ${body.slice(0, 200)}` };
  }
  return { ok: true, detail: `"${GATEWAY_MODEL}" answered` };
}

const raw = process.env.AI_PROVIDER?.trim().toLowerCase();
const selected = raw === "gateway" ? "gateway" : "gemini";
if (raw && raw !== selected) {
  console.log(dim(`AI_PROVIDER="${raw}" is not gemini|gateway — falling back to "${selected}".`));
}
console.log(`AI_PROVIDER=${selected}${raw ? "" : dim("  (unset — using the default)")}`);

const routes = [
  { id: "gemini", label: "gemini   — Google endpoint, direct", check: checkDirect },
  { id: "gateway", label: "gateway  — Vercel AI Gateway", check: checkGateway },
];

let selectedOk = false;
for (const { id, label, check } of routes) {
  const active = id === selected;
  console.log(`\n${active ? label : dim(label)}${active ? green("   ← selected") : ""}`);
  let result;
  try {
    result = await check();
  } catch (error) {
    result = { ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
  if (active) selectedOk = result.ok === true;
  const mark = result.ok ? green("ok") : result.skipped ? dim("skipped") : active ? red("FAILED") : dim("failed");
  console.log(`  ${mark}  ${result.detail}`);
}

console.log(
  selectedOk
    ? green(`\nAI_PROVIDER=${selected} works — the AI opponent and the tutor can reach a model.\n`)
    : red(
        `\nAI_PROVIDER=${selected} cannot reach a model. The AI opponent falls back to Stockfish;\n` +
          `the tutor answers 503. Fix the credential above, or select the other provider.\n`,
      ),
);
process.exit(selectedOk ? 0 : 1);
