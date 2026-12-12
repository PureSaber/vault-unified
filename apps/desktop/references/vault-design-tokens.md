# Vault Unified桌面设计令牌

颜色、字体、间距和主题值由桌面端样式定义。

## 当前实现入口

| 内容 | 维护位置 |
| --- | --- |
| 样式加载与首次绘制主题 | [src/main.tsx](../src/main.tsx) |
| 浅色、深色主题与共享令牌 | [src/tokens.css](../src/tokens.css) |
| 基础组件与历史样式 | [src/styles.css](../src/styles.css) |
| 当前布局与组件覆盖 | [src/refresh.css](../src/refresh.css) |
| 用户文案与术语 | [用语约定](../../../docs/ux-terminology.md) |

main.tsx依次加载styles.css、tokens.css、refresh.css。令牌有重复声明时，要结合选择器与级联顺序判断最终值，不能只读取styles.css开头的历史配色。

## 主题和视觉约定

- 保留浅色、深色和跟随系统三种选择；沿用当前`vault_theme`偏好及`data-theme`选择方式。
- 背景、表面和文字复用`--color-bg`、`--color-surface*`、`--color-text*`等当前令牌；动作和反馈复用现有accent、focus、success、warning、error语义。
- 复用现有`--space-*`、`--radius-*`和字体变量。新增值先核对tokens.css与组件实际使用处，避免建立平行命名。
- 采用当前列表/详情工作区和响应式导航。查看、揭示、复制与编辑的边界依照实际组件和测试，不因视觉调整改变保存、取消或锁定行为。
- 保留可见键盘焦点和减少动态效果偏好；在修改涉及的主题与窗口宽度下检查可读性和交互。

## 检查改动的界面

在受影响的主题和最窄支持窗口下，用键盘走一遍改动的操作。检查列表选中行和详情是否对应，弹层与背景是否分明，焦点和次要文字是否清晰。对比主操作、删除、等待和禁用状态，核对操作后显示的[结果反馈](../../../docs/product-information-architecture.md#operation-feedback)。

## 更新方式

在同一项目变更中更新样式、相关测试和必要说明。具体检查要求见[CONTRIBUTING.md](../../../CONTRIBUTING.md)，UI试用使用生成数据与隔离环境。历史设计记录描述其对应版本，当前实现入口决定本次修改的起点。
