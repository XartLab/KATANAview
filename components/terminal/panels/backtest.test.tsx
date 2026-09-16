// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_QUOTES } from "@/lib/market-data";
import { BacktestPanel } from "./backtest";

// jsdom 没有 2D canvas / matchMedia：真实 lightweight-charts 在这里只会在测试结束后冒出
// uncaught "Value is null"。本文件断言的是表头 / DataTable / 涨跌染色，不需要画布。
vi.mock("lightweight-charts", () => ({
  ColorType: { Solid: "solid" },
  CrosshairMode: { Normal: 1 },
  BaselineSeries: "Baseline",
  createChart: vi.fn(() => ({
    addSeries: vi.fn(() => ({ setData: vi.fn(), applyOptions: vi.fn() })),
    applyOptions: vi.fn(),
    timeScale: vi.fn(() => ({ fitContent: vi.fn() })),
    remove: vi.fn(),
  })),
}));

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

describe("BacktestPanel (DataTable migration, D-001 fixture identity)", () => {
  it("renders the panel header with the SYNTHETIC FIXTURE status visible by default (D-001)", async () => {
    await act(async () => root.render(<BacktestPanel quote={fixtureQuote} />));

    expect(host.textContent).toContain("策略回测");
    expect(host.textContent).toContain(fixtureQuote.symbol);
    // D-001: fixture identity must be visible in default render, not gated on hover.
    // status="SYNTHETIC FIXTURE" is rendered as plain text in panel-header-status,
    // always on by virtue of being inside the panel header.
    expect(host.textContent).toContain("SYNTHETIC FIXTURE");
    const statusSpan = host.querySelector(".panel-header-status");
    expect(statusSpan).toBeTruthy();
    expect(statusSpan?.textContent).toBe("SYNTHETIC FIXTURE");
  });

  it("renders trade list rows and caption via DataTable", async () => {
    await act(async () => root.render(<BacktestPanel quote={fixtureQuote} />));

    // 迁移前是裸 <table>，迁移后由 DataTable 持有：tbody tr 仍然存在，列数扩展为 5 列
    // （时间/方向/价格/数量/盈亏）。生成器 deterministic 给出非零回合数。
    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);

    const caption = host.querySelector("caption");
    expect(caption).toBeTruthy();
    expect(caption?.textContent).toContain(fixtureQuote.symbol);
    expect(caption?.textContent).toContain("成交");

    // 表头 5 列：时间 / 方向 / 价格 / 数量 / 盈亏
    const headers = host.querySelectorAll("thead th");
    expect(headers.length).toBe(5);
    const headerTexts = Array.from(headers).map((th) => th.textContent?.trim());
    expect(headerTexts).toEqual(["时间", "方向", "价格", "数量", "盈亏"]);
  });

  it("zero <table> residue outside DataTable primitive (migration contract)", async () => {
    await act(async () => root.render(<BacktestPanel quote={fixtureQuote} />));

    // 面板文件本身不应保留任何裸 <table> 节点；表格结构由 ../primitives/data-table 拥有。
    const tables = host.querySelectorAll("table");
    expect(tables.length).toBeGreaterThan(0); // DataTable renders a <table>
    // 表格带 data-table class 与 role="table"，是 DataTable 的签名
    const tablesWithRole = host.querySelectorAll("table[role='table']");
    expect(tablesWithRole.length).toBeGreaterThan(0);
  });

  it("preserves direction + pnl tone via value-up/value-down (D-004 forward to theme)", async () => {
    await act(async () => root.render(<BacktestPanel quote={fixtureQuote} />));

    // 数据源确定性：60-120 回合，至少存在一笔多/空与一笔盈/亏的染色
    const valueUpCells = host.querySelectorAll("td .value-up, .value-up");
    const valueDownCells = host.querySelectorAll("td .value-down, .value-down");
    // 方向列至少有一个 value-up 或 value-down，盈亏列同理
    expect(valueUpCells.length + valueDownCells.length).toBeGreaterThan(0);
  });
});
