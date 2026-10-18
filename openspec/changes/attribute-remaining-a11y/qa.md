# 验证记录

本文保留原轮实测。后续已修复 Windows 正常关闭及完整门禁暴露的问题，源码推至草稿 PR #385；最新本地 test 为 2514 passed、4 个既有 skip、0 failed，完整前端浏览器 750/750。详见 [后续根因与验证](../fix-windows-service-shutdown/qa.md)。下文原轮未推送与失败记录不改写为当时已通过。

## 范围与实际修改

基于 ef60a5ed，远端 main 仍为 04fb590。产品只删除 SymbolBlock 一处覆盖内容的 aria-label，复用按钮已有的内容命名。主菜单、焦点哨兵、依赖、审计规则与声明不改。

## 正面证明

- 新增品种名称浏览器检查：原覆盖名称下，空状态与已选模拟品种在两个 DPR 共 4 项均失败；修后 4 项通过。空状态走 Enter，已选状态走点击，实际打开品种搜索。
- 最初失败日志使用分开的交易所／代码名称断言；最终测试加强为已知可见文字与按顺序组合的名称断言。测试源码不是前后逐字节相同；原审计声明才是。
- 原有设置检查 8 项通过，相关浏览器检查合计 12 项通过；未增加 skip 或强制点击。
- 两条原审计声明字节保持不变，修前修后各 16 状态、44 断言全部匹配。Playwright 1.63.0、axe 4.14.0、Chrome 152.0.7977.30。
- 原始违规节点出现次数 48→45，恰减品种按钮 3 次、增 0。178 次 incomplete 原样保留。删除名称覆盖后，该目标不再匹配显式名称的规则前提；不能把没有列出的目标冒充为 passes。

## 人工归因与标准

- 主菜单 11 次命中来自装饰品牌字符 K/，自然语言标签“菜单”已包含在可访问名称中。依据 [W3C 标签名称说明](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html) 的 symbolic text 区分；不为迎合工具而把品牌符号塞入名称。
- 34 次隐藏焦点命中是 Base UI 的有效转焦哨兵，逐目标行为实验与真实 Tab、Shift+Tab、Escape 路径单独记录。依据 [W3C ACT 6cfa84 的哨兵正反例](https://www.w3.org/WAI/standards-guidelines/act/rules/6cfa84/)，不是只凭组件库声明判误报。
- 相关弹窗的 15 次 aria-hidden-focus incomplete 另列边界。普通键盘路径未逃出弹窗，但程序化 focus 可到达 aria-hidden 背景；未冒充 native inert，也未将全部 incomplete 判为通过。

## 工程门禁与限制

- 格式与 lint、结构及文档检查通过；typecheck 和生产 build 通过。
- 完整 test：2507 passed、4 skipped、1 failed。失败仍为未修改的 standalone.test.ts 中 Windows SIGTERM 退出码预期 0、实际 null；没有跳过或改断言。
- OpenSpec 严格校验通过。未重新声称全站、读屏或语音控制软件兼容性；Windows 截图比对未执行。
- 原始 check 仍为 failed、exit 2，receipt 仍 partial；性能未测，网络文件为适配器占位值。
- 依照仓库推送门禁，本轮保留本地提交，暂不更新远端代码或合并已有草稿 PR。完整原始证据和逐条归因交付于当前会话的输出包。
