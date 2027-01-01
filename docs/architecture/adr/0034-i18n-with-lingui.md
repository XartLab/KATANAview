# 0034 — 界面语言用 Lingui：中文是源语言，文案留在代码里

**状态：** 已采纳 · **来源：** #382（用户 2026-10-18：「做双语，做一个双语模板支持就行」；库选型按 #382 的调研，2026-10-22 定）

## 背景

界面文案全是组件里直接写的中文（约 360 个文件）。要支持英文，又不能一次搬完：文案散在各处，一口气改会和所有在途 PR 冲突。

## 决定

- **库用 Lingui 6**（`@lingui/core`、`@lingui/react`，MIT）。比较过 react-i18next、FormatJS、Paraglide（#382 的调研评论）：Lingui 的文案就留在原处，
  id 由源文生成，不用给几千条文案起键名；中文是源语言，包上宏以后中文输出不变，现有单测断言与截图基线不用改；运行时最小；插值是 TS 表达式，类型检查靠 TS 本身。
  Paraglide 切语言默认整页重载，不行（回放、实时连接、交易锁这些内存状态重建不了）。
- **宏转换用 `@lingui/vite-plugin` 的原生转换**（`macroTransform: true`，不经 Babel）；PO 目录在导入时编译，没有单独的 compile 步骤。两个 Worker 的构建也挂这个插件。
- **语言是个人偏好 `Prefs.language`**：`'system'`（默认）、`'zh-CN'`、`'en'`。跟随系统时取 `navigator.languages` 里第一个认得的，认不出的用中文（繁体暂归简体）。
  入口在设置 › 外观。切换走控制器、跨标签页同步（同 0010），`followLanguage` 按偏好加载目录并 `i18n.activate`，`<html lang>` 跟着改；不重载页面。
  中英文目录都在第一次用到时动态加载（见下面 2026-12-30 修订）；入口等第一次的目录加载完再渲染，英文用户不会先看到中文。
- **`src/i18n` 是最底层**（跟 `styles`、`logging`、`time` 并列，依赖规则 `app-i18n-is-base`），谁都能用。
- **数字不随语言变**：价格、数量、金额的千分位与小数点保持现状（同 TradingView，也不破坏复制和 CSV）。时间仍只经 `src/time/format.ts`（0023）。
- **门禁**：自写的 Oxlint 规则 `katana-i18n/no-cjk-literal` 报字符串、模板串、JSX 文本里的中文（现成的 `eslint-plugin-lingui` 放行 DOM 的 `title`，
  `eslint-plugin-i18next` 漏掉模板串）；未搬的文件进文件级允许清单，清单只减不增。`lingui check sync` / `check missing` 保证目录与源码同步、英文不缺译。

- 2026-11-01 修订（#1320）：文案目录按面板拆成多份，不再是 `src/i18n/locales` 一份。每个 `src/panels/<面板>/locales/{zh-CN,en}.po` 管那个目录里的代码，
  其余（`src/panels/` 顶层文件、`src/i18n`、`src/shell` 等）仍在 `src/i18n/locales`。起因是几十个 PR 同时加文案时，按 id 排序的单文件让新条目挨在一起，
  实测 48 个开着的 PR 里 `zh-CN.po`、`en.po` 各 13 个冲突。运行时把同一种语言的所有份合成一份内置目录，分层与回退（0034 的结论、#1461）都不变；
  只是目录位置变了，`lint:i18n` 多查一项：同一条文案在两份目录里译文不能不一样。

- 2026-12-30 修订（#3659）：**中文目录不再随首屏加载。** 生产构建的宏转换把源文留在描述符里（`descriptorFields: 'message'`，插件默认只留 id），
  中文界面直接用代码里的源文，由 `@lingui/message-utils` 的编译器现场编译（占位符、复数）。中文目录只在切到别的语言、有改过的翻译、关了翻译开关、
  打开翻译页或检查模式、按 id 查文案时才取。起因是首屏超限：整份中文目录占首屏 gzip 约 0.44 MB，改后首屏少约 0.27 MB（源文分散到各分块里）。
  代价：英文等其它语言下，代码分块里多带一份中文源文。

## 不在这一版

- 搬现有文案：按面板分批，每批删掉对应的清单条目。
- 图表包（`packages/chart`）不依赖 Lingui：照 Lingui 的 monorepo 指南与 ECharts 的做法，以后给 `ChartOptions` 加 `locale` 与 `labels`，由应用传进去。
- 服务端（`packages/service`、`market`）给界面的消息改成稳定的 code + 英文，由应用按 code 翻。
- 日志面板内容、`window.katana` 给 Agent 的文字、CSV 列名不翻。

## 后果与取舍

- 中文源文就是 id：改中文措辞会让英文译文失效（`lingui check missing` 会红，要重填）。措辞还在改的长句可以给显式 id。
- 用到 `useLingui` 的组件在单测里要包 `I18nProvider`。
- 原生宏转换（`@lingui/native-tools`）还是 0.x；出问题时退回 `@rolldown/plugin-babel` + Lingui 的 Babel 预设，写法不变。
