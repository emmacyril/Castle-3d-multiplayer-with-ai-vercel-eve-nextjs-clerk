// @vitest-environment node
// src/lib/__tests__/pro-mode.test.ts
//
// This module turns a paywall off, so the cases that matter most are the ones where
// it must REFUSE to: a live Clerk instance, and any value that is not exactly "test".
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DEFAULT_PRO_MODE, onLiveClerkInstance, proBypassEnabled, proMode } from "../pro-mode";

const MODE = "NEXT_PUBLIC_PRO_MODE";
const PK = "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY";
const saved = { mode: process.env[MODE], pk: process.env[PK] };

beforeEach(() => {
  delete process.env[MODE];
  process.env[PK] = "pk_test_something";
});

afterEach(() => {
  for (const [name, value] of [
    [MODE, saved.mode],
    [PK, saved.pk],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  vi.restoreAllMocks();
});

describe("proMode fails closed", () => {
  test("only an exact `test` is test mode; case and padding are forgiven", () => {
    for (const value of ["test", "TEST", "  Test  "]) {
      process.env[MODE] = value;
      expect(proMode()).toBe("test");
    }
  });

  test("unset, empty, misspelled or anything else is live", () => {
    delete process.env[MODE];
    expect(proMode()).toBe(DEFAULT_PRO_MODE);
    expect(proMode()).toBe("live");

    for (const value of ["", "   ", "live", "testing", "true", "1", "yes", "dev"]) {
      process.env[MODE] = value;
      expect(proMode()).toBe("live");
    }
  });
});

describe("the live-instance refusal", () => {
  test("a pk_live_ key is a live instance; pk_test_ and a missing key are not", () => {
    process.env[PK] = "pk_live_abc";
    expect(onLiveClerkInstance()).toBe(true);

    process.env[PK] = "pk_test_abc";
    expect(onLiveClerkInstance()).toBe(false);

    delete process.env[PK];
    expect(onLiveClerkInstance()).toBe(false);
  });

  test("test mode is IGNORED on a live instance, and says so once", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    process.env[MODE] = "test";
    process.env[PK] = "pk_live_abc";

    expect(proMode()).toBe("test"); // configured...
    expect(proBypassEnabled()).toBe(false); // ...but refused.
    expect(warn).toHaveBeenCalled();
  });
});

describe("proBypassEnabled", () => {
  test("on a test instance, test mode bypasses and live mode does not", () => {
    process.env[MODE] = "test";
    expect(proBypassEnabled()).toBe(true);

    process.env[MODE] = "live";
    expect(proBypassEnabled()).toBe(false);

    delete process.env[MODE];
    expect(proBypassEnabled()).toBe(false);
  });
});
