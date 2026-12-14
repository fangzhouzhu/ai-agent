# AI Agent

基于 **Electron + React + LangChain + Ollama** 构建的本地桌面 AI 助手，支持本地模型与在线模型混用、智能工具调用、持久化知识库 RAG（向量引擎由 **LanceDB** 驱动）、自定义 Skills 等功能。业务数据保存在本机；使用本地模型可在满足本地依赖后离线运行，在线模型与联网工具需要访问对应外部服务。

---

## 功能一览

### 代码项目与脚本执行

- 点击侧栏“项目”旁的 `＋`，选择本地代码目录；打开项目会授权此目录的读取和写入，不额外开启删除权限。项目支持重命名、收起与切换，移除列表项不会删除源文件或聊天记录。
- 项目页面只显示对话。当前模型通过普通文本生成一个完整的 Node.js 脚本，确认后执行；真实标准输出和错误再交回模型，继续定位或修改。项目模式不依赖模型的 Function Calling 参数生成能力，在线模型与 Ollama 使用同一流程。
- 对话中去掉工具调用记录列表；脚本以一条可折叠的执行摘要呈现，可查看脚本源代码、输出或切换本轮的其他脚本。实际文件改动显示为“已编辑 N 个文件”卡片，支持增删行统计、逐行差异和安全撤销。
- 每段脚本执行前都展示完整代码并请求确认。脚本在独立的 Node.js 进程中运行，要求 **Node.js 22.13+（推荐 24 LTS）** 在 PATH 中可用，单次默认超时 60 秒，停止生成会终止脚本进程。
- 当前支持 JavaScript/TypeScript 的 Node.js 文件脚本，包括 `fs` / `fs/promises` / `path`、同步文件方法和顶层 await。暂不执行 PowerShell、shell、外部命令或第三方模块；不能据此声称已经运行项目构建或测试。
- 文件接口支持 UTF-8 文本（单文件最多 1 MiB），读取、列目录、创建、写入、追加、移动、复制和删除文件。文件访问由应用代理，仍检查项目边界、智能体权限和目录授权；修改保留确认与备份，删除依然需要目录删除权限。
- 编辑 JS/JSX/TS/TSX 文件前拦截新增语法错误；代码语法检查不代替类型检查、构建、测试或界面效果验证。只读问题的脚本不允许写文件。相同失败脚本不重复执行，累计失败 3 段或达到轮数限制时停止，并明确报告未完成。
- Node 进程启用权限限制，不向脚本提供原生文件访问、外部进程或用户环境变量。通用 JavaScript 环境可能使用网络，因此执行器同时受智能体系统/网络工具权限控制。[Node 权限机制](https://nodejs.org/api/permissions.html)用于减少误操作，不是针对恶意代码的安全沙箱；只确认执行你信任的脚本。
- 同轮多次编辑同一文件合并为净改动，差异快照保存在本机 `userData/ai-agent/code-changes/`。撤销会保留备份；已有后续修改时拒绝覆盖，撤销新建文件还需删除权限。旧聊天不会补造改动数据。
- 本地业务数据与项目对话继续持久化保存。当前没有集成终端、Git 分支面板或调试器；修改效果仍需要结合实际代码和验证结果判断。

脚本执行回归检查：`node --test scripts/test-project-agent.mjs`。测试使用临时目录与真实 Node.js 进程，覆盖脚本执行、输出回传、确认/取消、超时、权限、语法保护和在线/Ollama 的普通文本协议；模型回复使用模拟数据，不消耗在线额度。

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

### 本地文档核对

- 从侧栏「文档核对」或新对话的「核对两版文档」进入，分别选择旧版和新版，再点击「开始核对」。
- 支持 DOCX、含文字层的 PDF，以及 UTF-8 编码的 TXT 和 Markdown。每个文件最多 10 MB、50 万字符、2 万行。
- 差异表列出变动类型、文件版本、提取后的行号和原文，可导出 Markdown 报告。核对在本机完成，支持离线使用。版式、图片和扫描件需要在原文件中审阅。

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

- 从侧栏“更多（…）”的悬停下拉菜单进入 Skills 管理。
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
- Chat / Agent / RAG 场景可独立选择本地或在线模型

### 多会话管理

- Logo 右侧的搜索按钮可搜索本地对话标题与消息正文，支持中文、多个关键词和命中高亮；点击结果定位到对应消息。快捷键为 `Ctrl+K`（macOS 为 `⌘K`）。

- 新建、切换、删除会话，自动持久化到本地 JSON 文件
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

下列数据持久化保存在本机。使用在线模型时，构造的请求内容（可能包含对话、附件内容和检索片段）会发送给所配置的服务商；联网工具也会向对应服务发送请求。

| 数据         | 路径                                          |
| ------------ | --------------------------------------------- |
| 会话记录     | `%APPDATA%/ai-agent/conversations/`           |
| 模型配置     | `%APPDATA%/ai-agent/settings.json`            |
| 知识库元数据 | `%APPDATA%/ai-agent/rag/knowledge-bases.json` |
| 文档元数据   | `%APPDATA%/ai-agent/rag/documents.json`       |
| 原始文档副本 | `%APPDATA%/ai-agent/rag/files/`               |
| 向量索引     | `%APPDATA%/ai-agent/rag/vectors/`（LanceDB）  |

> macOS 下 `%APPDATA%` 对应 `~/Library/Application Support`，Linux 对应 `~/.config`。

---

## 详细架构

见 [docs/technical-architecture.md](docs/technical-architecture.md)。

产品不足、后续补充规格与验收建议见 [2026-10 产品与开发评审](docs/agent-product-review-2026-10.md)。

### 界面字体

界面采用系统字体栈 `-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`，与本机 Codex 26.1201.5006 的默认 UI 字体栈一致；中文由系统字体回退提供。项目不内置或在线下载字体文件，也不复制 Codex 的字体资源。对话正文为 14px、常规字重（400）、纯黑色。

### 品牌图标

Logo 的 SVG 原稿位于 `src/renderer/src/assets/brand/centibot.svg`。修改后运行 `npm run icons:generate`，统一生成 `build/logo.svg`、PNG、Windows 多尺寸 ICO 和 macOS ICNS。侧栏、消息头像、欢迎页与应用图标使用同一标志。
