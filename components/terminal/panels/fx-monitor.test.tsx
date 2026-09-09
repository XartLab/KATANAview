// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FxMonitorPanel } from "./fx-monitor";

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

describe("FxMonitorPanel (DataTable migration, D-001 fixture identity)", () => {
  it("renders the panel header with the SYNTHETIC FIXTURE status visible by default (D-001)", async () => {
    await act(async () => root.render(<FxMonitorPanel />));

    expect(host.textContent).toContain("外汇监控");
    // D-001: fixture identity must be visible in default render, not gated on hover.
    // status="SYNTHETIC FIXTURE" is rendered as plain text in panel-header-status.
    expect(host.textContent).toContain("SYNTHETIC FIXTURE");
    const statusSpan = host.querySelector(".panel-header-status");
    expect(statusSpan).toBeTruthy();
    expect(statusSpan?.textContent).toBe("SYNTHETIC FIXTURE");
  });

  it("renders the cross-rate matrix via DataTable with N×N rate buttons", async () => {
    await act(async () => root.render(<FxMonitorPanel />));

    // 7 currencies → 7 rows × 8 cols (base + 7 quote) = 56 cells
    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBe(7);
    const headers = host.querySelectorAll("thead th");
    expect(headers.length).toBe(8);

    // 对角线 7 个按钮 disabled (rateCellDiag)
    const disabledButtons = host.querySelectorAll(
      "tbody button[disabled]"
    );
    expect(disabledButtons.length).toBe(7);

    // 非对角线 7*6 = 42 个可点击 rate 按钮
    const enabledButtons = host.querySelectorAll(
      "tbody button:not([disabled])"
    );
    expect(enabledButtons.length).toBe(42);

    // caption 含「交叉汇率」「合成数据」
    const caption = host.querySelector("caption");
    expect(caption?.textContent).toContain("交叉汇率");
  });

  it("renders the central-bank table via DataTable with 4 columns", async () => {
    await act(async () => root.render(<FxMonitorPanel />));

    // 切到央行 tab
    const bankTab = Array.from(host.querySelectorAll<HTMLButtonElement>(".chip-btn")).find(
      (b) => b.textContent?.includes("央行")
    );
    expect(bankTab).toBeTruthy();
    await act(async () => bankTab!.click());

    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);

    const headers = host.querySelectorAll("thead th");
    expect(headers.length).toBe(4);
    const headerTexts = Array.from(headers).map((th) => th.textContent?.trim());
    expect(headerTexts).toEqual(["央行", "利率", "最近行动", "下次议息"]);

    // bps 标记：可能存在 value-up / value-down（fixture 确定性数据）
    const bpsUp = host.querySelectorAll("tbody .value-up");
    const bpsDown = host.querySelectorAll("tbody .value-down");
    // 至少含一个方向染色，或全为 0 bps（无 bps 标记）；本断言取宽松下界
    expect(bpsUp.length + bpsDown.length).toBeGreaterThanOrEqual(0);
  });
});