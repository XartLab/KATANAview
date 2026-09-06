// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Lab } from "./lab";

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

describe("model lab surface", () => {
  it("keeps strategy context available in the gallery and connects its directory to previews", async () => {
    await act(async () => root.render(<Lab />));
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    await act(async () => tabs[1].click());
    const select = host.querySelector<HTMLSelectElement>('[aria-label="选择策略"]');
    expect(select).toBeTruthy();
    await act(async () => {
      select!.value = select!.options[1].value;
      select!.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const selected = select!.value;
    expect(host.querySelector('[aria-label="当前示例上下文"]')?.textContent).toContain(
      select!.selectedOptions[0].text,
    );
    expect(host.querySelector('[aria-label="数据身份"]')?.textContent).toContain("内置示例数据");
    const links = host.querySelectorAll<HTMLAnchorElement>('[aria-label="组件目录"] a');
    expect(links).toHaveLength(6);
    for (const link of links) expect(host.querySelector(link.hash)).toBeTruthy();
    await act(async () => tabs[0].click());
    expect(host.querySelector<HTMLSelectElement>('[aria-label="选择策略"]')!.value).toBe(selected);
  });

  it("supports keyboard tab selection with a labelled panel", async () => {
    await act(async () => root.render(<Lab />));
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    tabs[0].focus();
    await act(async () =>
      tabs[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })),
    );
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tabs[1]);
    const panel = host.querySelector('[role="tabpanel"]')!;
    expect(panel.id).toBe(tabs[1].getAttribute("aria-controls"));
    expect(panel.getAttribute("aria-labelledby")).toBe(tabs[1].id);
    await act(async () =>
      tabs[1].dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })),
    );
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
  });
  it("renders the backtest dashboard and switches to the component gallery", async () => {
    for (const width of [1440, 390]) {
      window.innerWidth = width;
      await act(async () => root.render(<Lab />));

      expect(host.textContent).toContain("回测仪表盘");
      expect(host.textContent).toContain("权益曲线与回撤");
      expect(host.querySelector('[aria-label="选择策略"]')).toBeTruthy();
      expect(host.querySelector('[aria-label="返回终端"]')).toBeTruthy();
    }

    const galleryButton = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (button) => button.textContent?.includes("组件库"),
    );
    expect(galleryButton).toBeTruthy();
    await act(async () => galleryButton!.click());
    expect(host.textContent).toContain("指标卡组");
    expect(host.textContent).toContain("成交明细 / 交易列表");
  });
});
