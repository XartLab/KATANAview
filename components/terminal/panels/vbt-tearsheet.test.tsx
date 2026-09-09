// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ALL_QUOTES } from "@/lib/market-data";
import * as vbtData from "@/lib/vbt-data";
import type { VbtBacktest, VbtStats } from "@/lib/vbt-data";
import { VbtTearsheetPanel } from "./vbt-tearsheet";

// vbt-client 的两个真实网络调用在 jsdom 下必须以桩形态存在。
// 既不是 panel-registry test，也不是 vbt-client test：本测试只关心 DataTable 契约的渲染。
vi.mock("@/lib/vbt-client", () => ({
  checkVbtHealth: vi.fn(async () => false),
  fetchVbtBacktest: vi.fn(async () => {
    throw new Error("fetchVbtBacktest should not be called when health fails");
  }),
  formatVbtSourceLabel: (source: string, _feed?: unknown) =>
    source === "vbt" ? "vbt.pro · live" : "FIXTURE",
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

/** 让 effect + microtask + 数据源回退全部跑完再断言 DOM。 */
function flush() {
  return act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

const EMPTY_STATS: VbtStats = {
  start: "—",
  end: "—",
  period: "—",
  total_return: 0,
  benchmark_return: 0,
  start_value: 100000,
  end_value: 100000,
  max_dd: 0,
  max_dd_duration: "0",
  max_gross_exposure: 0,
  total_fees_paid: 0,
  total_trades: 0,
  total_closed_trades: 0,
  total_open_trades: 0,
  win_rate: 0,
  best_trade: 0,
  worst_trade: 0,
  open_trade_pnl: 0,
  avg_winning_trade: 0,
  avg_winning_trade_duration: "0",
  avg_losing_trade: 0,
  avg_losing_trade_duration: "0",
  profit_factor: 0,
  expectancy: 0,
  sharpe_ratio: 0,
  calmar_ratio: 0,
  omega_ratio: 0,
  sortino_ratio: 0,
};

const EMPTY_BACKTEST: VbtBacktest = {
  symbol: fixtureQuote.symbol,
  stats: EMPTY_STATS,
  trades: [],
  equity: [],
  underwater: [],
  fastWindow: 5,
  slowWindow: 20,
};

describe("VbtTearsheetPanel (DataTable migration, D-001 + D-002)", () => {
  it("renders the header / FIXTURE source badge (D-001) and the trade-records caption", async () => {
    await act(async () => root.render(<VbtTearsheetPanel quote={fixtureQuote} />));
    await flush();

    expect(host.textContent).toContain(`回测统计 · ${fixtureQuote.symbol}`);
    // D-001：FIXTURE 模式下徽章必须明示数据源为 fixture，迁移后保留
    expect(host.textContent).toMatch(/FIXTURE|演示/);

    const caption = host.querySelector("caption");
    expect(caption?.textContent).toContain(fixtureQuote.symbol);
    expect(caption?.textContent).toContain("成交记录");
  });

  it("trade records table has the 6 expected columns + numeric right-alignment on price/pnl/return", async () => {
    await act(async () => root.render(<VbtTearsheetPanel quote={fixtureQuote} />));
    await flush();

    const headers = Array.from(host.querySelectorAll("thead th")).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(["方向", "入场", "出场", "盈亏", "收益率", "状态"]);

    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);

    // 4 个数值列（入场/出场/盈亏/收益率）的每个 cell 都必须挂 tdNumeric —— meta: { numeric: true } 触发
    const numericCells = host.querySelectorAll("tbody td[class*='tdNumeric']");
    expect(numericCells.length).toBeGreaterThanOrEqual(rows.length * 4);

    // 盈亏/收益率列至少有一个被 value-up 或 value-down 染色（D-004）
    const toneCells = host.querySelectorAll("tbody tr .value-up, tbody tr .value-down");
    expect(toneCells.length).toBeGreaterThan(0);
  });

  it("DataTable rows support keyboard navigation (↑↓/Home/End)", async () => {
    await act(async () => root.render(<VbtTearsheetPanel quote={fixtureQuote} />));
    await flush();
    const rows = Array.from(host.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    expect(rows.length).toBeGreaterThan(2);

    const first = rows[0]!;
    const last = rows[rows.length - 1]!;

    expect(first.getAttribute("tabindex")).toBe("0");

    // End → 最后一行
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(last.getAttribute("tabindex")).toBe("0");
    expect(first.getAttribute("tabindex")).toBe("-1");

    // Home → 第一行
    await act(async () => {
      last.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(first.getAttribute("tabindex")).toBe("0");
    expect(last.getAttribute("tabindex")).toBe("-1");

    // ↓ → 第二行
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(rows[1]!.getAttribute("tabindex")).toBe("0");
    expect(first.getAttribute("tabindex")).toBe("-1");
  });

  it("row click / Enter / Space do NOT trigger any trade side effect (D-002)", async () => {
    // D-002：迁移后表格仍只读，onRowActivate 未传 → click/Enter/Space 不触发任何业务
    await act(async () => root.render(<VbtTearsheetPanel quote={fixtureQuote} />));
    await flush();
    const rowsBefore = host.querySelectorAll("tbody tr").length;
    expect(rowsBefore).toBeGreaterThan(0);

    await act(async () => (host.querySelector("tbody tr") as HTMLElement).click());
    await act(async () => {
      (host.querySelector("tbody tr") as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await act(async () => {
      (host.querySelector("tbody tr") as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true }),
      );
    });

    expect(host.querySelectorAll("tbody tr").length).toBe(rowsBefore);
  });

  it("renders the empty-state row when there are no trades (DataTable emptyLabel)", async () => {
    // 桩掉 generateVbtBacktest 让 trades=[]，验证 DataTable 的 emptyLabel 渲染路径
    const spy = vi.spyOn(vbtData, "generateVbtBacktest").mockReturnValue(EMPTY_BACKTEST);

    await act(async () => root.render(<VbtTearsheetPanel quote={fixtureQuote} />));
    await flush();

    // DataTable 的 emptyRow + emptyCell 渲染 vbt 面板传入的 emptyLabel
    const emptyCell = host.querySelector("tbody td[class*='emptyCell']");
    expect(emptyCell?.textContent).toContain("该策略无成交记录");

    spy.mockRestore();
  });
});
