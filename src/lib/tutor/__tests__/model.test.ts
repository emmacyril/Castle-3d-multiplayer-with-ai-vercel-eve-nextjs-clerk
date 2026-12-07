// @vitest-environment node
// src/lib/tutor/__tests__/model.test.ts — docs/PRO_TUTOR.md §5.6.
//
// The credential check is what turns "this deployment cannot reach a model" into a
// 503 the panel can explain, instead of a charged turn and a stream that dies.
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { tutorCredentialPresent, isExpiredJwt, TUTOR_MODEL_ID, TUTOR_DIRECT_MODEL_ID, isVercelOidcIssued, resolveOidcToken } from "../model";

const KEY = "AI_GATEWAY_API_KEY";
const OIDC = "VERCEL_OIDC_TOKEN";
const GOOGLE = "GOOGLE_GENERATIVE_AI_API_KEY";
const PROVIDER = "AI_PROVIDER";
const saved = {
  key: process.env[KEY],
  oidc: process.env[OIDC],
  google: process.env[GOOGLE],
  provider: process.env[PROVIDER],
};

function jwtWithExp(expSeconds: number): string {
  const payload = Buffer.from(JSON.stringify({ exp: expSeconds }), "utf8").toString(
    "base64url",
  );
  return `header.${payload}.signature`;
}

// Every case below states its own provider AND its own credentials: the two
// branches are exclusive, so a credential for the provider that is NOT selected must
// never satisfy the check. Anything left in the ambient shell is cleared first.
beforeEach(() => {
  delete process.env[GOOGLE];
  delete process.env[PROVIDER];
});

afterEach(() => {
  for (const [name, value] of [
    [KEY, saved.key],
    [OIDC, saved.oidc],
    [GOOGLE, saved.google],
    [PROVIDER, saved.provider],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe("the two model ids name the same model in each provider's format", () => {
  test("gateway ids are prefixed, the direct Google id is not", () => {
    expect(TUTOR_MODEL_ID).toBe("google/gemini-3.8-flash");
    expect(TUTOR_MODEL_ID).toMatch(/^[a-z0-9-]+\/[a-z0-9.-]+$/);
    expect(TUTOR_DIRECT_MODEL_ID).toBe("gemini-3.8-flash");
    expect(TUTOR_MODEL_ID).toBe(`google/${TUTOR_DIRECT_MODEL_ID}`);
  });
});

describe("AI_PROVIDER=gemini consults only the Google key", () => {
  test("a Google key is enough, with no gateway credential anywhere", () => {
    process.env[PROVIDER] = "gemini";
    delete process.env[KEY];
    delete process.env[OIDC];
    process.env[GOOGLE] = "AIzaSy-not-a-real-key";
    expect(tutorCredentialPresent()).toBe(true);
  });

  test("an empty Google key is not a credential", () => {
    process.env[PROVIDER] = "gemini";
    process.env[GOOGLE] = "   ";
    expect(tutorCredentialPresent()).toBe(false);
  });

  // The point of the exclusive switch: gateway money must not be spent by a
  // deployment that selected Google.
  test("a perfectly good gateway credential does NOT stand in for a missing Google key", () => {
    process.env[PROVIDER] = "gemini";
    delete process.env[GOOGLE];
    process.env[KEY] = "gw_live_something";
    process.env[OIDC] = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
    expect(tutorCredentialPresent()).toBe(false);
  });

  test("gemini is also what an unset or misspelled AI_PROVIDER falls back to", () => {
    delete process.env[KEY];
    delete process.env[OIDC];
    process.env[GOOGLE] = "AIzaSy-not-a-real-key";

    delete process.env[PROVIDER];
    expect(tutorCredentialPresent()).toBe(true);

    process.env[PROVIDER] = "  GEMINI  ";
    expect(tutorCredentialPresent()).toBe(true);

    process.env[PROVIDER] = "definitely-not-a-provider";
    expect(tutorCredentialPresent()).toBe(true);
  });
});

describe("AI_PROVIDER=gateway consults only the gateway credentials", () => {
  beforeEach(() => {
    process.env[PROVIDER] = "gateway";
  });

  test("an API key is enough on its own", () => {
    process.env[KEY] = "gw_live_something";
    delete process.env[OIDC];
    expect(tutorCredentialPresent()).toBe(true);
  });

  test("a live OIDC token is enough, an expired one is not", () => {
    delete process.env[KEY];
    process.env[OIDC] = jwtWithExp(Math.floor(Date.now() / 1000) + 3600);
    expect(tutorCredentialPresent()).toBe(true);

    process.env[OIDC] = jwtWithExp(Math.floor(Date.now() / 1000) - 60);
    expect(tutorCredentialPresent()).toBe(false);
  });

  test("an API key wins even when the OIDC token beside it has expired", () => {
    process.env[KEY] = "gw_live_something";
    process.env[OIDC] = jwtWithExp(Math.floor(Date.now() / 1000) - 60);
    expect(tutorCredentialPresent()).toBe(true);
  });

  test("nothing set, or an empty string, is no credential", () => {
    delete process.env[KEY];
    delete process.env[OIDC];
    expect(tutorCredentialPresent()).toBe(false);

    process.env[KEY] = "   ";
    process.env[OIDC] = "";
    expect(tutorCredentialPresent()).toBe(false);
  });

  test("a Google key does NOT stand in for a missing gateway credential", () => {
    delete process.env[KEY];
    delete process.env[OIDC];
    process.env[GOOGLE] = "AIzaSy-not-a-real-key";
    expect(tutorCredentialPresent()).toBe(false);
  });
});

describe("isExpiredJwt", () => {
  const now = 1_800_000_000_000;

  test("reads exp in seconds and compares it to now", () => {
    expect(isExpiredJwt(jwtWithExp(now / 1000 - 1), now)).toBe(true);
    expect(isExpiredJwt(jwtWithExp(now / 1000 + 1), now)).toBe(false);
  });

  test("an unreadable or opaque credential gets the benefit of the doubt", () => {
    for (const token of ["opaque-token", "a.b.c", "a.!!!.c", `header.${Buffer.from("[]").toString("base64url")}.sig`]) {
      expect(isExpiredJwt(token, now)).toBe(false);
    }
  });
});

describe("the inbound OIDC header is the last resort, and only when Vercel minted it", () => {
  const jwt = (claims: Record<string, unknown>) =>
    "eyJhbGciOiJSUzI1NiJ9." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".sig";

  test("accepts a token whose issuer is Vercel's OIDC issuer", () => {
    expect(isVercelOidcIssued(jwt({ iss: "https://oidc.vercel.com/some-team", exp: 9e9 }))).toBe(true);
  });

  test("rejects any other issuer, an opaque string and garbage", () => {
    expect(isVercelOidcIssued(jwt({ iss: "https://evil.example" }))).toBe(false);
    expect(isVercelOidcIssued("not-a-jwt")).toBe(false);
    expect(isVercelOidcIssued("a.b.c")).toBe(false);
  });

  test("prefers the environment over the request header", () => {
    const previous = process.env.VERCEL_OIDC_TOKEN;
    process.env.VERCEL_OIDC_TOKEN = jwt({ iss: "https://oidc.vercel.com/team", exp: 9e9 });
    const headers = new Headers({ "x-vercel-oidc-token": jwt({ iss: "https://oidc.vercel.com/other", exp: 9e9 }) });
    expect(resolveOidcToken(headers)).toBe(process.env.VERCEL_OIDC_TOKEN);
    if (previous === undefined) delete process.env.VERCEL_OIDC_TOKEN;
    else process.env.VERCEL_OIDC_TOKEN = previous;
  });
});
