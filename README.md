# Sage

基于 **Electron + React + LangChain + Ollama** 构建的本地桌面 AI 助手，支持本地模型与在线模型混用、智能工具调用、持久化知识库 RAG（向量引擎由 **LanceDB** 驱动）、自定义 Skills 等功能。业务数据保存在本机；使用本地模型可在满足本地依赖后离线运行，在线模型与联网工具需要访问对应外部服务。

---

## 功能一览

### 对话工作区

- 在普通对话或项目对话右上角打开「工作区」。拖动侧栏和工作区的分隔线调整宽度，也可以聚焦分隔线后按左右方向键。双击重置，窄窗口下工作区覆盖在对话上方。
- 常规请求保留最多 6 条近期消息，从更早的消息里摘录最多 8 个问题。历史文字预算为 24,000 个字符，原始聊天记录保留。该预算不包括当前输入、图片、系统提示或工具结果。
- 已启用的个人偏好和项目约定会随对话使用。项目设置按项目 ID 和目录隔离。项目绑定的知识库每次提问最多引用 4 段资料。使用在线模型时，启用的记忆和命中的资料会发给模型服务商。

### 代码项目

- 在侧栏「项目」旁点击「＋」选择本地目录。在工作区浏览项目内的 UTF-8 文本文件（上限 2 MiB）。HTML 提供隔离的静态预览和源码切换，脚本与外部资源不运行，修改后可点击刷新。
- 项目 Agent 按请求选择工具，支持原生工具调用和文本命令。文件访问受目录授权约束。终端命令有实际副作用，请核对命令及当前权限设置。
- 「文件变更」按回复汇总本次对话的改动，可查看增删行、逐行差异和当前文件。撤销前会检查后续改动，撤销新建文件需要删除权限。旧聊天不会补造改动数据。
- 普通和项目对话在同一回复里遇到第三次完全相同的模型工具请求时会停止。请先核对已执行的步骤，再决定是否继续。

### 后台任务、定时任务与成果

- 「任务中心」最多同时执行 2 个任务。暂停请求会在安全节点生效，随后释放名额。退出时保存任务进度，下次启动在「需处理」中手动继续。写入结果不确定时不会自动重放。
- 「定时任务」支持按本机时间每小时、每天或每周执行。任务沿用执行时的 Agent 模型和任务权限。执行需要客户端运行，可最小化到托盘。超过 90 秒的错过时段不补跑，上一次仍在进行或等待处理时跳过。暂停或删除计划不影响已经启动的任务。
- 「更多 → 成果中心」按来源更新时间汇总任务正文、生成图片、项目变更和工具确认的输出文件。可搜索、筛选、预览、定位来源或打开目录。文本和 PDF 正文预览最多读取 10 MiB，显示前 10 万字符。文件预览读取当前磁盘内容，项目差异读取当次快照。

### 插件中心

在「更多 → 插件中心 → MCP 服务」连接可信的本机 Streamable HTTP 服务。地址示例为 `http://127.0.0.1:3000/mcp`。仅接受显式回环 IP 和端口，不支持凭据、查询参数、重定向或分页工具列表。每个服务支持 1–40 个工具。

在无附件和知识库的普通对话输入 `/mcp docs 查询指定资料`，其中 `docs` 替换成服务名。需要支持工具调用的 OpenAI 兼容 Agent 模型。该轮使用独立上下文，模型会收到请求、工具定义和结果。每次调用都要确认服务和参数。外部工具可产生项目以外的副作用，无法用项目变更卡撤销。计划和 MCP 服务配置仅保存在本机，不随应用备份迁移。

工作区、MCP、调度与成果回归检查可运行 `npm run test:workbench`，项目执行回归检查可运行 `node --test scripts/test-project-agent.mjs`。

代码改动与撤销回归检查：`npm run test:changes`。

### 智能模型路由

根据问题类型自动选择处理方式，无需手动切换：

| 场景       | 触发条件               | 处理模式   |
| ---------- | ---------------------- | ---------- |
| 普通对话   | 日常闲聊、简单问答     | Chat 模型  |
| 复杂任务   | 代码、分析、长文本     | Agent 模型 |
| 工具调用   | 文件操作、天气、搜索等 | Agent 模型 |
| 文档问答   | 上传文件后提问         | RAG 模式   |
| 知识库问答 | 勾选知识库后提问       | RAG 模式   |

### Agent 工具调用

文件工具默认只能访问应用成果目录。访问其他目录前，请在“设置 → 工具权限 → 工作区授权”中选择目录；新授权默认只读，可分别开启写入和删除。修改现有文件前会展示预览并保留恢复备份，已有目标目录不会被递归删除后覆盖。具体边界见 [工具权限与文件保护](docs/agent-permissions.md)。

| 分类     | 工具                                         |
| -------- | -------------------------------------------- |
| 文件系统 | 读文件、写文件、删除文件、列出目录、搜索文件 |
| 系统     | 获取当前时间、计算器、单位换算、剪贴板写入   |
| 网络     | 网页搜索、天气查询、汇率转换、抓取网页内容   |

### 文档即时问答（RAG）

- 支持上传 **PDF、Word（docx）、TXT、Markdown、JSON、代码文件**等
- 文档上传后自动切片 + 向量化，立即可提问
- 仅在当次会话内有效（内存级，无需保存）

### 知识库（持久化 RAG）

- 从侧栏“更多（…）”的悬停下拉菜单进入知识库管理。
- 创建多个命名知识库，文档永久保存在本机 `userData` 目录
- 向量数据由 **LanceDB** 存储，每个知识库对应一张独立表
- 文档入库流水线：解析 → 切片 → 向量化（`nomic-embed-text`），异步执行并展示进度
- SHA-256 文件去重，同一文档不重复入库
- 混合检索：向量相似度（70%）+ 关键词匹配（30%）
- 在智能体配置中关联知识库后，在该智能体的普通对话中检索使用
- 支持单文档重建索引、移除文档

### 本地 Skills（自定义提示词）

- 从侧栏「更多 → 插件中心 → 技能」管理 Skills。[Anthropic Frontend Design](https://github.com/anthropics/skills/tree/main/skills/frontend-design) 由系统在界面设计类请求中使用，也支持直接输入 `#frontend-design`。技能列表用于管理自行创建或导入的技能。
- 「导入 SKILL.md」读取标准 Agent Skills 的名称、说明和 Markdown 正文，预览后可保存。支持 64 KiB 以内的文件。技能目录中的脚本和引用资料不会随文件自动导入，可在编辑器中另行绑定资料。
- 创建多个 Skill，每个 Skill 包含：名称、描述、关键词、系统提示词、优先级、适用场景
- 根据用户消息自动匹配 Skill，将系统提示词注入当轮对话
- 适合角色扮演、格式约束、专业领域增强等固定场景

### 任务成果验收与诊断

- 后台任务在完成前验收实际生成的文件：检查文件存在、非空及相应 PDF、PPTX、JSON 等格式；未通过时保留结果和失败原因，任务面板展示验收记录。
- 文件产物只从文件工具的成功返回中记录，不采用模型回答里自行声明的路径；取消操作不会被迟到结果覆盖。
- 日志与 Trace 对常见密钥、认证信息和正文参数进行脱敏，并限制记录大小。保护范围与限制见 [系统可靠性说明](docs/system-reliability.md)。

### 在线模型支持

- 兼容 **OpenAI Chat Completions API** 协议的第三方服务
- 内置预设：OpenAI、DeepSeek、Moonshot、SiliconFlow、智谱 AI、OpenRouter
- 支持保存多个预设，一键切换；API Test 可自动获取模型列表、测量延迟
在「设置 → 模型设置 → 免费模型测试」选择智谱 GLM-4.7-Flash、GLM-4.6V-Flash 或 OpenRouter 免费路由。使用个人 [智谱模型标准 API Key](https://bigmodel.cn/usercenter/proj-mgmt/apikeys) 或 [OpenRouter API Key](https://openrouter.ai/settings/keys)。测试只发一条固定文本，不发送聊天历史。测试成功后，点击「保存并使用」会将聊天、任务和知识库问答切换到该服务。免费规则和限额以[智谱定价](https://docs.bigmodel.cn/cn/guide/start/pricing)和 [OpenRouter 免费模型说明](https://openrouter.ai/collections/free-models)为准。

### 多会话管理

- Logo 右侧的搜索按钮可搜索本地对话标题与消息正文，支持中文、多个关键词和命中高亮；点击结果定位到对应消息。快捷键为 `Ctrl+K`（macOS 为 `⌘K`）。

- 新建、切换、删除会话，自动保存到本地 SQLite 数据库
- 支持编辑、删除、重新生成单条消息

---

## 技术栈

| 层         | 技术                                               |
| ---------- | -------------------------------------------------- |
| 桌面框架   | Electron 33                                        |
| 构建工具   | electron-vite + Vite 5                             |
| 前端       | React 18 + TypeScript + CSS Modules                |
| LLM 框架   | LangChain (`@langchain/ollama`, `@langchain/core`) |
| 本地模型   | Ollama（对话模型 + `nomic-embed-text` 嵌入模型）   |
| 向量数据库 | LanceDB (`@lancedb/lancedb`)                       |
| 文档解析   | pdf-parse、mammoth                                 |
| 数据持久化 | 本地 JSON + LanceDB（`%APPDATA%/ai-agent/`）       |

---

## 快速开始

### 1. 环境要求

- **Node.js** 22.13+（项目脚本执行需要；推荐 24 LTS）
- **Ollama** 已安装并运行（默认：`http://localhost:11434`）
- 拉取所需模型（知识库功能需要嵌入模型）：

```bash
ollama pull qwen2.5:3b
ollama pull nomic-embed-text
```

### 2. 安装依赖

```bash
npm install
```

### 3. 开发模式

```bash
npm run dev
```

### 4. 构建

```bash
npm run build
```

---

## NPM 脚本

| 脚本                  | 说明                     |
| --------------------- | ------------------------ |
| `npm run dev`         | 开发模式（热重载）       |
| `npm run dev:inspect` | 开发模式（主进程可调试） |
| `npm run build`       | 生产构建                 |
| `npm run preview`     | 预览构建产物             |
| `npm run typecheck`   | TypeScript 类型检查      |

---

## 目录结构

```
src/
├── main/                   # Electron 主进程
│   ├── index.ts            # IPC 处理器入口
│   ├── agent.ts            # LLM 路由 / 流式对话
│   ├── rag.ts              # 即时文档 RAG（内存）
│   ├── ragStore.ts         # 向量持久化（LanceDB）
│   ├── ragRepository.ts    # 知识库 & 文档元数据 CRUD
│   ├── ragIndexer.ts       # 入库流水线（解析→切片→向量化）
│   ├── ragRetriever.ts     # 混合检索（向量 + 关键词）
│   ├── skills.ts           # Skill 匹配逻辑
│   ├── storage.ts          # 本地 JSON 持久化工具
│   ├── openaiCompatible.ts # 在线 API 适配器
│   └── tools/              # Agent 工具集
│       ├── fileTools.ts
│       ├── systemTools.ts
│       └── webTools.ts
├── preload/
│   └── index.ts            # contextBridge API 桥接
└── renderer/
    └── src/
        ├── App.tsx
        └── components/
            ├── Sidebar.tsx         # 侧边栏（会话列表 / 知识库）
            ├── ChatArea.tsx        # 消息列表
            ├── MessageBubble.tsx   # 消息气泡（含工具调用展示）
            ├── InputBar.tsx        # 输入框（文件上传、Agent 开关）
            └── KnowledgeBase.tsx   # 知识库管理面板
```

---

## 数据存储位置

在「设置 → 数据与存储」查看分类占用、打开目录、导出或导入备份。选择新的数据位置后，下次启动会把应用数据复制到所选位置的 `SageData` 子目录。校验成功后切换，原目录保留。请预留足够空间，并确保新磁盘在启动时可用。项目源文件、系统凭据、计划及 MCP 配置不会随数据目录移动。

自动备份默认关闭。开启后，应用每天在没有聊天或后台任务运行时尝试备份一次，在当前备份目录保留最近 7 份。备份包含聊天正文和文件，未加密，建议选择私有且独立的磁盘。手动导出文件请另行保管。

下列数据持久化保存在本机。使用在线模型时，构造的请求内容（可能包含对话、附件内容和检索片段）会发送给所配置的服务商；联网工具也会向对应服务发送请求。

| 数据         | 路径                                          |
| ------------ | --------------------------------------------- |
| 会话记录     | `%APPDATA%/ai-agent/conversations.sqlite`           |
| 模型配置     | `%APPDATA%/ai-agent/settings.json`            |
| 知识库元数据 | `%APPDATA%/ai-agent/rag/knowledge-bases.json` |
| 文档元数据   | `%APPDATA%/ai-agent/rag/documents.json`       |
| 原始文档副本 | `%APPDATA%/ai-agent/rag/files/`               |
| 向量索引     | `%APPDATA%/ai-agent/rag/vectors/`（LanceDB）  |

首次启动会自动导入旧版会话，原 JSON 文件保留在本地，之后不再更新。旧版应用无法读取新增记录。换机或回退版本前，请用应用内备份导出最新数据，避免直接复制运行中的数据库文件。

> macOS 下 `%APPDATA%` 对应 `~/Library/Application Support`，Linux 对应 `~/.config`。

---

## 详细架构

见 [docs/technical-architecture.md](docs/technical-architecture.md)。

产品不足、后续补充规格与验收建议见 [2026-10 产品与开发评审](docs/agent-product-review-2026-10.md)。

### 界面字体

界面采用系统字体栈 `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`，与本机 Codex 26.1201.5006 的默认 UI 字体栈一致；中文由系统字体回退提供。项目不内置或在线下载字体文件，也不复制 Codex 的字体资源。对话正文为 14px、常规字重（400）、纯黑色。

### 品牌图标

Logo 的 SVG 原稿位于 `src/renderer/src/assets/brand/sage.svg`。修改后运行 `npm run icons:generate`，统一生成 `build/logo.svg`、PNG、Windows 多尺寸 ICO 和 macOS ICNS。侧栏、消息头像、欢迎页与应用图标使用同一标志。
