// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DividendsPanel } from "./dividends";

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

const ashareQuote = {
  symbol: "600519.SS",
  name: "贵州茅台",
  market: "SSE",
  price: 1462,
  prevClose: 1448.9,
  open: 1450,
  high: 1468.8,
  low: 1446.5,
  volume: 2_860_000,
  universe: "cn" as const,
};

const nonAShareQuote = {
  symbol: "AAPL",
  name: "苹果",
  market: "NASDAQ",
  price: 228.44,
  prevClose: 226.1,
  open: 226.8,
  high: 229.3,
  low: 225.9,
  volume: 48_213_000,
  universe: "us" as const,
};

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

describe("DividendsPanel (DataTable migration)", () => {
  it("renders the table for an A-share symbol with the expected columns and rows", async () => {
    await act(async () => root.render(<DividendsPanel quote={ashareQuote} />));

    expect(host.textContent).toContain("股息 · 600519.SS");
    expect(host.textContent).toContain("SYNTHETIC FIXTURE");
    expect(host.textContent).toContain("贵州茅台");

    const headers = Array.from(host.querySelectorAll("thead th")).map((th) =>
      th.textContent?.trim(),
    );
    expect(headers).toEqual(["年度", "每股派息(元)", "股息率", "派息率"]);

    const rows = host.querySelectorAll("tbody tr");
    expect(rows.length).toBeGreaterThan(0);
  });

  it("shows the 不适用 status and does not render a table for non-A-share symbols (no fixture fallback)", async () => {
    await act(async () => root.render(<DividendsPanel quote={nonAShareQuote} />));

    expect(host.textContent).toContain("股息 · AAPL");
    expect(host.textContent).toContain("该品种非 A 股，股息面板不适用");
    // SYNTHETIC FIXTURE 是 PanelShell 的静态 status，与 data 来源无关；
    // 关键校验是 tbody 不渲染（确认 generateDividends 没被调用、没有合成行）。
    expect(host.querySelector("tbody")).toBeNull();
  });

  it("does not issue any network fetch when rendering either A-share or non-A-share quotes", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      throw new Error("DividendsPanel must not call fetch");
    });
    try {
      await act(async () => root.render(<DividendsPanel quote={ashareQuote} />));
      await act(async () => root.unmount());
      host.remove();
      host = document.createElement("div");
      document.body.append(host);
      root = createRoot(host);
      await act(async () => root.render(<DividendsPanel quote={nonAShareQuote} />));
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("uses DataTable keyboard navigation: ArrowDown moves focus to the next row", async () => {
    await act(async () => root.render(<DividendsPanel quote={ashareQuote} />));

    const firstRow = host.querySelector("tbody tr") as HTMLElement;
    expect(firstRow).toBeTruthy();
    firstRow.focus();
    expect(document.activeElement).toBe(firstRow);

    await act(async () => {
      firstRow.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    const secondRow = host.querySelectorAll("tbody tr")[1] as HTMLElement;
    expect(document.activeElement).toBe(secondRow);
  });

  it("Enter on a row does not trigger any trade side effect (read-only panel, D-002 analogue)", async () => {
    await act(async () => root.render(<DividendsPanel quote={ashareQuote} />));
    const rowsBefore = host.querySelectorAll("tbody tr").length;
    expect(rowsBefore).toBeGreaterThan(0);
    await act(async () => {
      (host.querySelector("tbody tr") as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(host.querySelectorAll("tbody tr").length).toBe(rowsBefore);
  });
});
