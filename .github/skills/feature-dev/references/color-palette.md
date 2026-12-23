# Sage 配色与主题变量

以[设计规范](../../../../DESIGN.md)、[全局样式](../../../../src/renderer/src/styles/global.css)和[外观设置](../../../../src/renderer/src/appearance.ts)为准。浅色和深色主题共用以下变量，实际值随主题、窗口配色和强调色变化。

| 用途 | CSS 变量 |
| --- | --- |
| 窗口与内容 | `--ui-shell`、`--ui-bg-page`、`--ui-surface-card`、`--ui-surface-card-soft` |
| 标题、正文、辅助信息 | `--ui-color-primary`、`--ui-color-body`、`--ui-color-muted` |
| 强调与选中 | `--ui-color-accent`、`--ui-surface-accent` |
| 分隔线和控件边界 | `--ui-border`、`--ui-border-strong` |
| 表单边框和聚焦色 | `--ui-field-border`、`--ui-field-border-focus` |
| 成功、警告和失败 | `--ui-color-success`、`--ui-color-warning`、`--ui-color-danger` |
| 浮层阴影 | `--ui-shadow-lg` |

复用[表单组件](../../../../src/renderer/src/components/FormField.tsx)和[下拉选择器](../../../../src/renderer/src/components/CustomSelect.tsx)自带的聚焦样式，避免叠加描边。列表的悬停、选中和键盘焦点应能区分，当前项同时提供语义状态。
