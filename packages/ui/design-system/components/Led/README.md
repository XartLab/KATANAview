# Led

状态灯：8 见方的圆点，五个状态与四个联动组颜色；小灯、空心灯、旁边没有文字的熄灭灯是三种形态。

## Provide

label（读屏读的话，必填）；state 或 group 二选一决定颜色；hollow、bare、small 改形态。

## Use

连接状态、告警、联动组标记。状态只靠颜色说不清时旁边要有字。

## States

- off 暗灰；on 橙色带发光；ok 绿；warn 琥珀；danger 红。
- 联动组 A 到 D 各用自己的颜色；空心灯画 1px 边；bare 的熄灯画一圈环。

## Don't

- 不要省 label。
- 不要用灯色单独表达涨跌：涨跌用 ChangeText、PnlText。
