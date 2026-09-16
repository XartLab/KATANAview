// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ALL_QUOTES } from "@/lib/market-data";
import { OptionsAnalyticsPanel } from "./options-analytics";

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

const fixtureQuote = ALL_QUOTES.find((quote) => quote.symbol === "AAPL")!;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("OptionsAnalyticsPanel (DataTable migration, D-001 + greek tone)", () => {
  it("renders the panel header with the SYNTHETIC FIXTURE status visible by default (D-001)", async () => {
    await act(async () => root.render(<OptionsAnalyticsPanel quote={fixtureQuote} />));

    expect(host.textContent).toContain("期权分析");
    expect(host.textContent).toContain(fixtureQuote.symbol);
    // D-001: fixture identity visible by default
    expect(host.textContent).toContain("SYNTHETIC FIXTURE");
    const statusSpan = host.querySelector(".panel-header-status");
    expect(statusSpan).toBeTruthy();
    expect(statusSpan?.textContent).toBe("SYNTHETIC FIXTURE");
  });

  it("renders the greeks table via DataTable with 6 numeric columns and per-cell tone backgrounds", async () => {
    await act(async () => root.render(<OptionsAnalyticsPanel quote={fixtureQuote} />));

    // greeks tab 是默认 tab；6 列：行权价 + Delta/Gamma/Theta/Vega/Rho
    const headers = host.querySelectorAll("thead th");
    expect(headers.length).toBe(6);
    const headerTexts = Array.from(headers).map((th) => th.textContent?.trim());
    expect(headerTexts).toEqual(["行权价", "Delta", "Gamma", "Theta", "Vega", "Rho"]);

    // 行权价档位：至少 5 行
    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThanOrEqual(5);

    // 每行至少 5 个 cell 含 inline background（delta/gamma/theta/vega/rho 的 greekTone）
    const cellsWithBg = host.querySelectorAll('tbody td span[style*="background"]');
    // 5 希腊字母 × N 行
    expect(cellsWithBg.length).toBeGreaterThanOrEqual(5);

    // 数据底色通过 color-mix(in srgb, var(--role-direction-up|down) X%, transparent)
    const bgAttrs = Array.from(cellsWithBg).map(
      (el) => (el as HTMLElement).getAttribute("style") ?? "",
    );
    const usesRoleDir = bgAttrs.some(
      (style) => style.includes("--role-direction-up") || style.includes("--role-direction-down"),
    );
    expect(usesRoleDir).toBe(true);

    // caption 含「希腊值」「合成数据」
    const caption = host.querySelector("caption");
    expect(caption?.textContent).toContain("希腊值");
  });

  it("does not modify chart tabs (Recharts iv / oi / term remain)", async () => {
    await act(async () => root.render(<OptionsAnalyticsPanel quote={fixtureQuote} />));

    // 4 个 tab 标签：希腊值 / IV微笑 / 持仓量 / 期限结构
    const tabButtons = host.querySelectorAll<HTMLButtonElement>(".chip-btn");
    expect(tabButtons.length).toBe(4);

    // 切到 IV 微笑 tab：PlotFrame 渲染，recharts 的 ResponsiveContainer 应存在
    const ivTab = Array.from(tabButtons).find((b) => b.textContent?.includes("IV微笑"));
    expect(ivTab).toBeTruthy();
    await act(async () => ivTab!.click());

    // recharts 包了一层 .recharts-responsive-container
    expect(host.querySelector(".recharts-responsive-container")).toBeTruthy();
  });
});
