// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PortfolioAnalyticsPanel } from "./portfolio-analytics";

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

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

describe("PortfolioAnalyticsPanel (DataTable migration)", () => {
  it("renders the four tabs and the FIXTURE status banner (D-001)", async () => {
    await act(async () => root.render(<PortfolioAnalyticsPanel />));
    expect(host.textContent).toContain("组合分析");
    expect(host.textContent).toContain("PAPER · SYNTHETIC FIXTURE");
    expect(host.textContent).toContain("配置");
    expect(host.textContent).toContain("风险");
    expect(host.textContent).toContain("对比基准");
    expect(host.textContent).toContain("归因");
  });

  it("allocation tab exposes allocation rows via DataTable with caption + pnlPct染色", async () => {
    await act(async () => root.render(<PortfolioAnalyticsPanel />));

    const caption = host.querySelector("caption");
    expect(caption?.textContent).toContain("组合板块配置");

    const headers = Array.from(host.querySelectorAll("thead th")).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(["板块", "占比", "市值", "盈亏%"]);

    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);

    // 盈亏% 列至少有一个值染色（value-up 或 value-down）—— D-004：涨跌色保持方向可读
    const toneCells = host.querySelectorAll("tbody tr .value-up, tbody tr .value-down");
    expect(toneCells.length).toBeGreaterThan(0);

    // 数值列 td 上挂的是 DataTable 的 tdNumeric（等宽数字 + 右对齐的标记）
    // 由 meta: { numeric: true } 触发；至少三个数值列每行都要拿到该 class
    const numericCells = host.querySelectorAll("tbody td.tdNumeric, tbody td[class*='tdNumeric']");
    expect(numericCells.length).toBeGreaterThanOrEqual(rows.length * 3);
  });

  it("DataTable rows are keyboard-navigable: ↑↓/Home/End move the roving focus", async () => {
    await act(async () => root.render(<PortfolioAnalyticsPanel />));
    const rows = Array.from(host.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    expect(rows.length).toBeGreaterThan(2);

    const first = rows[0]!;
    const last = rows[rows.length - 1]!;
    const second = rows[1]!;

    expect(first.getAttribute("tabindex")).toBe("0");

    // ↓ → 第二行 tabindex=0
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(rows[0]!.getAttribute("tabindex")).toBe("-1");
    expect(second.getAttribute("tabindex")).toBe("0");

    // ↓ 再次 → 第三行 tabindex=0
    await act(async () => {
      second.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(rows[2]!.getAttribute("tabindex")).toBe("0");

    // End → 最后一行 tabindex=0
    await act(async () => {
      rows[2]!.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(last.getAttribute("tabindex")).toBe("0");

    // Home → 第一行 tabindex=0
    await act(async () => {
      last.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(first.getAttribute("tabindex")).toBe("0");

    // ↑ → 仍停在第一行（Math.max(-1, 0) → 0，越界钳制）
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(first.getAttribute("tabindex")).toBe("0");
  });

  it("row click / Enter / Space do NOT trigger any trade side effect (D-002 read-only)", async () => {
    // D-002 等价守护：本面板无 onRowActivate，传给 DataTable 后行点击与 Enter/Space
    // 都不会触发任何业务回调；行数稳定 + 不抛错即证据。
    await act(async () => root.render(<PortfolioAnalyticsPanel />));
    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);
    await act(async () => (rows[0] as HTMLElement).click());
    await act(async () => {
      (rows[0] as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    await act(async () => {
      (rows[0] as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", bubbles: true }),
      );
    });
    expect(host.querySelectorAll("tbody tr").length).toBe(rows.length);
  });

  it("risk tab keeps its non-table layout intact (no DataTable regression)", async () => {
    await act(async () => root.render(<PortfolioAnalyticsPanel />));
    const riskBtn = Array.from(host.querySelectorAll<HTMLButtonElement>(".chip-btn")).find(
      (b) => b.textContent === "风险",
    );
    expect(riskBtn).toBeTruthy();
    await act(async () => riskBtn!.click());

    // 风险 tab 走卡片网格，不是 table；至少要有夏普比率 + 最大回撤两张卡
    expect(host.textContent).toContain("夏普比率");
    expect(host.textContent).toContain("最大回撤");
    // 不应该渲染 DataTable 的 caption
    expect(host.querySelector("caption")).toBeNull();
  });
});
