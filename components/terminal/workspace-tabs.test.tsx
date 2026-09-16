// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceTabs } from "./workspace-tabs";
import type { Workspace } from "./dashboard";
import type { SavedView } from "@/lib/saved-views";

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

const workspace: Workspace = {
  id: "ws-1",
  name: "主工作台",
  panels: [],
  containers: [],
  layout: [],
  theme: "dark",
  filters: {},
  universe: "all",
};

const savedView: SavedView = {
  id: "view-1",
  name: "盘中复盘",
  createdAt: "2026-09-02T00:00:00.000Z",
  updatedAt: "2026-09-02T00:00:00.000Z",
  snapshot: {
    panels: [],
    containers: [],
    layout: [],
    theme: "dark",
    filters: {},
    universe: "all",
    templateId: "intraday-overview",
    templateFamily: "market-monitor",
  },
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
  document.body
    .querySelectorAll("[data-base-ui-portal], .ws-template-menu")
    .forEach((node) => node.remove());
});

describe("workspace tabs migration controls", () => {
  it("saves, loads, and deletes views through the visible controls", async () => {
    const onSaveView = vi.fn();
    const onLoadView = vi.fn();
    const onDeleteView = vi.fn();

    await act(async () =>
      root.render(
        <WorkspaceTabs
          workspaces={[workspace]}
          activeId={workspace.id}
          onSwitch={vi.fn()}
          onAdd={vi.fn()}
          onClose={vi.fn()}
          onRename={vi.fn()}
          savedViews={[savedView]}
          onSaveView={onSaveView}
          onLoadView={onLoadView}
          onDeleteView={onDeleteView}
        />,
      ),
    );

    expect(host.querySelector('[aria-label="保存当前视图"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="打开保存视图"]')).toBeTruthy();

    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="保存当前视图"]')!.click(),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="确认保存视图"]')!.click(),
    );
    expect(onSaveView).toHaveBeenCalledWith("主工作台");

    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="打开保存视图"]')!.click(),
    );
    await act(async () => host.querySelector<HTMLButtonElement>('[role="menuitem"]')!.click());
    expect(onLoadView).toHaveBeenCalledWith(savedView);

    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="打开保存视图"]')!.click(),
    );
    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="删除 盘中复盘"]')!.click(),
    );
    expect(onDeleteView).toHaveBeenCalledWith("view-1");
  });

  it("keeps the template picker discoverable at a narrow viewport", async () => {
    window.innerWidth = 390;
    const onAdd = vi.fn();
    await act(async () =>
      root.render(
        <WorkspaceTabs
          workspaces={[workspace]}
          activeId={workspace.id}
          onSwitch={vi.fn()}
          onAdd={onAdd}
          onClose={vi.fn()}
          onRename={vi.fn()}
          savedViews={[]}
          onSaveView={vi.fn()}
          onLoadView={vi.fn()}
          onDeleteView={vi.fn()}
        />,
      ),
    );

    await act(async () =>
      host.querySelector<HTMLButtonElement>('[aria-label="新建工作区"]')!.click(),
    );
    expect(document.querySelector('[role="dialog"]')).toBeTruthy();
    expect(document.body.textContent).toContain("ETF 资产监控");
    expect(document.body.textContent).toContain("外汇工作台");
  });

  function makeWorkspace(id: string, name: string): Workspace {
    return {
      id,
      name,
      panels: [],
      containers: [],
      layout: [],
      theme: "dark",
      filters: {},
      universe: "all",
    };
  }

  function queryTabs(): HTMLElement[] {
    return Array.from(host.querySelectorAll<HTMLElement>('[role="tab"]'));
  }

  async function typeKey(target: HTMLElement, key: string) {
    await act(async () => {
      target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    });
  }

  describe("workspace tabs roving tabindex", () => {
    it("sets tabIndex=0 only on the active tab and -1 on the others", async () => {
      const a = makeWorkspace("a", "工作区 A");
      const b = makeWorkspace("b", "工作区 B");
      const c = makeWorkspace("c", "工作区 C");
      await act(async () =>
        root.render(
          <WorkspaceTabs
            workspaces={[a, b, c]}
            activeId={b.id}
            onSwitch={vi.fn()}
            onAdd={vi.fn()}
            onClose={vi.fn()}
            onRename={vi.fn()}
            savedViews={[]}
            onSaveView={vi.fn()}
            onLoadView={vi.fn()}
            onDeleteView={vi.fn()}
          />,
        ),
      );

      const tabs = queryTabs();
      expect(tabs).toHaveLength(3);
      const tabIndexes = tabs.map((tab) => Number(tab.getAttribute("tabIndex")));
      expect(tabIndexes).toEqual([-1, 0, -1]);
    });

    it("moves focus with ArrowLeft/ArrowRight, Home, End", async () => {
      const a = makeWorkspace("a", "A");
      const b = makeWorkspace("b", "B");
      const c = makeWorkspace("c", "C");
      await act(async () =>
        root.render(
          <WorkspaceTabs
            workspaces={[a, b, c]}
            activeId={a.id}
            onSwitch={vi.fn()}
            onAdd={vi.fn()}
            onClose={vi.fn()}
            onRename={vi.fn()}
            savedViews={[]}
            onSaveView={vi.fn()}
            onLoadView={vi.fn()}
            onDeleteView={vi.fn()}
          />,
        ),
      );

      const tabs = queryTabs();
      tabs[0].focus();
      expect(document.activeElement).toBe(tabs[0]);

      await typeKey(tabs[0], "ArrowRight");
      expect(document.activeElement).toBe(tabs[1]);

      await typeKey(tabs[1], "ArrowRight");
      expect(document.activeElement).toBe(tabs[2]);

      await typeKey(tabs[2], "ArrowRight");
      // wraps around
      expect(document.activeElement).toBe(tabs[0]);

      await typeKey(tabs[0], "ArrowLeft");
      // wraps backwards
      expect(document.activeElement).toBe(tabs[2]);

      await typeKey(tabs[2], "Home");
      expect(document.activeElement).toBe(tabs[0]);

      await typeKey(tabs[0], "End");
      expect(document.activeElement).toBe(tabs[2]);
    });

    it("keeps focus inside the tablist when the active tab is removed", async () => {
      const a = makeWorkspace("a", "A");
      const b = makeWorkspace("b", "B");
      const c = makeWorkspace("c", "C");
      let currentWorkspaces = [a, b, c];
      const onClose = vi.fn((id: string) => {
        currentWorkspaces = currentWorkspaces.filter((ws) => ws.id !== id);
      });

      await act(async () =>
        root.render(
          <WorkspaceTabs
            workspaces={currentWorkspaces}
            activeId={b.id}
            onSwitch={vi.fn()}
            onAdd={vi.fn()}
            onClose={onClose}
            onRename={vi.fn()}
            savedViews={[]}
            onSaveView={vi.fn()}
            onLoadView={vi.fn()}
            onDeleteView={vi.fn()}
          />,
        ),
      );

      const tabsBefore = queryTabs();
      tabsBefore[1].focus(); // focus active tab (B)
      expect(document.activeElement).toBe(tabsBefore[1]);

      // 移除 active tab（B）后重渲染：父容器把 activeId 切到 A
      await act(async () => onClose(b.id));
      await act(async () =>
        root.render(
          <WorkspaceTabs
            workspaces={currentWorkspaces}
            activeId={a.id}
            onSwitch={vi.fn()}
            onAdd={vi.fn()}
            onClose={onClose}
            onRename={vi.fn()}
            savedViews={[]}
            onSaveView={vi.fn()}
            onLoadView={vi.fn()}
            onDeleteView={vi.fn()}
          />,
        ),
      );

      expect(document.activeElement).not.toBe(document.body);
      const tabsAfter = queryTabs();
      expect(tabsAfter).toHaveLength(2);
      const focusedIndex = tabsAfter.findIndex((tab) => tab === document.activeElement);
      expect(focusedIndex).toBeGreaterThanOrEqual(0);
      // 焦点必须落到新 active tab 上（a）
      expect(focusedIndex).toBe(0);
    });

    it("restores focus to the trigger when the template picker closes via Escape", async () => {
      const onAdd = vi.fn();
      await act(async () =>
        root.render(
          <WorkspaceTabs
            workspaces={[makeWorkspace("a", "A")]}
            activeId="a"
            onSwitch={vi.fn()}
            onAdd={onAdd}
            onClose={vi.fn()}
            onRename={vi.fn()}
            savedViews={[]}
            onSaveView={vi.fn()}
            onLoadView={vi.fn()}
            onDeleteView={vi.fn()}
          />,
        ),
      );

      const trigger = host.querySelector<HTMLButtonElement>('[aria-label="新建工作区"]')!;
      trigger.focus();
      expect(document.activeElement).toBe(trigger);

      await act(async () => trigger.click());
      expect(document.querySelector('[role="dialog"]')).toBeTruthy();

      await act(async () => {
        document.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
      // 让 requestAnimationFrame 把焦点交回 trigger
      await act(async () => {
        await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
      });
      expect(document.activeElement).toBe(trigger);
    });
  });
});
