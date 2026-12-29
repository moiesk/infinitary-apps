import { spawnSync } from "node:child_process";
import { test } from "@playwright/test";

test("each broken rule fails the tests that own it", () => {
  test.setTimeout(45 * 60_000);
  const { NODE_OPTIONS: _options, ...env } = process.env;
  spawnSync("node", ["breaks.mjs"], { env, stdio: "inherit" });
});
