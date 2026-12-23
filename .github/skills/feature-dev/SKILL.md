---
name: feature-dev
description: "开发新功能时确保逻辑一致、配色统一。Use when: adding new features, creating new components, adding new pages, implementing new IPC channels, extending the UI. 确保新代码遵循现有架构模式和视觉风格。"
argument-hint: "描述要开发的新功能"
---

# 新功能开发 — 一致性保障流程

开发新功能时，必须参考现有功能的实现模式，确保逻辑通顺、页面配色与风格一致。

## When to Use

- 新增 React 组件或页面
- 新增 IPC 通道和主进程处理逻辑
- 扩展已有功能模块
- 添加新的 CSS 样式

## Procedure

### 第一步：探索现有功能

在动手写代码之前，先理解相关的现有实现：

1. **找到最相似的现有功能**：在 `src/renderer/src/components/` 中找到与新功能最接近的组件，通读其完整实现
2. **理解数据流**：从 renderer → preload → main 跟踪完整的调用链路
3. **检查类型定义**：阅读 `src/renderer/src/types/conversation.ts` 和 `src/preload/index.ts` 中的类型
4. **查看样式模式**：阅读相似组件的 `.module.css` 文件，记录它使用的颜色和布局模式

### 第二步　复用组件

先查阅[协作约定](../../../AGENTS.md)和[设计规范](../../../DESIGN.md)，再检查[共享组件](../../../src/renderer/src/components)。新增通用能力时，先评估能否扩展现有组件。沿用同类组件的 Props、状态和事件命名，按实际需要使用 React hooks。

### 第三步　选择主题变量

参考[配色规范](references/color-palette.md)。通过语义变量适配浅色、深色、窗口配色与用户强调色。状态同时提供文字或图标，保留清晰的键盘焦点。

### 第四步　布局与交互

1. 使用与组件同名的 CSS Module，沿用相邻组件的尺寸和间距。根据内容宽度选择 Flex 或 Grid，检查长文本和窄内容区。
2. 独立输入框使用 FormInput、FormNumberInput、FormTextarea。下拉使用 CustomSelect 或 FormSelect。保留单层 1px 边框，聚焦时调整该边框颜色和底色。
3. 使用原生按钮和链接，图标按钮要有可访问名称。弹窗使用原生 dialog 或公共确认组件，检查初始焦点、Esc 关闭和焦点恢复。
4. 区分加载、空数据、失败和成功。提交失败时保留输入和重试入口。动效遵守减少动画设置。

### 第五步：遵循 IPC 通信模式

新增后端交互时：

1. **频道命名**：`"namespace:action"` 格式，如 `"chat:send"`、`"kb:list"`
2. **主进程注册**（参考 [IPC 模块](../../../src/main/ipc)和[主进程入口](../../../src/main/index.ts)）：

```typescript
ipcMain.handle("namespace:action", async (event, params) => {
  // 实现
});
```

3. **Preload 暴露**（`src/preload/index.ts`）：

```typescript
// 在 api 对象中，按命名空间分组
namespace: {
  action: (params) => ipcRenderer.invoke("namespace:action", params),
  onEvent: (callback) => {
    const handler = (_, data) => callback(data)
    ipcRenderer.on("namespace:event", handler)
    return () => ipcRenderer.removeListener("namespace:event", handler)
  }
}
```

4. **流式输出模式**：`invoke` 发起 → `on` 接收 token → `on` 接收 done/error

### 第六步：命名规范

| 类别       | 约定                  | 示例                       |
| ---------- | --------------------- | -------------------------- |
| 组件文件   | PascalCase.tsx        | `KnowledgeBase.tsx`        |
| 样式文件   | PascalCase.module.css | `KnowledgeBase.module.css` |
| 类型文件   | camelCase.ts          | `conversation.ts`          |
| 工具文件   | camelCase.ts          | `fileTools.ts`             |
| CSS 类名   | camelCase             | `.scrollArea`              |
| 事件处理   | handle + 动作         | `handleSend`               |
| 回调 Props | on + 动作             | `onCopyMessage`            |
| 布尔状态   | is + 形容词           | `isLoading`                |
| Ref 变量   | 名词 + Ref            | `scrollRef`                |
| 工厂函数   | create + 实体         | `createConversation`       |
| IPC 频道   | 命名空间:动作         | `"storage:save"`           |

### 第七步：验证清单

功能开发完成后，逐项检查：

- [ ] 复用了适用的共享组件和表单样式
- [ ] 使用语义变量，在浅色、深色、1000 × 600 及窄内容区检查交互、焦点与主操作
- [ ] CSS 类名使用 camelCase
- [ ] 间距/圆角/字号在标准尺度范围内
- [ ] IPC 频道遵循 `namespace:action` 命名
- [ ] Preload 层正确暴露了新 API 并有类型
- [ ] 订阅在组件卸载时清理，异步失败保留输入和重试入口
- [ ] 新类型/接口导出并在 renderer 和 main 之间保持一致
- [ ] 没有硬编码的 magic numbers，间距和颜色可追溯
