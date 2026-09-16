// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyTheme, ThemeSelector, type ThemeId } from "./theme-selector";

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  document.documentElement.classList.remove("dark", "tv");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  // 清理 md-menu 可能挂到 document.body 上的 portal
  document.body
    .querySelectorAll("md-menu, .md-menu, [data-md-menu]")
    .forEach((node) => node.remove());
  document.documentElement.classList.remove("dark", "tv");
});

function trigger(): HTMLElement {
  const node = host.querySelector("md-icon-button");
  if (!node) throw new Error("md-icon-button not found");
  return node as HTMLElement;
}

function triggerLabel(): string {
  // trigger 内的可见 label（不仅依赖 aria-label）
  const labelEl = host.querySelector(".theme-selector-trigger-label");
  return labelEl?.textContent?.trim() ?? "";
}

function menuItems(): HTMLElement[] {
  // jsdom 不会真正渲染 Material Web 组件内部 DOM，但 md-menu-item 节点本身会被创建
  // 并保留 React 传入的 aria-* 与 role=menuitemradio
  return Array.from(
    document.body.querySelectorAll<HTMLElement>(
      'md-menu-item, [role="menuitemradio"], [data-theme-state]',
    ),
  );
}

function currentMenuItem(): HTMLElement | null {
  const items = menuItems();
  return items.find((item) => item.getAttribute("data-theme-state") === "current") ?? null;
}

describe("ThemeSelector", () => {
  it("shows the current theme name in the trigger visible label, not only the icon", async () => {
    await act(async () => root.render(<ThemeSelector value="dark" onChange={vi.fn()} />));

    const labelText = triggerLabel();
    expect(labelText).toContain("彭博");
    expect(labelText).toContain("深色");

    // aria-label 也包含当前主题名（不能用图标作为唯一线索）
    expect(trigger().getAttribute("aria-label")).toContain("彭博 · 深色");
  });

  it("keeps selected menu row transparent (data-theme-state=current) and labels it 当前", async () => {
    await act(async () => root.render(<ThemeSelector value="tv" onChange={vi.fn()} />));

    const current = currentMenuItem();
    expect(current).toBeTruthy();
    // aria-checked 是菜单 radio 模式的契约
    expect(current!.getAttribute("aria-checked")).toBe("true");
    // 当前项的可访问名带 "（当前）"
    expect(current!.getAttribute("aria-label")).toContain("当前");
    // 当前项是 data-theme-state=current
    expect(current!.getAttribute("data-theme-state")).toBe("current");
  });

  it("exposes popup + menu semantics on the trigger", async () => {
    await act(async () => root.render(<ThemeSelector value="light" onChange={vi.fn()} />));

    expect(trigger().getAttribute("aria-haspopup")).toBe("menu");
    // aria-expanded 在未打开时为 false 字符串
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(trigger().getAttribute("aria-controls")).toBe("theme-selector-menu");
  });

  it("dispatches onChange and stays a controlled component when value is provided", async () => {
    const onChange = vi.fn();
    await act(async () => root.render(<ThemeSelector value="dark" onChange={onChange} />));

    // 当前 trigger 仍然是 dark（受控）
    expect(triggerLabel()).toContain("深色");

    // 找到 tv 行并点击；由于 value 受控，theme 类不应被改
    const tvItem = menuItems().find((item) =>
      item.getAttribute("aria-label")?.includes("TradingView"),
    );
    expect(tvItem).toBeTruthy();
    await act(async () => tvItem!.click());
    expect(onChange).toHaveBeenCalledWith("tv");
    // class 没有变（仍是 dark）
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.classList.contains("tv")).toBe(false);
  });

  it("applyTheme toggles html.dark / html.tv and dispatches terminal-theme-change", () => {
    const spy = vi.fn();
    const handler = (event: Event) => spy((event as CustomEvent<ThemeId>).detail);
    window.addEventListener("terminal-theme-change", handler);
    try {
      applyTheme("tv");
      expect(document.documentElement.classList.contains("tv")).toBe(true);
      expect(document.documentElement.classList.contains("dark")).toBe(false);
      expect(spy).toHaveBeenCalledWith("tv");

      applyTheme("dark");
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(document.documentElement.classList.contains("tv")).toBe(false);
      expect(spy).toHaveBeenCalledWith("dark");
    } finally {
      window.removeEventListener("terminal-theme-change", handler);
    }
  });
});
