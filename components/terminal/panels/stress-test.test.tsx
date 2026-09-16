// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as quantData from "@/lib/quant-data";
import { StressTestPanel } from "./stress-test";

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

describe("risk stress test surface (DataTable migration, D-002)", () => {
  it("switches scenarios and keeps source provenance visible", async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width;
      await act(async () => root.render(<StressTestPanel />));
      expect(host.textContent).toContain("压力测试");
      expect(host.textContent).toContain("SYNTHETIC FIXTURE");
      expect(host.textContent).toContain("组合总冲击");
      expect(
        host.querySelector(".stress-test-body") ?? host.querySelector(".panel-body"),
      ).toBeTruthy();
    }
    const scenarios = host.querySelectorAll<HTMLButtonElement>(".chip-btn");
    expect(scenarios.length).toBeGreaterThan(1);
    const initialImpact = host.querySelector(".quote-stats dd")?.textContent;
    await act(async () => scenarios[1]!.click());
    expect(host.querySelector(".quote-stats dd")?.textContent).not.toBe(initialImpact);
  });

  it("holdings table renders rows via DataTable with caption + value-up/value-down coloring", async () => {
    await act(async () => root.render(<StressTestPanel />));

    const caption = host.querySelector("caption");
    expect(caption?.textContent).toContain("持仓冲击明细");

    const headers = Array.from(host.querySelectorAll("thead th")).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(["标的", "当前市值", "冲击%", "冲击金额"]);

    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);

    // 3 个数值列（当前市值/冲击%/冲击金额）每行挂 tdNumeric —— meta: { numeric: true } 触发
    const numericCells = host.querySelectorAll("tbody td[class*='tdNumeric']");
    expect(numericCells.length).toBeGreaterThanOrEqual(rows.length * 3);

    // 至少有一行冲击%/冲击金额被 value-up 或 value-down 染色（D-004）
    const toneCells = host.querySelectorAll("tbody tr .value-up, tbody tr .value-down");
    expect(toneCells.length).toBeGreaterThan(0);
  });

  it("DataTable rows support keyboard navigation (↑↓/Home/End)", async () => {
    await act(async () => root.render(<StressTestPanel />));
    const rows = Array.from(host.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    expect(rows.length).toBeGreaterThan(2);

    const first = rows[0]!;
    const last = rows[rows.length - 1]!;
    const second = rows[1]!;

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
    expect(second.getAttribute("tabindex")).toBe("0");
    expect(first.getAttribute("tabindex")).toBe("-1");
  });

  it("row click / Enter / Space do NOT trigger any trade side effect (D-002)", async () => {
    // D-002 守护：DataTable 在 onRowActivate 缺省时，click/Enter/Space 都不触发任何业务回调
    await act(async () => root.render(<StressTestPanel />));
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

  it("renders the empty-state row when generateStressImpact returns no holdings (DataTable emptyLabel)", async () => {
    // 桩掉 generateStressImpact 让 holdings=[]，验证 DataTable 的 emptyLabel 路径
    const original = quantData.generateStressImpact;
    const spy = vi
      .spyOn(quantData, "generateStressImpact")
      .mockImplementation((scenarioId: string) => {
        const real = original(scenarioId);
        return { ...real, holdings: [] };
      });

    await act(async () => root.render(<StressTestPanel />));

    const emptyCell = host.querySelector("tbody td[class*='emptyCell']");
    expect(emptyCell?.textContent).toContain("当前情景无持仓冲击数据");

    spy.mockRestore();
  });
});
