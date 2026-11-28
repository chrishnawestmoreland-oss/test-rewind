import { test } from "node:test";
import assert from "node:assert/strict";
import { redact } from "../src/redact.js";

test("redact: API keys, tokens and JWTs are hidden", () => {
  const out = redact('key="sk-abcdefghijklmnopqrstuv" token=AKIAIOSFODNN7EXAMPLE jwt=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.signature');
  assert.ok(!out.includes("sk-abcdefghijklmnopqrstuv"), out);
  assert.ok(!out.includes("AKIAIOSFODNN7EXAMPLE"), out);
  assert.ok(!out.includes("eyJhbGciOiJIUzI1NiJ9"), out);
  assert.ok(out.includes("[REDACTED"), out);
});

test("redact: credentials in URLs are hidden, host stays", () => {
  const out = redact("fetch https://user:hunter2@example.com/api failed");
  assert.ok(!out.includes("hunter2"), out);
  assert.ok(out.includes("example.com"), out);
});

test("redact: ordinary output is untouched", () => {
  const out = redact("FAIL src/fines.test.ts\n  ✕ dvd eight days late pays seven days");
  assert.equal(out, "FAIL src/fines.test.ts\n  ✕ dvd eight days late pays seven days");
});
