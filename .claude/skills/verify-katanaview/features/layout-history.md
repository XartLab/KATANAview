# 布局撤销与恢复默认

改了格子和面板之后，用户可以一步步撤回、再重做，也可以把整个工作区换回新建时的样子（#2278）。
撤的只是布局：格子、分割、面板放在哪、哪几个叠成页签。面板自己的设置照旧（拆分以后改的设置不会被撤掉；已经关掉的面板撤回来时带着关之前的设置）。

## Sub-features

- `layout-undo` 撤销上一步布局改动：关格子、关面板、拆分 / 合并 / 换位格子、拖放、加面板、换面板、套多图预设、恢复默认布局都算一步；最大化、切页签、换焦点不算。
- `layout-redo` 重做刚撤掉的那一步。
- `layout-reset` 恢复默认布局：确认框，换回首屏默认或建它的那份模板；之后也能撤销。
- `layout-key-focus` 快捷键看焦点：焦点在图表（含图表工具条）、输入框、菜单、对话框里时，Ctrl+Z 交给它们自己，不撤布局。

## How to get to it (user POV)

- 键盘：Ctrl+Z 撤销，Ctrl+Y 或 Ctrl+Shift+Z 重做（焦点不在图表、输入框、菜单、对话框里）。
- 工作区标签右键：「撤销布局」「重做布局」「恢复默认布局…」。没有可撤的时候「撤销布局」置灰。
- 主菜单的「工作区」里同样三项。

## Driving it with agent-browser

前置：在工作台里，默认工作区（四格）。各步之后数格子：`$AB eval "document.querySelectorAll('.kc-pane').length"`。

- **关一格再撤销。** 给第三格的面板菜单挂标记再点：`$AB eval "(()=>{document.querySelectorAll('.kc-pane')[2].querySelector('button[aria-label=\"面板菜单\"]').setAttribute('data-vm','1');return 1})()"`，`$AB click "[data-vm]"`，`$AB find role menuitem click --name "关闭"`。格子 4 → 3。
  `$AB eval "(()=>{document.activeElement.blur();return 1})()"`，`$AB press Control+z`：回到 4，`品种详情（窗格 3）` 回来。
- **重做。** `$AB press Control+y`：又是 3；再 `Control+z` 回 4。
- **焦点在图表工具条上。** 先 Ctrl+Y 回到 3 格，`$AB eval "(()=>{[...document.querySelectorAll('.kc-pane')[0].querySelectorAll('button')].find(e=>e.textContent.trim()==='5m').focus();return 1})()"`，`$AB press Control+z`：仍是 3 格（没撤布局）。blur 以后再按，才回 4。
- **右键菜单。** 工作区标签不吃 agent-browser 的右键，派发事件：`$AB eval "(()=>{const a=document.querySelector('nav[aria-label=工作区] a');const r=a.getBoundingClientRect();a.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:r.x+5,clientY:r.y+5}));return 1})()"`。
  菜单（2026-11-24，main `66470aa`）：重命名标签 | 关闭 | 克隆 | 存为模板… | 撤销布局 | 重做布局 | 恢复默认布局… | 市场。
- **恢复默认布局。** 先关掉一格（3 格），右键菜单 `$AB find role menuitem click --name "恢复默认布局"`：确认框标题「恢复默认布局」，按钮「取消」「恢复默认布局」。点确认框里的「恢复默认布局」：回到 4 格；Ctrl+Z 回到 3 格，Ctrl+Y 又是 4 格。
- **证据。** `$AB screenshot ./$VERIFY_OUT/layout-01-after-undo.png`。

## Gotchas

- 第一次进工作台、第一次右键工作区标签时会弹「工作区教程」（3 步），盖住确认框；先 `$AB find role button click --name "跳过"`。
- 确认框和菜单里都有一个叫「恢复默认布局」的东西：`find role button --name "恢复默认布局"` 可能点到别处，给确认框里的那个钮挂标记再点。
- 关面板会重建整格，挂在旧元素上的 `data-v…` 标记跟着没了；每次点之前重新挂，不然点空了还以为关上了（2026-11-24 走查踩过一次：格子数没变）。
- `$AB eval` 是同一个页面里的 REPL，顶层 `const` 第二次声明会报错、整句不执行；包成 `(()=>{…})()`。
- 撤销历史只在内存里，刷新页面就没了；空白新建的、旧存档里的工作区不知道来源，「恢复默认布局」置灰。
