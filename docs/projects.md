# 项目总览

整理于 2026-12-14。来源：账号 2233admin、组织 XartLab 及相关账号下能访问的仓库清单（GitHub 接口返回被截断，只覆盖最近推送的约 200 个）与已有的项目记录。「说明」只写核对过的；没核对的标「未核对」。

## 一、主线：KATANA

| 仓库 | 可见性 | 说明 |
| --- | --- | --- |
| XartLab/KATANAview | 私有 | 前端工作台（KatanaConsole）：图表、面板、本机服务、A 股功能 |
| XartLab/KatanaUI | 公开 | 通用组件库（@katana-ui/*）与文档站 |
| 2233admin/k-atana | 私有 | 量化交易项目主仓，票与总体方向 |
| XartLab/KatanaViewChart | 私有 | 图表相关，未核对是否仍在用 |
| XartLab/katana-icons | 公开 | 自己的图标库 |
| 2233admin/katana-shared、katana-lab | 私有 | 未核对 |
| XartLab/style-assets | 私有 | 样式素材，未核对 |
| 2233admin/KATANAview | 私有 | 旧位置，现行仓库是 XartLab/KATANAview |

## 二、工具与流程（自己的）

| 仓库 | 说明 |
| --- | --- |
| XartLab/Agentskills、Nightshift | 技能库与软件工厂（夜班） |
| XartLab/automerge-Agent | 合并队列机器人，源自 KATANAview 的 CI 痛点 |
| XartLab/design-pipeline | 设计与影片的 agent 技能 |
| 2233admin/pixelgate | 视觉回归门禁 |
| XartLab/foreman | 白铃（飞书助手） |
| XartLab/meerkat | Meerkat 管理面板与守卫 |
| XartLab/code-intel-pipeline | 代码情报管线，仍在用 |
| Eridanus117/pstack-omp、2233admin/pstack-omp | 日常主流程 pstack 的 OMP 版（一份私有、一份 fork） |
| 2233admin/omp-config、claude-dotfiles | 个人配置，私有 |
| 2233admin/animatic、dont-reinvent-the-wheel | 独立技能 |
| XartLab/dream-harness | 未核对 |

## 三、研究

| 仓库 | 说明 |
| --- | --- |
| XartLab/Grasp、Praxis | 把握机制（Grasping Framework）研究 |
| 2233admin/grill-to-be | 把握机制的试验场 |
| 2233admin/hist-mat | 历史唯物相关研究仓库 |
| 2233admin/pizzi-zimu-architecture | PzQuant 产品调研 |
| 2233admin/Predictive_History | 未核对 |

## 四、数据、交易与 A 股

2233admin/utahub（交易所连接）、TDXCLI-rs、qmtcli、tradinghot、hot-crawler、Auto-Quant-V3、a-share-research-skill、crypto-market-research-skill、cninfo-reports-cli、openalice-data、market-time。除 utahub 与 tradinghot 外，其余未核对内容。

## 五、其他自己的小仓库

2233admin/2233admin（主页）、dsh-Go 相关（鲸娘）、seedcontrol（AI 视频画布）、glyph-arts、kuku-shell、obsidian-llm-wiki、li-daxiao-skill、skillgate、skill-freeze、persona-guard、dreamtime、cli2skill 等。多是 11-30 一次性推送的技能或小工具，未核对。

## 六、参考用的 fork

清单里大半是 fork（OpenAlice、newsnow、degenview、langgraph、llama.cpp、worktrunk、repomix、ChartGPU、finos-workspace、ducklake、pgrust 等），只用来读思路，不在这里改。不逐个列。

## 七、归档候选（待你定，没动）

最后推送在 2026-10-22 的一批私有仓库，名字像一次性生成的：agx-a2-20260819-control、agx-a2-20260819-contracts、agent-control-issue39-9dc74026、agent-contracts-issue39-9dc74026、stanza-public-clean、chainmiku-content-hub、game-agent、geo-xi、IonTerminal、PageIndex。另有已归档的 ShinkaEvolve-fork。

## 统一规范（各仓库照这个）

通用的仓库与分支规范放在组织的 [XartLab/.github 的 docs/repo-standard.md](https://github.com/XartLab/.github/blob/main/docs/repo-standard.md)，依据 GitHub 官方的仓库最佳实践与 Rulesets 文档。核对用 `tools/repo-audit.sh owner/repo ...`。本仓库另有：

1. **门禁以本机为准**，PR 贴本机门禁回执，见 [本地 CI](contributing/local-ci.md)。
2. **提交**：中文，`feat:`/`fix:`/`docs:`/`chore:` 前缀，DCO 签名，AI 署名行与 Claude Code 脚注。
3. **一票一个 worktree**；积压按批合（`pnpm merge:batch`），不靠限制 PR 数。
4. **决定写进文档**：用户定的写进 `docs/decisions.md`，工具做出来的折回各自的工具仓库。

## 2026-12-14 审计结果与待办

| 仓库 | 合并后删分支 | 仅 squash | CODEOWNERS | 密钥扫描 | 分支数 | 开着的 PR |
| --- | --- | --- | --- | --- | --- | --- |
| KATANAview | 是 | 否 | 是 | 未知 | 204 | 88 |
| KatanaUI | 否 | 否 | 是（#459） | 关 | 71 | 3 |

要在 GitHub 设置页点的（这个会话改不了仓库设置）：KatanaUI 打开「合并后自动删分支」；两个仓库只留 squash 合并；KatanaUI 是公开仓库，免费就能开密钥扫描、推送保护、Dependabot 安全更新，并可对 `main` 设 Ruleset（必须经 PR、禁止强推与删除）。私有的 KATANAview 设 Ruleset 要付费套餐，维持靠发现。
