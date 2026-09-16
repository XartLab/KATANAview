// @vitest-environment jsdom
//
// tasks.md:38 —— 不可用控件必须给出**可见**原因，且语义选对。
// 这些断言守住的不是样式，而是两件会真实伤到用户的事：
//   1. 原因只写在 title 里 → 触屏与键盘路径读不到
//   2. 用原生 disabled → 控件从 tab 序列消失，读屏用户永远遇不到那句原因
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnavailableControl } from "./unavailable-control";

const reactGlobal = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
reactGlobal.IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function button(): HTMLButtonElement {
  const el = host.querySelector("button");
  if (!el) throw new Error("control 未渲染");
  return el;
}

describe("UnavailableControl", () => {
  it("可用时正常触发回调", () => {
    const onActivate = vi.fn();
    act(() =>
      root.render(
        <UnavailableControl label="设置" onActivate={onActivate}>
          设置
        </UnavailableControl>,
      ),
    );

    act(() => button().click());
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(button().getAttribute("aria-disabled")).toBeNull();
    expect(button().disabled).toBe(false);
  });

  it("不可用时原因是可见文本，不是 tooltip", () => {
    act(() =>
      root.render(
        <UnavailableControl label="Design mode" reason="P1 阶段预留">
          Design mode
        </UnavailableControl>,
      ),
    );

    // 原因必须出现在渲染文本里
    expect(host.textContent).toContain("P1 阶段预留");
    // 且不能靠 title 承载
    expect(button().getAttribute("title")).toBeNull();
  });

  it("不可用时仍可聚焦，原因进入可访问名", () => {
    act(() =>
      root.render(
        <UnavailableControl label="Clone window" reason="单实例面板">
          Clone window
        </UnavailableControl>,
      ),
    );

    const el = button();
    // 关键：用 aria-disabled 而非 disabled，读屏才能遍历到并读出原因
    expect(el.getAttribute("aria-disabled")).toBe("true");
    expect(el.disabled).toBe(false);
    el.focus();
    expect(document.activeElement).toBe(el);
    expect(el.getAttribute("aria-label")).toBe("Clone window（不可用：单实例面板）");
  });

  // D-002：交易类控件默认锁定，点击**一律触发提示**、但不执行任何真实/模拟动作。
  // 两条断言缺一不可：真实动作必须没被调用，同时用户必须收到告知——静默无反应
  // 同样是缺陷（用户会以为界面卡了，反复点）。
  it("锁定态点击只走告知路径，永不触达真实动作", () => {
    const onActivate = vi.fn();
    const onUnavailableActivate = vi.fn();
    act(() =>
      root.render(
        <UnavailableControl
          label="Flatten"
          reason="演示模式：交易已锁定"
          onActivate={onActivate}
          onUnavailableActivate={onUnavailableActivate}
        >
          Flatten
        </UnavailableControl>,
      ),
    );

    act(() => button().click());
    expect(onActivate).not.toHaveBeenCalled();
    expect(onUnavailableActivate).toHaveBeenCalledWith("演示模式：交易已锁定");
  });

  // 键盘路径必须与鼠标一致：原生 button 的 Enter/Space 走同一 click 通道，
  // 这里显式钉住它，防止将来有人把 onClick 换成 onMouseDown 之类只认鼠标的处理。
  it("合成 click（键盘激活走同一通道）：可用时触发、锁定时只告知", () => {
    const onActivate = vi.fn();
    const onUnavailableActivate = vi.fn();

    act(() =>
      root.render(
        <UnavailableControl label="设置" onActivate={onActivate}>
          设置
        </UnavailableControl>,
      ),
    );
    const enabled = button();
    enabled.focus();
    act(() => {
      enabled.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    });
    expect(onActivate).toHaveBeenCalledTimes(1);

    act(() =>
      root.render(
        <UnavailableControl
          label="Flatten"
          reason="演示模式：交易已锁定"
          onActivate={onActivate}
          onUnavailableActivate={onUnavailableActivate}
        >
          Flatten
        </UnavailableControl>,
      ),
    );
    const locked = button();
    locked.focus();
    expect(document.activeElement).toBe(locked);
    act(() => {
      locked.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    });
    expect(onActivate).toHaveBeenCalledTimes(1);
    expect(onUnavailableActivate).toHaveBeenCalledTimes(1);
  });

  it("hardDisabled 才真正移出 tab 序列", () => {
    act(() =>
      root.render(
        <UnavailableControl label="提交" reason="表单未填完" hardDisabled>
          提交
        </UnavailableControl>,
      ),
    );

    const el = button();
    expect(el.disabled).toBe(true);
    // 原生 disabled 时不再叠加 aria-disabled，避免语义重复
    expect(el.getAttribute("aria-disabled")).toBeNull();
    // 原因文本仍然可见
    expect(host.textContent).toContain("表单未填完");
  });
});
