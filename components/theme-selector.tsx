"use client";

import { useCallback, useEffect, useRef, useState } from "react";

export type ThemeId = "light" | "dark" | "tv";

const THEMES: { id: ThemeId; label: string; icon: string }[] = [
  { id: "dark", label: "彭博 · 深色", icon: "dark_mode" },
  { id: "light", label: "彭博 · 浅色", icon: "light_mode" },
  { id: "tv", label: "TradingView", icon: "candlestick_chart" },
];

export function applyTheme(id: ThemeId) {
  const c = document.documentElement.classList;
  c.remove("dark", "tv");
  if (id === "dark") c.add("dark");
  else if (id === "tv") c.add("tv");
  try {
    localStorage.setItem("terminal-theme", id);
  } catch {
    // 主题持久化失败（隐私模式 / 配额满 / 跨域限制）不应阻断当次主题切换：
    // class 已经写上、CSS 变量已经生效，UI 立即可见。下次会话找不到 localStorage
    // 时会回落默认主题（见 ThemeSelector 初始读取逻辑）。这种回落是设计内的，
    // 不是 bug，所以这里显式吞掉异常，并附本注释防止下一个人疑惑。
  }
  // 通知图表等需要读取 CSS 变量的组件重新取色
  window.dispatchEvent(new CustomEvent("terminal-theme-change", { detail: id }));
}

export function ThemeSelector({
  value,
  onChange,
}: {
  value?: ThemeId;
  onChange?: (theme: ThemeId) => void;
} = {}) {
  const [internalCurrent, setInternalCurrent] = useState<ThemeId>("dark");
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLElement & { open: boolean }>(null);
  const current = value ?? internalCurrent;

  useEffect(() => {
    if (value !== undefined) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      const c = document.documentElement.classList;
      setInternalCurrent(c.contains("tv") ? "tv" : c.contains("dark") ? "dark" : "light");
    });
    return () => {
      active = false;
    };
  }, [value]);

  // 受控模式：外部 value 是唯一真源，仍需把它落到 documentElement 上，
  // 否则「受控」会退化成「界面显示一个主题、DOM 挂着另一个主题」。
  useEffect(() => {
    if (value === undefined) return;
    applyTheme(value);
  }, [value]);

  // 同步 md-menu 关闭事件（点击外部 / Esc）
  useEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const onClosed = () => setOpen(false);
    el.addEventListener("closed", onClosed);
    return () => el.removeEventListener("closed", onClosed);
  }, []);

  const select = useCallback(
    (id: ThemeId) => {
      if (value === undefined) {
        applyTheme(id);
        setInternalCurrent(id);
      }
      onChange?.(id);
      setOpen(false);
    },
    [onChange, value],
  );

  const active = THEMES.find((t) => t.id === current) ?? THEMES[0];

  return (
    <span className="theme-selector" data-theme-state={current}>
      <md-icon-button
        id="theme-anchor"
        class="theme-selector-trigger"
        aria-label={`切换主题，当前：${active.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls="theme-selector-menu"
        onClick={() => setOpen((v: boolean) => !v)}
      >
        <md-icon aria-hidden="true">{active.icon}</md-icon>
        <span className="theme-selector-trigger-label">{active.label}</span>
      </md-icon-button>
      <md-menu
        id="theme-selector-menu"
        ref={menuRef as never}
        anchor="theme-anchor"
        positioning="popover"
        open={open || undefined}
        anchor-corner="end-start"
        menu-corner="start-start"
        role="menu"
        aria-label="主题"
      >
        {THEMES.map((t) => {
          const isCurrent = t.id === current;
          return (
            <md-menu-item
              key={t.id}
              role="menuitemradio"
              aria-checked={isCurrent ? "true" : "false"}
              aria-label={isCurrent ? `${t.label}（当前）` : t.label}
              data-theme-state={isCurrent ? "current" : "available"}
              selected={isCurrent || undefined}
              onClick={() => select(t.id)}
            >
              <md-icon slot="start" aria-hidden="true">
                {t.icon}
              </md-icon>
              <div slot="headline">{t.label}</div>
              <md-icon slot="end" class="theme-selector-check" aria-hidden="true">
                {isCurrent ? "check" : ""}
              </md-icon>
            </md-menu-item>
          );
        })}
      </md-menu>
    </span>
  );
}
