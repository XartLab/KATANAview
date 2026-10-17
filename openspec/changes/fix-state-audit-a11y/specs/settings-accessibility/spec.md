## ADDED Requirements

### Requirement: 设置开关有可访问名称
系统 SHALL 为列与工具条勾选提供包含可见对象名称的可访问名称。

#### Scenario: 打开智能磁带设置
- **WHEN** 用户打开设置并隐藏、恢复强度列
- **THEN** 11 个勾选均有名称，强度列保持可操作，关闭后焦点回到原入口

### Requirement: 普通表面的辅助文字对比度
系统 SHALL 在 Console 的 bg-000 至 bg-400 与 bg-400 叠 3% 白底上，使辅助文字 token 对比度至少 5:1；快捷键 SHALL 使用文字 token。

#### Scenario: 浮层和数字输入中的小字
- **WHEN** 用户打开设置并滚动到列选项
- **THEN** 标题、提示、单位与快捷键不再出现上一轮确认的低对比度组合
