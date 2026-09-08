// 角色 token 层的消费者清单与对比度测试（tasks.md:14-15）。
//
// 判据不是"某次截图好看"，而是三条可被破坏的结构性规则：
//   1. 每个 --role-* 都必须有 owner：声明恰好一次，且转发到三个主题块都定义了的底层 token
//   2. hover / pressed / selected-indicator 绝不能成为结构性常驻填充（TradingView 参考的核心语义，
//      见 targets/cn-tradingview-com-chart-3me7ug2a/research/design-tokens.md）
//   3. 每个主题下，实际渲染的文本/边界对必须过 WCAG 2 阈值
//
// 破坏方式举例（都会让本文件红）：给某个 --role-* 换成 chrome accent、把 --role-state-hover
// 写进非状态选择器的 background、或引入一个在 .tv 主题下对比度不足的文本角色。

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const globalsCss = readFileSync(join(process.cwd(), "app/globals.css"), "utf8");
const terminalCss = readFileSync(join(process.cwd(), "app/terminal.css"), "utf8");

/** 三个主题块：:root（light）/ .dark / .tv。applyTheme 把 class 加在 documentElement 上，
 *  与 :root 同元素，所以角色层只需声明一次即可跟随主题。 */
const THEME_BLOCKS = [":root", ".dark", ".tv"] as const;

/** 同一选择器可能有多个块（角色层是追加在 light token 之后的第二个 :root 块），全部合并。 */
function blockBody(css: string, selector: string): string {
  const bodies: string[] = [];
  let cursor = 0;
  for (;;) {
    const start = css.indexOf(`\n${selector} {`, cursor);
    if (start < 0) break;
    const open = css.indexOf("{", start);
    const close = css.indexOf("\n}", open);
    bodies.push(css.slice(open + 1, close));
    cursor = close + 1;
  }
  if (bodies.length === 0) throw new Error(`主题块缺失: ${selector}`);
  return bodies.join("\n");
}

function declaredVars(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
    out.set(m[1], m[2].trim());
  }
  return out;
}

/** 角色层声明在 :root 里，跟 light 主题的底层 token 同块。 */
const rootVars = declaredVars(blockBody(globalsCss, ":root"));
const roleNames = [...rootVars.keys()].filter((name) => name.startsWith("--role-"));

function resolve(name: string, vars: Map<string, string>, depth = 0): string {
  if (depth > 8) throw new Error(`token 解析成环: ${name}`);
  const raw = vars.get(name);
  if (raw === undefined) throw new Error(`token 未定义: ${name}`);
  const ref = raw.match(/^var\((--[\w-]+)\)$/);
  return ref ? resolve(ref[1], vars, depth + 1) : raw;
}

function relativeLuminance(hex: string): number {
  const value = hex.replace("#", "");
  const channels = [0, 2, 4].map((offset) => {
    const part = Number.parseInt(value.slice(offset, offset + 2), 16) / 255;
    return part <= 0.03928 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

describe("角色 token 层：每个角色都有 owner", () => {
  it("角色 token 非空且各自只声明一次", () => {
    expect(roleNames.length, "角色层为空——tasks.md:13 没落地").toBeGreaterThan(15);
    for (const name of roleNames) {
      const occurrences = [...globalsCss.matchAll(new RegExp(`^\\s*${name}\\s*:`, "gm"))];
      expect(
        occurrences.length,
        `${name} 被声明了 ${occurrences.length} 次，角色层必须单一来源`,
      ).toBe(1);
    }
  });

  it("每个角色都转发到底层 token，不自带新色值", () => {
    for (const name of roleNames) {
      const raw = rootVars.get(name);
      expect(raw, `${name} 缺声明`).toBeDefined();
      expect(
        raw,
        `${name} 直接写了色值「${raw}」。角色层只做命名转发，色值归各主题的 --md-sys-color-* / --term-*`,
      ).toMatch(/^var\(--(md-sys-color|term)-[\w-]+\)$/);
    }
  });

  it("角色引用的底层 token 在三个主题里都有定义", () => {
    for (const theme of THEME_BLOCKS) {
      const vars = declaredVars(blockBody(globalsCss, theme));
      // .dark / .tv 只覆盖底层 token；角色声明留在 :root，解析时需要合并视图
      const merged = new Map([...rootVars, ...vars]);
      for (const name of roleNames) {
        expect(() => resolve(name, merged), `${theme} 下 ${name} 解析失败`).not.toThrow();
        expect(resolve(name, merged), `${theme} 下 ${name} 未解析成色值`).toMatch(
          /^(#[0-9a-fA-F]{3,8}|transparent|currentColor)$/,
        );
      }
    }
  });

  it("方向角色恒转发主题的涨跌 token（D-004：严禁硬编码红绿）", () => {
    expect(rootVars.get("--role-direction-up")).toBe("var(--term-up)");
    expect(rootVars.get("--role-direction-down")).toBe("var(--term-down)");
  });
});

describe("状态层不得成为结构性填充", () => {
  // 状态选择器：hover/active/focus/aria-selected/data-state 等瞬时或选中语义
  const STATE_SELECTOR =
    /:hover|:active|:focus|:focus-visible|aria-selected|aria-current|\[data-(state|selected)|\.is-|\.chip-active|\.pc-tab-active|--active|-active\b/;

  function rulesUsing(css: string, token: string): string[] {
    const offenders: string[] = [];
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const [, selector, body] = m;
      if (!body.includes(token)) continue;
      // 只在该 token 被用作大面积填充时才算违规：background / background-color
      if (!/\bbackground(-color)?\s*:/.test(body)) continue;
      const usedForBackground = body
        .split(";")
        .some((decl) => /\bbackground(-color)?\s*:/.test(decl) && decl.includes(token));
      if (!usedForBackground) continue;
      if (STATE_SELECTOR.test(selector)) continue;
      offenders.push(selector.trim().replace(/\s+/g, " "));
    }
    return offenders;
  }

  for (const token of ["--role-state-hover", "--role-state-hover-strong", "--role-state-pressed"]) {
    it(`${token} 只出现在状态选择器的背景里`, () => {
      const offenders = [...rulesUsing(globalsCss, token), ...rulesUsing(terminalCss, token)];
      expect(
        offenders,
        `${token} 被当成常驻结构背景：${offenders.join(" | ")}。hover/pressed 只能是临时状态层`,
      ).toEqual([]);
    });
  }

  it("selected 指示器不得被用作行/项的背景填充", () => {
    const offenders = [
      ...rulesUsing(globalsCss, "--role-selected-indicator"),
      ...rulesUsing(terminalCss, "--role-selected-indicator"),
    ];
    expect(
      offenders,
      `选中态必须保持透明背景、靠指示器与前景表达，但这些规则拿它做了填充：${offenders.join(" | ")}`,
    ).toEqual([]);
  });
});

describe("每个主题下的对比度（WCAG 2）", () => {
  const SURFACES = ["--role-surface-base", "--role-surface-pane", "--role-surface-popup"] as const;

  for (const theme of THEME_BLOCKS) {
    const merged = new Map([...rootVars, ...declaredVars(blockBody(globalsCss, theme))]);

    it(`${theme}：主文本在三个表面上均 >= 4.5:1`, () => {
      const text = resolve("--role-text-primary", merged);
      for (const surface of SURFACES) {
        const ratio = contrastRatio(text, resolve(surface, merged));
        expect(
          Number(ratio.toFixed(2)),
          `${theme} 主文本 ${text} 在 ${surface} 上只有 ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`${theme}：次要文本在三个表面上均 >= 3:1（仍须可读）`, () => {
      const text = resolve("--role-text-secondary", merged);
      for (const surface of SURFACES) {
        const ratio = contrastRatio(text, resolve(surface, merged));
        expect(
          Number(ratio.toFixed(2)),
          `${theme} 次要文本 ${text} 在 ${surface} 上只有 ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(3);
      }
    });

    // design.md:59 明确：结构边界是一条共用 1px 缝；`#4a4a4a` 是 separation-only，
    // 达不到 3:1。真正承载必要含义的非文本边界必须补几何或文字，而不是靠加深颜色。
    // 所以这里只断言「肉眼可分辨」，并同时钉住 divider-strong 不得被当成文本色用。
    it(`${theme}：分隔线可分辨，且不得冒充文本色`, () => {
      const dividerStrong = resolve("--role-divider-strong", merged);
      const base = resolve("--role-surface-base", merged);
      const separation = contrastRatio(dividerStrong, base);
      expect(
        Number(separation.toFixed(2)),
        `${theme} 强分隔线 ${dividerStrong} 对基础表面只有 ${separation.toFixed(2)}:1，已不可分辨`,
      ).toBeGreaterThanOrEqual(1.5);

      // separation-only 的色阶若被当成文本用就是可读性事故：它必然过不了 4.5:1
      expect(dividerStrong, `${theme} 分隔色与主文本色相同，说明角色层被误接`).not.toBe(
        resolve("--role-text-primary", merged),
      );
    });

    it(`${theme}：涨跌两色互相可分辨且各自对基础表面 >= 3:1`, () => {
      const up = resolve("--role-direction-up", merged);
      const down = resolve("--role-direction-down", merged);
      const base = resolve("--role-surface-base", merged);
      expect(up, `${theme} 涨跌同色`).not.toBe(down);
      for (const [name, color] of [
        ["涨", up],
        ["跌", down],
      ] as const) {
        const ratio = contrastRatio(color, base);
        expect(
          Number(ratio.toFixed(2)),
          `${theme} ${name}色 ${color} 对基础表面只有 ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(3);
      }
    });
  }
});
