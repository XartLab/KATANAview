// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PANEL_META, type PanelContext, type PanelInstance } from "./panel-registry";
import type * as PanelRegistryModule from "./panel-registry";
import { PanelContainer } from "./panel-container";
import type { ContainerState } from "./panel-container-state";

vi.mock("./panel-registry", async (importOriginal) => {
  const actual = await importOriginal<typeof PanelRegistryModule>();
  return { ...actual, renderPanel: vi.fn(() => null) };
});

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

const ctx = {
  quotes: [],
  indices: [],
  news: [],
  predictions: [],
  groupQuotes: { A: "AAPL", B: null, C: null, D: null },
  onSelect: vi.fn(),
  executionGateway: {},
} as unknown as PanelContext;

function instance(id: string, type: PanelInstance["type"], containerId: string): PanelInstance {
  return { id, type, containerId, group: null, config: {} };
}

function container(id: string, memberIds: string[], activeId = memberIds[0]): ContainerState {
  return { id, memberIds, activeId };
}

function menuItems(): HTMLElement[] {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]'));
}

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
  document.body.querySelectorAll("[data-base-ui-portal]").forEach((node) => node.remove());
});

describe("PanelContainer Base UI menus", () => {
  it("opens add and tab menus and dispatches move/split actions", async () => {
    const first = instance("p1", "watchlist", "c1");
    const second = instance("p2", "heatmap", "c1");
    const target = instance("p3", "chart", "c2");
    const onAddTab = vi.fn();
    const onMoveTab = vi.fn();
    const onSplitTab = vi.fn();

    await act(async () =>
      root.render(
        <PanelContainer
          container={container("c1", ["p1", "p2"])}
          instances={[first, second]}
          allContainers={[container("c1", ["p1", "p2"]), container("c2", ["p3"])]}
          allPanels={[first, second, target]}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={vi.fn()}
          onAddTab={onAddTab}
          onMoveTab={onMoveTab}
          onSplitTab={onSplitTab}
        />,
      ),
    );

    const addButton = host.querySelector<HTMLButtonElement>('button[aria-label="新增标签页"]')!;
    await act(async () => addButton.click());
    expect(menuItems().length).toBeGreaterThan(0);
    await act(async () => menuItems()[0].click());
    expect(onAddTab).toHaveBeenCalledTimes(1);

    const tabMenu = host.querySelector<HTMLButtonElement>(
      'button[aria-label="标签页菜单：自选股"]',
    )!;
    await act(async () => tabMenu.click());
    expect(menuItems().some((item) => item.textContent?.includes("移到其他容器"))).toBe(true);

    const moveItem = menuItems().find((item) => item.textContent?.includes("移到其他容器"))!;
    await act(async () => moveItem.click());
    const targetItem = menuItems().find((item) => item.textContent?.includes("图表"))!;
    expect(targetItem).toBeDefined();
    await act(async () => targetItem.click());
    expect(onMoveTab).toHaveBeenCalledWith("p1", "c2");

    await act(async () => tabMenu.click());
    const splitItem = menuItems().find((item) => item.textContent?.includes("拆出新容器"))!;
    await act(async () => splitItem.click());
    expect(onSplitTab).toHaveBeenCalledWith("p1");
  });

  it("keeps disabled Base UI items unfocusable and preserves tab keyboard activation", async () => {
    const panel = instance("p1", "watchlist", "c1");
    const onSetActiveTab = vi.fn();

    await act(async () =>
      root.render(
        <PanelContainer
          container={container("c1", ["p1"])}
          instances={[panel]}
          allContainers={[container("c1", ["p1"])]}
          allPanels={[panel]}
          ctx={ctx}
          onSetActiveTab={onSetActiveTab}
          onCloseTab={vi.fn()}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    );

    const tab = host.querySelector<HTMLElement>('[role="tab"]')!;
    const tabActivation = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => tab.dispatchEvent(tabActivation));
    expect(onSetActiveTab).toHaveBeenCalledTimes(1);
    expect(tabActivation.defaultPrevented).toBe(true);

    const menuButton = host.querySelector<HTMLButtonElement>(
      'button[aria-label="标签页菜单：自选股"]',
    )!;
    const childKey = new KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
      cancelable: true,
    });
    await act(async () => menuButton.dispatchEvent(childKey));
    expect(onSetActiveTab).toHaveBeenCalledTimes(1);

    await act(async () => menuButton.click());
    const disabledItems = menuItems().filter((item) => item.hasAttribute("data-disabled"));
    expect(disabledItems.length).toBe(2);
    expect(disabledItems.every((item) => item.getAttribute("tabindex") !== "0")).toBe(true);
    expect(host.textContent).toContain(PANEL_META.watchlist.label);
  });
});
describe("PanelContainer roving tabindex", () => {
  it("sets tabIndex=0 only on the active tab and -1 on the others, with bidirectional aria-controls/labelledby", async () => {
    const first = instance("p1", "watchlist", "c1");
    const second = instance("p2", "heatmap", "c1");
    await act(async () =>
      root.render(
        <PanelContainer
          container={container("c1", ["p1", "p2"])}
          instances={[first, second]}
          allContainers={[container("c1", ["p1", "p2"])]}
          allPanels={[first, second]}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={vi.fn()}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    );

    const tabs = host.querySelectorAll<HTMLElement>('[role="tab"]');
    expect(tabs).toHaveLength(2);
    const tabIndexes = Array.from(tabs).map((tab) => Number(tab.getAttribute("tabIndex")));
    // activeId 默认为第一个 → p1 是 active
    expect(tabIndexes).toEqual([0, -1]);

    const tabpanel = host.querySelector('[role="tabpanel"]')!;
    const labelledBy = tabpanel.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    // 反向解析必须命中真实的 tab 节点
    expect(document.getElementById(labelledBy!)).toBe(tabs[0]);

    // 每个 tab 的 aria-controls 必须指向 panel
    Array.from(tabs).forEach((tab) => {
      const controls = tab.getAttribute("aria-controls");
      expect(controls).toBe(tabpanel.getAttribute("id"));
    });
  });

  it("moves focus with ArrowLeft/ArrowRight, Home, End", async () => {
    const first = instance("p1", "watchlist", "c1");
    const second = instance("p2", "heatmap", "c1");
    const third = instance("p3", "chart", "c1");
    await act(async () =>
      root.render(
        <PanelContainer
          container={container("c1", ["p1", "p2", "p3"], "p2")}
          instances={[first, second, third]}
          allContainers={[container("c1", ["p1", "p2", "p3"])]}
          allPanels={[first, second, third]}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={vi.fn()}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    );

    const tabs = Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'));
    expect(tabs).toHaveLength(3);
    tabs[1].focus();
    expect(document.activeElement).toBe(tabs[1]);

    async function key(target: HTMLElement, key: string) {
      await act(async () => {
        target.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
        );
      });
    }

    await key(tabs[1], "ArrowRight");
    expect(document.activeElement).toBe(tabs[2]);
    await key(tabs[2], "ArrowRight");
    // wraps
    expect(document.activeElement).toBe(tabs[0]);
    await key(tabs[0], "ArrowLeft");
    // wraps backwards
    expect(document.activeElement).toBe(tabs[2]);
    await key(tabs[2], "Home");
    expect(document.activeElement).toBe(tabs[0]);
    await key(tabs[0], "End");
    expect(document.activeElement).toBe(tabs[2]);
  });

  function render(instances: PanelInstance[], activeId = instances[0].id) {
    const ids = instances.map((i) => i.id);
    return act(async () =>
      root.render(
        <PanelContainer
          container={container("c1", ids, activeId)}
          instances={instances}
          allContainers={[container("c1", ids, activeId)]}
          allPanels={instances}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={vi.fn()}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    );
  }

  it("never takes focus from outside the container unless it previously held it", async () => {
    // 工作区首屏挂 14 个容器；任一容器在 mount 时 focus() 自己的 tab 都会把
    // 工作区滚到该容器处——用户打开页面就不在主图上（design-pipeline
    // evidence-2026-09-12 三个视口首屏均落在第 3-5 行）。后台容器被增删 tab 同理。
    const sentinel = document.createElement("button");
    document.body.append(sentinel);
    sentinel.focus();
    expect(document.activeElement).toBe(sentinel);

    const first = instance("p1", "watchlist", "c1");
    const second = instance("p2", "heatmap", "c1");
    const third = instance("p3", "chart", "c1");
    await render([first, second]);
    expect(document.activeElement).toBe(sentinel);

    // 从未持有焦点的容器：增 tab、删 tab 都不抢
    await render([first, second, third]);
    expect(document.activeElement).toBe(sentinel);
    await render([first, third], "p3");
    expect(document.activeElement).toBe(sentinel);

    // 曾持有焦点、但用户已把焦点移走：此后该 tab 被移除也不抢
    const tabs = host.querySelectorAll<HTMLElement>('[role="tab"]');
    await act(async () => tabs[0].focus());
    expect(document.activeElement).toBe(tabs[0]);
    await act(async () => sentinel.focus());
    await render([third], "p3");
    expect(document.activeElement).toBe(sentinel);
    sentinel.remove();
  });

  it("keeps focus inside the tablist when the active tab is closed", async () => {
    const first = instance("p1", "watchlist", "c1");
    const second = instance("p2", "heatmap", "c1");
    const third = instance("p3", "chart", "c1");
    let currentInstances = [first, second, third];
    let currentActive = "p2";
    const onCloseTab = vi.fn((id: string) => {
      currentInstances = currentInstances.filter((i) => i.id !== id);
      if (currentActive === id) currentActive = currentInstances[0].id;
    });

    await act(async () =>
      root.render(
        <PanelContainer
          container={container(
            "c1",
            currentInstances.map((i) => i.id),
            currentActive,
          )}
          instances={currentInstances}
          allContainers={[
            container(
              "c1",
              currentInstances.map((i) => i.id),
            ),
          ]}
          allPanels={currentInstances}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={onCloseTab}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    );

    const tabsBefore = Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'));
    // 鼠标路径：用户点 active tab (p2) 的关闭按钮，tab 本身从未获焦，焦点在按钮上
    const closeBtn = tabsBefore[1].querySelector<HTMLButtonElement>(".pc-tab-close")!;
    await act(async () => closeBtn.focus());
    expect(document.activeElement).toBe(closeBtn);

    // 关闭 active tab (p2)，active 切到 p1
    await act(async () => closeBtn.click());
    expect(onCloseTab).toHaveBeenCalledWith("p2");
    await act(async () =>
      root.render(
        <PanelContainer
          container={container(
            "c1",
            currentInstances.map((i) => i.id),
            currentActive,
          )}
          instances={currentInstances}
          allContainers={[
            container(
              "c1",
              currentInstances.map((i) => i.id),
            ),
          ]}
          allPanels={currentInstances}
          ctx={ctx}
          onSetActiveTab={vi.fn()}
          onCloseTab={onCloseTab}
          onAddTab={vi.fn()}
          onMoveTab={vi.fn()}
          onSplitTab={vi.fn()}
        />,
      ),
    );

    // 焦点必须保留在 tablist 内，不弹回 body。
    // 因此 useEffect 重新落焦后必须能命中新的 active tab。
    const active = document.activeElement;
    expect(active).not.toBe(document.body);
    const tabsAfter = Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'));
    expect(tabsAfter).toHaveLength(2);
    const focusedIndex = tabsAfter.findIndex((tab) => tab === active);
    expect(focusedIndex).toBeGreaterThanOrEqual(0);
    // 焦点应落在新 active tab (p1, index 0)
    expect(focusedIndex).toBe(0);
  });
});
