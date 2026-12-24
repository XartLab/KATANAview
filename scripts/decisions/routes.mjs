// SPDX-License-Identifier: AGPL-3.0-only
// 这里仅关联适用范围、反例与现有验证入口。标题、状态、修订、用户决定从原文读取。c 前缀为图表包。
export const common = [
  'AGENTS.md',
  'docs/product/README.md',
  'docs/decisions.md',
  'docs/agents/domain.md',
  'docs/agents/invariants.md',
  'docs/contributing/code-style.md',
  'docs/contributing/testing.md',
  'docs/contributing/workflow.md',
  'docs/contributing/local-ci.md',
]
const guide = (name) => `docs/contributing/${name}.md`
const chart = (name) => `packages/chart/docs/contributing/${name}.md`
const agents = (name) => `docs/agents/${name}.md`
const journeys = 'docs/product/journeys.md'
const trading = 'docs/architecture/trading'
const boundary = 'docs/architecture/boundaries.md'
const pure = 'scripts/execution-purity.test.ts'

// task 只匹配任务，file 同时供检查与跨层选测使用。不要因票里随口提到某物就触发整套测试。
export const routes = [
  {
    task: /开发规范|工作流|开工|门禁|提交|分支|派活|工厂|审查|基础设施|ADR|CI\b|infra|规范治理/i,
    file: /^(?:AGENTS\.md|CLAUDE\.md|\.githooks\/|scripts\/|factory\/|docs\/(?:agents|contributing|architecture\/adr)\/|docs\/decisions\.md)/,
    ids: '0004',
    decisions: ['照《人月神话》改流程', '门禁改轻'],
    docs: [guide('setup'), agents('task-prompts'), agents('specs'), agents('issue-tracker'), agents('triage-labels')],
    probe: '主线程核对原票、跨层结果和反例。快检超预算、重试、跳过和未验要分开记。本机门禁未过不合，工厂 PR 等人合。',
  },
  {
    task: /runner|分支保护|基础设施|infra|CI 路由/i,
    file: /^(?:\.github\/|scripts\/ci-runner\/)/,
    docs: [guide('ci-runner'), guide('ci-runner-arc')],
    probe: 'CI、runner 及服务、仓库变量与分支保护只交 AGENTS.md 指定的基础设施负责人。',
  },
  {
    task: /参考产品|对标|对齐表|预览版|发布门槛|补全计划|用户流程/,
    file: /^(?:docs\/(?:product|parity)\/|scripts\/(?:journeys|parity))/,
    docs: [journeys, 'docs/product/completion-plan.md'],
    probe: '对照 #2031 和补全计划的修订。核对真实入口、失败和恢复，不能按脚本退出码宣称流程走通。',
  },
  {
    task: /分层|包发布|依赖|monorepo|npm/i,
    file: /^(?:package\.json|pnpm-|packages\/[^/]+\/package\.json|\.dependency-|vite\.config)/,
    ids: '0002 0004 0025 c0008',
    docs: [guide('packages'), boundary],
  },
  {
    task: /面板|panelAction|PanelHost|控制器/i,
    file: /^src\/panels\//,
    ids: '0003 0004',
    docs: [guide('adding-a-panel'), boundary],
  },
  {
    task: /界面|组件库|外观|动效|样式|弹窗|菜单|按钮|配色|白板|KatanaUI|token\b/i,
    file: /^(?:src\/(?:ui|styles|shell)\/|design\/|.*\.tsx$|.*\.css$|scripts\/(?:account-board|bump-katanaui))/,
    ids: '0049 0063',
    decisions: ['设计系统独立成 XartLab/KatanaUI'],
    docs: [guide('component-workbench'), agents('ui-skills'), guide('i18n')],
    probe: '先找 KatanaUI 和组件卡。用真实入口验证空态、切换与恢复，组件库两包同一版本。',
  },
  {
    task: /国际化|翻译|文案|语言|i18n|Lingui/i,
    file: /(?:^src\/i18n\/|\.po$|\/locales\/)/,
    ids: '0034',
    docs: [guide('i18n')],
  },
  { task: /日志|logging/i, file: /^src\/(?:logging|panels\/logs)\//, ids: '0013' },
  { task: /快捷键|热键|hotkey/i, file: /hotkey/, ids: '0015' },
  { task: /时区|时刻|timezone/i, file: /^src\/time\//, ids: '0023' },
  {
    task: /工作区|首屏|模板|联动|多窗|浮窗|多屏|布局|J0[12]\b|J12/i,
    file: /^(?:src\/workspace\/|src\/panels\/(?:watchlist|kit)\/|e2e\/journeys\/j(?:01|02|12)-)/,
    ids: '0001 0003 0010 0012 0028',
    docs: [journeys],
    tests: ['src/workspace/window-locks.test.ts', 'src/workspace/windows-link.test.ts'],
    probe: 'J01、J02、J12 分清浮窗和独立工作区。尝试抢写同一工作区，关闭再开查联动、存档。',
  },
  {
    task: /行情|数据源|连接器|模拟市场|假数据|datafeed|dataset/i,
    file: /^(?:src\/connections\/|packages\/market\/src\/|packages\/service\/src\/exchanges\/|public\/training\/)/,
    ids: '0005 0007 0009 0020 0044 0047',
    docs: ['docs/architecture/local-service.md'],
    probe: '核对无连接、缺数和不同场所同代码。训练场的合成数据不能进入工作台。',
  },
  {
    task: /探测|连接|断线|重连|收件箱|监控|版本不匹配|运行中心/,
    file: /(?:^src\/connections\/|\/(?:run-center|monitor|connection[^/]*|inbox)\/|connection-detect)/,
    ids: '0057 0062 0063',
    docs: [journeys],
    probe: 'J01 版本不匹配时核对各入口的原因，排除同时出现的错误启动建议。恢复后旧告警应消失。',
  },
  { task: /币安|binance/i, file: /binance/, ids: '0024' },
  { task: /美股|alpaca/i, file: /alpaca/, ids: '0051 0047' },
  {
    task: /A\s*股|复盘吧|交易日|龙虎榜|涨停|跌停|炸板|榜单|通达信|ashare|tradeDate|J10\b/i,
    file: /(?:ashare|\/cn[/-]|\/(?:history|digest|premarket|cycle)-tools|j10-|trade-date|\/analysis\/(?:definition|board|tools|functions)\.)/,
    ids: '0005 0009 0019 0030 0044 0047',
    decisions: ['#2396'],
    docs: [journeys],
    tests: ['src/analysis/ashare-date.test.ts', 'packages/service/src/exchanges/ashare/day-series.test.ts'],
    probe:
      'J10 第 4 步（#2167）切两日、缺日、迟到响应。核对服务存档、显示、导出与 Agent，分清 asOf 和 availableAt。缺日不拿最新值顶替。',
  },
  {
    task: /看板|分析工具|数据集|榜单|报表|版式|A2UI|Vega|导出/i,
    file: /^src\/(?:analysis|panels\/(?:analysis|whiteboard))\//,
    ids: '0011 0030 0039 0058 0059',
    probe: '换视图、截断和改变分量后，复制、导出、Agent 仍读全量。核对表头重复和字段单位。',
  },
  {
    task: /下单|订单|委托|仓位|平仓|止损|止盈|保护单|交易锁|执行网关|风险|风控|成交|对账|J0[67]\b|gateway/i,
    file: /(?:^(?:packages\/execution|src\/execution)\/|\/(?:trading|order-ticket|orders|positions|loss-limits|risk-board)\/|\/(?:gateway|order-|j0[67]-))/,
    ids: '0006 0016 0019 0021 0029',
    docs: [journeys, `${trading}/gateway.md`],
    tests: [pure, 'packages/execution/src/risk-gateway.test.ts'],
    probe: 'J06、J07 断网待核实，恢复不自动重发。按 0029 核对锁下减仓和加仓，区分账户与场所。',
  },
  {
    task: /下单计划|事前计划|风险 R|初始风险|交易复盘|交易日志|意图|台账|复盘一笔|J0[678]\b|下单面板|订单票据/,
    file: /(?:^(?:packages\/ledger|src\/ledger)\/|\/(?:journal|order-ticket|ledger-tables)\/|\/(?:gateway\.|intent-|j0[678]-))/,
    ids: '0006 0014 0027 0029',
    docs: [journeys, `${trading}/accounts.md`],
    tests: [
      'packages/ledger/src/intent-records.test.ts',
      'packages/ledger/src/trips.test.ts',
      'src/panels/journal/trips-view.test.ts',
    ],
    probe: 'J06 → J08（#430）沿同一账户、意图和成交重读事前计划。改止损不覆盖原值，缺初始风险不倒推 R。',
  },
  { task: /保证金|杠杆|永续|强平/, file: /(?:margin|leverage|liquidation)/, ids: '0026 0029' },
  {
    task: /账户|偏好|目标组合|再平衡/,
    file: /(?:\/accounts?\/|rebalance|prefs|account-)/,
    ids: '0010 0014 0022',
    docs: [`${trading}/accounts.md`],
  },
  { task: /OKX|模拟盘/i, file: /okx/, ids: '0048 0029' },
  {
    task: /算法交易|策略实例|挂策略|挂载策略|额度|量化|自动交易|策略回测|策略挂|下单策略|机器人|引擎后端|参考后端|nautilus|qmt/i,
    file: /(?:\/(?:engines|run-center|backtest|research)\/|\/(?:engine[.-]|instance-|nautilus|qmt))/,
    ids: '0021 0029 0042 0050',
    decisions: ['自动下单照 ATAS', '工具的核心是算法交易的心流', '默认限额与闸门改成用户配置'],
    docs: [`${trading}/engines.md`],
    tests: [
      'packages/service/src/engines/nautilus-bridge-attach.test.ts',
      'packages/service/src/engines/nautilus-bridge-budgets.test.ts',
      'packages/execution/src/engine-gateway.test.ts',
    ],
    probe:
      '0042 第 1 节 区分网关事前校验和专用账户事后监控。模拟创建实例成功、额度失败的部分成功，核对回执、重开与重复创建。',
  },
  {
    task: /回放|训练场|逐笔估算|J09\b|replay/i,
    file: /(?:replay|history-cache|j09-)/,
    ids: '0017 0031 0032 0033 0045',
    docs: [journeys],
    probe: 'J09 回放不得读到未来行情。区分真实逐笔和按收盘柱估算，核对回放账户隔离。',
  },
  {
    task: /仓库数据|数据仓库|数据湖|体检|历史缓存|本地历史|Parquet|DBN/i,
    file: /(?:\/warehouse\/|\/data-engine\/|\/data-check\/|data-status)/,
    ids: '0044 0045 0046 0061',
    docs: [guide('data-check')],
  },
  {
    task: /桌面|Electron|网页版|本机服务|本地服务/i,
    file: /(?:^packages\/desktop\/|^packages\/service\/src\/[^/]+$)/,
    ids: '0008 0020 0035',
    docs: [guide('desktop')],
  },
  {
    task: /无人值守|只读数据集|定时任务|headless/i,
    file: /\/tasks\/|service-tools/,
    ids: '0018 0060 0064',
    tests: ['packages/service/src/tasks/service-tools.test.ts'],
    probe: '关掉页面核对四项只读工具的例外，不能把写操作或 MCP 调用放进无人值守通道。',
  },
  {
    task: /Agent\b|助手|智能体|MCP|OpenAlice|人工接受|J11\b/i,
    file: /(?:^src\/agent\/|\/(?:mcp|chat|alice-session|page-calls)\/|j11-)/,
    ids: '0018 0037 0038 0043 0060 0064',
    decisions: ['OpenAlice 降为可选后端'],
    docs: [journeys],
    tests: ['src/agent/single-gate.test.ts'],
    probe: 'J11 撤权后未执行建议不得生效，已发单仍跟踪。数字可追源，核对人工接受入口。',
  },
  {
    task: /扩展包|插件|小组件|iframe|widget|沙箱/i,
    file: /(?:plugins|packs|widget|\/runners\/)/,
    ids: '0037 0040 0052 0053 0054 0055 0056',
    docs: [guide('packs')],
  },
  {
    task: /告警|通知|打断|J05\b/i,
    file: /(?:alerts|attention|j05-)/,
    ids: '0041 0057',
    tests: [pure],
    docs: [journeys],
  },
  { task: /指标脚本|脚本扫描|WASM|pine\b/i, file: /(?:\/(?:script|pine-wasm|editor|script-screener)\/)/, ids: '0036' },
  {
    task: /图表|画图|绘图|图层|K\s*线|足迹|价格轴|时间轴|GPU|可画层|J0[34]\b/i,
    file: /(?:^packages\/chart\/|^src\/panels\/chart\/|j0[34]-)/,
    ids: 'c0001 c0002 c0003 c0008',
    docs: [
      'packages/chart/AGENTS.md',
      chart('code-style'),
      chart('setup'),
      chart('workflow'),
      chart('testing'),
      chart('adding-a-built-in-primitive'),
      'packages/chart/docs/architecture/boundaries.md',
    ],
  },
  {
    task: /蜡烛|K\s*线|建柱|主序列|价格轴|时间轴|series/i,
    file: /packages\/chart\/src\/(?:api|model|render|view|data)\//,
    ids: 'c0004 c0011 c0014 c0015',
    docs: [chart('adding-a-series-style')],
  },
  { task: /动效|手感|缩放|惯性/, file: /packages\/chart\/src\/motion\//, ids: 'c0005' },
  { task: /指标|副图|study/i, file: /packages\/chart\/src\/studies\//, ids: 'c0013', docs: [chart('adding-a-study')] },
  {
    task: /足迹|订单流|热力图|GPU|footprint|J04\b/i,
    file: /(?:footprint|heatmap|\/gpu\/|\/volume-field\/|j04-)/,
    ids: 'c0006 c0012 c0016',
    docs: [journeys],
  },
  {
    task: /逐笔|深度|盘口|订单流|datafeed|建柱/i,
    file: /(?:datafeed|order-book|\/dom\/|\/tape\/|\/chart\/src\/data\/|\/wire\/(?:trades|depth))/,
    ids: 'c0007 c0009 c0010 c0011',
  },
]
