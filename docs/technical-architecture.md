# Sage 技术架构

[文档导航](README.md) · [权限边界](agent-permissions.md) · [可靠性与恢复](system-reliability.md)

适用 `dev`，2026-12-23 核对。Sage 是本地优先的 Electron 桌面应用。主进程管理模型、文件、审批和持久化。渲染进程维护界面与交互状态，通过预加载脚本调用主进程。

## 进程与模块

```mermaid
flowchart TD
  UI["React 界面"] <-->|"electronAPI"| Bridge["Preload"]
  Bridge <-->|"IPC"| Main["Electron 主进程"]
  Main --> Chat["会话与请求路由"]
  Main --> Tasks["任务队列与定时计划"]
  Main --> Storage["会话、配置与备份"]
  Chat --> Docs["附件解析与知识库检索"]
  Chat --> Project["项目 Agent 与检查点"]
  Chat --> Models["Ollama 或在线模型"]
  Project --> Models
  Tasks --> Models
  Project --> Tools["工具执行、审批与回执"]
  Tasks --> Tools
  Chat --> Tools
  Storage --> SQLite["SQLite"]
  Storage --> Files["JSON 与本机文件"]
  Docs --> DB["LanceDB"]
```

| 入口 | 主要职责 |
| --- | --- |
| [App.tsx](../src/renderer/src/App.tsx) | 加载会话、管理输入与流式回复、切换项目和主视图 |
| [预加载脚本](../src/preload/index.ts) | 暴露 `window.electronAPI`，封装 IPC 调用与事件订阅 |
| [主进程入口](../src/main/index.ts) | 窗口、生命周期、聊天请求、模型与工具调度、本机 Agent 服务 |
| [请求路由](../src/main/routing.ts)与[模型调用](../src/main/agent.ts) | 决定是否使用工具、技能、资料或高级模型，处理模型响应 |
| [项目执行](../src/main/projectAgent.ts) | 组织项目读取、编辑、命令、验证和恢复 |
| [任务宿主](../src/main/taskRunner.ts) | 管理任务队列、持久化、执行与状态通知 |

主窗口开启 `contextIsolation`，关闭 `nodeIntegration`，其 `sandbox` 设置为 `false`。项目命令隔离和 HTML 静态预览有各自的执行边界，详见[操作审批与文件访问](agent-permissions.md)。

## 一次对话如何执行

1. 输入区提交会话 ID、当前问题、附件和选择项。主进程从会话元数据取得项目、知识库与智能体信息，确定工作目录、记忆和工具范围。
2. 主进程用 `chatRequests` 按会话 ID 登记控制器和接收事件的窗口。不同会话可以并发生成，同一会话已有请求时拒绝重复启动。停止操作按会话取消，应用退出时处理全部活动请求。
3. [历史整理](../src/shared/chatContext.ts)在默认 24,000 字符预算内保留最多 6 条近期消息，并从更早的问题中摘录最多 8 条。当前问题、系统指令与工具交换另行处理。历史截取不改写数据库中的原始消息。
4. 主进程先处理恢复命令、仅重试回答、MCP 等专用请求，再根据项目、附件、知识库、技能和工具意图选择执行路径。文本增量、工具调用、结果、模型信息和结束事件返回对应会话。
5. 渲染进程在生成期间定期保存已有内容，结束后保存最终状态。支持的回复可查看当次上下文、历史版本和引用快照。仅重试回答时关闭工具，避免再次执行先前操作。

### 模型选择与执行路径

[模型设置](../src/renderer/src/components/ModelSettings.tsx)和聊天框的模型切换会同时更新 `chat`、`agent`、`rag` 三项。运行时保留三个字段，用来区分调用场景。知识库向量模型由[检索设置](../src/renderer/src/components/RetrievalSettings.tsx)单独管理。微信通道也可指定自己的聊天模型。

| 场景 | 主进程行为 |
| --- | --- |
| 普通聊天 | 使用聊天上下文。命中工具或复杂任务路由时，可改用 Agent 路径。 |
| 普通文档附件 | 本机解析并选取文字，交给聊天模型。也选中知识库时可补充检索片段。 |
| 知识库问答 | 通常走 `rag` 路径。显式选择知识库且带图片时使用聊天模型并检查视觉能力。无结果时按策略提示或回退。 |
| 项目会话 | 在已授权目录内执行项目流程，附件和绑定资料作为参考，文件操作受项目权限约束。 |
| 后台任务 | 由独立工作流推进，保留任务状态、执行回执及成果验收记录。 |

## 附件、知识库与引用

[普通附件](../src/main/rag.ts)在本机提取文字，按问题关键词或采样选取片段，附件合计使用 48,000 字符预算。文件解析不要求安装向量模型。在线回答会把选取的内容发送到相应模型服务。

知识库面向长期复用，读写分为三个阶段。

1. [元数据仓库](../src/main/ragRepository.ts)记录来源、文件副本、哈希、处理状态和索引版本。[入库流程](../src/main/ragIndexer.ts)负责解析、切片与批量写入。重新添加更新后的源文件可以更新副本，重新索引只处理已保存的副本。
2. [索引存储](../src/main/ragStore.ts)使用 LanceDB。默认建立关键词索引，可选[嵌入服务](../src/main/ragEmbeddings.ts)。嵌入失败时回退关键词索引。重建先写新一代索引，成功后切换活动版本，失败时保留旧版。
3. [检索器](../src/main/ragRetriever.ts)按当前有效索引分组。向量配置匹配且查询成功时，向量相似度占 70%，关键词分数占 30%。不匹配、离线或向量查询无命中时读取文本进行关键词检索，随后排序和去重。

[引用面板](../src/renderer/src/components/EvidencePanel.tsx)展示回答时保存的片段与版本。定位原文件看到的是磁盘当前内容，可能与快照不同。

## 工具、项目与任务

[执行内核](../src/main/runtime/agentRuntime.ts)处理参数校验、授权、缓存、重复请求、调用预算和回执。不同操作的去重规则不同。项目读取可以复用结果，写入和重复失败的操作可能被直接跳过。需审批的请求由主进程与界面协调，普通操作和任务中心分别设置审批方式。

项目执行使用[变更记录](../src/main/runtime/codeChanges.ts)、[验证计划](../src/main/runtime/projectVerification.ts)和[检查点](../src/main/runtime/projectCheckpoint.ts)。恢复时核对原有结果、权限和文件版本。工作树按会话隔离，直接编辑同一主目录的会话共享磁盘变更。

[定时计划](../src/main/runtime/automation.ts)按本机时间触发任务。[调度器](../src/main/runtime/taskScheduler.ts)控制并发，[任务工作流](../src/main/runtime/taskWorkflow.ts)记录阶段、待执行操作和结果。任务中断后的处理见[任务执行流程](general-task-engine.md)。[资料空间](../src/main/runtime/outputs.ts)汇总任务、项目差异、图片及工具确认的文件。

## 本机存储与外部服务

[数据位置](../src/main/runtime/dataLocation.ts)默认指向 Electron `userData` 下的 `ai-agent` 目录。选择新位置并完成迁移后，以新目录为准。通过「设置 → 数据与存储」查看实际位置。

| 数据 | 实现与位置 |
| --- | --- |
| 会话、消息与项目检查点 | [SQLite 会话库](../src/main/database/conversations.ts)使用 `conversations.sqlite`，会话搜索使用 [FTS5](../src/main/database/search.ts) |
| 当前会话、模型配置、智能体 | [存储模块](../src/main/storage.ts)管理 `active.json`、`settings.json`、`agents.json` 等文件 |
| 知识库 | `rag/knowledge-bases.json`、`rag/documents.json`、`rag/files/` 和 `rag/vectors/` |
| 后台任务 | [任务宿主](../src/main/taskRunner.ts)在业务数据目录的 `tasks.json` 保存任务及其工作流状态 |
| 定时计划和 MCP 配置 | 保存在应用配置目录，与可迁移的业务数据分开 |

模型调用、嵌入服务和联网工具各自决定哪些内容离开本机。使用本地聊天模型时也要检查向量服务和工具配置。[OpenClaw 接口](openclaw-sage-agent.md)只监听本机回环地址，使用独立的令牌和工具范围。备份、凭据与诊断的具体保护范围见[系统可靠性](system-reliability.md)。
