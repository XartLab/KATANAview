import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { createMockDatafeed } from "./mock";
import type { TvTradingDatafeed } from "./port";

// Keep the reusable package vendor-neutral: app aliases must never leak into it.
describe("TV datafeed package boundary", () => {
  it("exports the trading datafeed port and mock without app imports", async () => {
    const source = await readFile(new URL("../index.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/from ['"]@\//);
    expect(typeof (createMockDatafeed() as TvTradingDatafeed).resolveSymbol).toBe("function");
  });
});
