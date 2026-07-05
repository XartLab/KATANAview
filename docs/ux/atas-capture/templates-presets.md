# Templates / Workspaces / Layouts（模板与预设体系）实现级规格

对标 ATAS 三层配置持久化体系：**Chart/SmartDOM Templates**（单模块设置存取）、**Workspaces**（整套多窗口工作区存取）、**Layouts**（工作区内的多层"工作层"快速切换，面向多标的交易）。三者概念不同但操作模式高度一致（Load/Add/Save/Delete/Rename/Export/Import 的固定动作集）。

---

## 参数表

### A. 模板层（Chart/SmartDOM Templates，来源 `dom-templates`）

| 参数名(English key) | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `template.load` | 应用选中模板到当前图表/DOM | 已存模板列表 | — | 做：核心动作，必须实现 |
| `template.reset` | 恢复图表设置到出厂默认 | — | — | 做 |
| `template.defaults` | 将某模板设为默认，此后每个新图表自动应用 | 模板 id | 无 | 做：影响新面板初始化逻辑 |
| `template.add` | 创建新模板（从当前设置生成） | 模板名称字符串 | — | 做 |
| `template.save` | 将当前设置保存进已选中模板（覆盖） | — | — | 做 |
| `template.delete` | 删除选中模板 | — | — | 做：需二次确认（防误删，文档未明确要求确认框，但 Workspace 层明确警告"删除将丢失全部关联窗口"，模板层同理标注 推断需要确认） |
| `template.rename` | 重命名选中模板 | 字符串 | — | 做 |
| `template.export` | 导出模板到本地文件/文件夹 | 文件路径选择 | — | 做：v1 导出为 JSON 文件下载（浏览器 download API），非本地文件系统路径选择器（Web 环境限制） |
| `template.import` | 从本地文件导入模板 | 文件选择 | — | 做：v1 通过文件上传 input 读取 JSON |
| `template.presets` | 官方预置的 DOM 配置示例（作为模板的一种，随装即用） | 固定预设集合（文档展示截图但未逐一命名） | — | 推断：v1 提供至少 3 套预设 DOM 配置（"精简盘口"/"完整分析盘口"/"刮头皮 DOM Trader 风格"），具体命名与参数组合为 推断，非官方逐字复刻（文档只给出示意图，未列出预设名称与参数值） |

### B. 工作区层（Workspaces，来源 `workspace-setting`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `workspace.load` | 加载选中工作区（恢复全部窗口布局与各模块设置） | 已存工作区列表 | — | 做 |
| `workspace.add` | 创建新工作区 | 名称字符串 | — | 做 |
| `workspace.save` | 保存当前工作区状态（先在文本框输入名称，再点击 Save，新增到列表） | 名称字符串 | — | 做：注意官方流程是"先命名后保存"而非"选中已有项后覆盖"，与模板层的 Save 语义（覆盖选中项）不同，需在 UI 上体现这层差异 |
| `workspace.delete` | 删除选中工作区 | — | — | 做：**必须**二次确认，文档明确警告"If you delete a workspace, all the work layers and windows saved in it will be deleted too!" |
| `workspace.rename` | 重命名选中工作区 | 字符串 | — | 做 |
| `workspace.copy` | 复制工作区 | — | — | 做 |
| `workspace.edit` | 修改工作区内容（文档描述笼统，未展开具体编辑维度） | — | — | 推断：等价于"加载后修改再 Save"的组合操作，v1 不做独立"Edit"按钮，理由：与 Load+Save 语义重叠，避免用户困惑于两套相似入口 |
| `workspace.export` | 导出工作区设置到本地文件/存储设备 | 文件路径 | — | 做：同模板层，JSON 下载 |
| `workspace.import` | 从本地文件导入工作区设置 | 文件选择 | — | 做：同模板层，文件上传 |
| `workspace.filePaths` | 各类设置在磁盘上的存储路径（仅供参考，迁移/重装时使用） | 固定路径：Chart templates=`%AppData%\ATAS\Chart\Templates`；Snapshots=`%AppData%\ATAS\Chart\Snapshots`；Workspaces=`%AppData%\ATAS\Workspaces_v3`；SmartDOM=`%AppData%\ATAS\SmartDOM\Templates`；Logs=`%AppData%\ATAS\Logs` | — | 不做：Web 应用无本地文件系统概念，此参数仅作为"迁移语义"的参考，v1 用浏览器 `localStorage`/`IndexedDB` 替代，不需要暴露路径给用户 |

### C. 布局层（Layouts，来源 `layout-settings`）

| 参数名 | ATAS语义 | 取值范围 | ATAS默认 | v1建议 |
| --- | --- | --- | --- | --- |
| `layout.addFromScratch` | 从零创建新布局（输入名称确认） | 名称字符串 | — | 做 |
| `layout.cloneLayout` | 克隆现有布局（选中已有布局→Clone Layout→输入新名称），克隆后含有与原布局完全相同的窗口集合 | 名称字符串 | — | 做 |
| `layout.load` | 激活某工作层 | 已存布局列表 | — | 做 |
| `layout.add` | 创建新工作层（Layer，非顶层 Layout，是 Layout 内部再细分的层） | 名称字符串 | — | 做：**注意**文档中 Layout 与 Layer 是两个概念嵌套关系：Layout=整套多图表工作区方案；Layer=Layout 内部的工作层，用于按标的分组窗口 |
| `layout.delete` | 删除选中工作层 | — | — | 做 |
| `layout.rename` | 重命名选中工作层 | 字符串 | — | 做 |
| `layout.clone` | 克隆工作层（含其分配的全部窗口） | — | — | 做 |
| `layout.reorder` | 调整工作层在列表中的上下顺序（Up/Down 按钮） | — | — | 做 |
| `layout.close` | 关闭设置窗口 | — | — | 做 |
| `layout.universal` | "Universal"特殊层类型：分配到此层的窗口在所有工作层下都可见 | boolean（是否为 universal 层） | — | 做：这是布局系统里一个重要的特殊分支，必须精确还原语义——"all windows assigned to this layer will be visible across all working layers" |
| `layout.selectorPanel` | 打开布局选择面板（快速切换入口，区别于完整设置窗口） | — | — | 做：作为顶部工具条的一个快捷按钮/面板，"当前激活的布局会高亮显示"（文档原话："The currently active layer is highlighted"），左键点击任意布局立即切换 |

---

## 交互枚举

1. **打开 DOM/图表设置 → Templates tab → 点击 Load** → 应用选中模板到当前面板，立即生效（无需额外确认，除非目标面板存在未保存的临时修改——文档未描述此边界情况，标注 推断：v1 若存在未保存修改则弹出"应用模板将丢弃当前未保存的更改，是否继续？"确认框）。
2. **点击 Reset** → 恢复出厂默认设置，覆盖当前全部自定义项。
3. **点击 Defaults** → 将选中模板设为"新面板自动应用"的默认值。
4. **点击 Add** → 弹出命名输入框，确认后基于当前设置创建新模板条目。
5. **点击 Save** → 将当前设置写入已选中的模板（覆盖式保存，非另存为）。
6. **点击 Delete** → （v1 推断需二次确认）删除选中模板，成功后列表移除该项。
7. **点击 Rename** → 弹出文本输入框，确认后更新模板显示名称。
8. **点击 Export** → 触发浏览器文件下载（JSON 格式，v1 实现），文件名默认对应模板名称。
9. **点击 Import** → 打开文件选择器，选中 JSON 文件后解析并新增为一个模板条目（解析失败需要有明确的错误提示，如"文件格式不兼容"）。
10. **进入 Workspaces 窗口 → 文本框输入名称 → 点击 Save** → 新建一条工作区记录（区别于 Templates 的"先选中再覆盖保存"，Workspace 是"先命名再新增保存"）。
11. **点击 Workspace 的 Delete** → **必须**弹出确认框，文案需体现官方警告原文对应含义"删除工作区将同时删除其中保存的全部工作层与窗口"。
12. **点击 Workspace 的 Copy** → 复制整个工作区（含内部全部工作层与窗口配置）为一个新条目。
13. **进入 Layouts 窗口 → 点击 Add** → 命名后创建全新（空白）布局。
14. **选中已有 Layout → 点击 Clone Layout** → 命名后创建内容完全一致的副本布局。
15. **进入某 Layout 的 Layer 管理界面 → 点击 Add** → 创建新工作层。
16. **点击某 Layer 的 Up/Down 按钮** → 调整该层在列表中的排序位置。
17. **将某窗口分配给"Universal"层** → 该窗口此后在切换任意其他工作层时都保持可见（不随层切换而隐藏）。
18. **点击顶部工具条的"Open Layout Selector Panel"按钮** → 弹出布局快速切换面板，当前激活布局高亮显示。
19. **左键点击布局选择面板中的某一项** → 立即切换到该布局，无需二次确认（区别于删除类操作）。
20. **通过 Settings 菜单 → Layouts** → 另一条到达布局管理界面的路径（与工具条按钮等效的菜单入口）。

---

## 状态模型

| 状态 | 触发条件 | 视觉要求 |
| --- | --- | --- |
| **empty** | 尚无任何已保存的模板/工作区/布局（首次使用） | 列表区域显示"暂无已保存项，点击 Add 创建第一个"引导文案 |
| **loading** | 从 localStorage/IndexedDB 读取已存列表中 | 列表区域显示 skeleton 占位行（3-5 条灰色矩形） |
| **fixture playback（默认态）** | 正常浏览/管理模板列表，本身与 kd-feed 数据无直接关联 | 若模板管理面板嵌入在带有徽章的父容器内，需保留「FIXTURE PLAYBACK」徽章可见性（不应被弹出的设置 Modal 遮挡导致徽章从可视区消失——需做 z-index/滚动锁定测试） |
| **unsaved changes** | 当前面板设置与已加载模板存在差异但未点击 Save | 模板列表中对应项旁显示"●"或"（未保存）"标记，Load 其他模板时触发确认提示 |
| **live / paper** | 预留态，与本模块无直接关联 | 不实现 |
| **disconnected** | 与本模块无直接关联（纯本地配置管理，不依赖 kd-feed 连接状态） | 不适用——模板管理应在断连状态下依然可正常操作（这是一个重要的产品判断：配置管理不应因数据源异常而被锁定） |
| **locked trading** | 与本模块无直接关联 | 不适用 |
| **replay** | 与本模块无直接关联 | 不适用 |
| **import error** | 导入文件解析失败 | 显示明确错误 Toast/Modal，不静默失败，不写入损坏数据到列表 |
| **delete confirmation pending** | 用户点击 Delete 后、确认前 | 显示确认 Modal，含目标名称与"此操作不可撤销"提示，Modal 内有明确"取消"/"确认删除"两个按钮 |

---

## 验收标准

1. Templates/Workspaces/Layouts 三层的 Load 操作必须在 ≤ 300ms 内完成设置应用（从点击到目标面板重新渲染完成），用 Performance mark 断点验证。
2. Delete 操作 100% 必须先展示确认 Modal，无法通过任何路径（如双击、快捷键）跳过确认直接删除，E2E 测试覆盖 Templates/Workspaces/Layouts 三层各自的 Delete 入口。
3. Workspace 删除确认 Modal 的文案必须包含"工作层"与"窗口"两个关键词的中文对应表述（对齐官方警告原文的信息完整度），用文本内容断言验证。
4. Export 生成的 JSON 文件必须能够被同一系统的 Import 无损还原：构造一个含至少 5 个自定义参数的模板，导出后清空该模板再导入，验证还原后的参数值与导出前逐项相等（5 个参数全部核对，不允许部分丢失）。
5. Import 一个格式错误的文件（如非 JSON 文本文件）必须触发明确错误提示，且不得在模板列表中新增任何条目（列表长度前后一致），不允许静默吞掉错误。
6. "Universal"工作层的窗口在切换任意其他 3 个不同工作层时必须保持可见且状态不重置（构造 3 个普通层 + 1 个 universal 层，依次切换 4 次，验证 universal 层窗口的内部状态——如某输入框的值——始终保持不变）。
7. 模板 Rename 后，若该模板当前正被设为"Defaults"，重命名不应导致"默认模板"关联丢失（构造场景：设为默认→重命名→新建一个空白面板→验证仍自动应用该模板的设置）。
8. Layout 的 Clone 操作后，克隆出的新布局必须与原布局的窗口集合完全一致（数量、类型、各窗口内部设置），但两者必须是完全独立的副本（修改克隆后的布局不影响原布局，反之亦然），构造修改测试验证隔离性。
9. 布局选择面板中，当前激活项的高亮视觉必须与非激活项有可辨识差异（对比度 ΔE ≥ 20，或有明确的边框/背景色区分），用 `preview_inspect` 断言两种状态下的 computed style 差异。
10. 未保存修改状态下尝试 Load 其他模板，必须触发确认提示；确认后继续加载，取消后保持当前未保存状态不丢失（E2E 测试两条分支路径）。
11. 断连（disconnected）状态下，模板/工作区/布局的全部管理操作（Load/Save/Delete/Rename/Export/Import）必须依然可正常执行，不受数据源连接状态影响（构造模拟断连场景后执行完整 CRUD 流程验证）。
12. 三层级列表在浏览器 reload 后必须从持久化存储完整恢复（不丢失任何已创建条目），构造"创建 3 个模板+2 个工作区+2 个布局→reload→逐一核对存在性"的回归测试。

---

## 文档出处

- `https://help.atas.net/en/support/solutions/articles/72000602639-working-with-the-smartdom-templates` — 提供 Templates tab 的 9 个操作完整枚举（Load/Reset/Defaults/Add/Save/Delete/Rename/Export/Import）与官方预置 DOM 配置示例的存在性说明（截图形式，未逐一命名）。
- `https://help.atas.net/en/support/solutions/articles/72000602516-workspace-setting` — 提供 Workspace 层 9 个操作（Load/Add/Save/Delete/Rename/Copy/Edit/Export/Import）、"先命名后保存"的具体流程原文、删除工作区的官方警告原文、5 类配置在磁盘上的完整存储路径（Chart templates/Snapshots/Workspaces/SmartDOM/Logs）。
- `https://help.atas.net/en/support/solutions/articles/72000602557-layout-settings` — 提供 Layout 层的创建方式（从零 Add / Clone Layout 克隆）、访问路径（Home→Layouts 菜单 / 工具条按钮）、Layer 管理界面的 8 个操作（Load/Add/Delete/Rename/Clone/Up/Down/Close）、"Universal"特殊层类型的完整语义原文、当前激活布局的高亮规则。

---

## 文档没有的(需用户手感样本)

- 官方预置 DOM 模板的具体名称与参数组合（文档只给出示意截图，未逐一列出预设名和数值），v1 的 3 套预设为产品团队自行设计，非逐字复刻 ATAS 官方预设。
- 各类确认 Modal 的具体文案措辞、按钮颜色、是否有"不再提醒"选项。
- Import 解析失败时的具体错误分类（文件格式错误 vs 参数值超出范围 vs 版本不兼容）——文档未提及导入校验的颗粒度。
- Workspace/Layout/Template 三层级切换时的过渡动画（是否有加载进度条、切换时长）。
- "未保存修改"标记的具体视觉形式（圆点/文字/图标）——本规格中的"●"仅为占位建议，非官方复刻。
- 布局选择面板的具体尺寸、弹出位置（下拉 vs 侧边抽屉 vs 悬浮 Popover）。
