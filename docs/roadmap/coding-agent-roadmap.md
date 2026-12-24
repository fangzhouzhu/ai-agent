# Sage 本地编码 Agent 改进路线图

> 阶段记录。文中的版本、测试结果和未完成项对应各次验收。当前使用方式见[项目权限](../agent-permissions.md)，最新验证入口见[文档导航](../README.md)。

目标是让用户在本地仓库提出需求后，能核对 Agent 读了什么、改了什么、运行了哪些检查，并能在中断后继续或安全撤销。

**P0 已完成 6/6，P1 已完成 9/9，P2 已实现 7/7、已验收 6/7**。P2-7 已通过固定回放和本机协议测试，真实模型对比待测。保留原评审的任务编号，以下按建议实施顺序排列。

## 如何使用

1. 选一项任务，核对依赖和当前源码。先写一个能复现问题的用例，记录修改前的结果。
2. 每次只交付一个可验证的行为。下文的模块均相对 `src/main/`，其他路径从仓库根目录计算。新模块名称为建议。
3. 运行对应检查，把提交号、结果和未解决问题记入文末进度表。所有验收条件通过后再勾选任务。
4. 涉及模型或命令的实验使用临时仓库和脱敏数据。记录模型、配置、操作系统、仓库版本和运行次数，区分模拟测试与真实模型结果。

编写基线为 `dev@59516d3`。本路线图描述计划，当前实现见 [技术架构](../technical-architecture.md)、[工具权限](../agent-permissions.md)、[通用任务引擎](../general-task-engine.md) 和 [系统可靠性](../system-reliability.md)。

| 阶段 | 完成标志 | 粗估人日 |
| --- | --- | ---: |
| P0 稳定完成代码任务 | 权限可控，修改可恢复，验证有证据，中断不重复写入 | 47–72 |
| P1 提高复杂任务成功率 | 能追踪跨文件影响，审查差异，量化质量与成本 | 51–80 |
| P2 并发与扩展 | 子任务隔离，插件受控，自动化可审计 | 46–77 |

估算按一名熟悉 Electron 和 TypeScript 的工程师计算，包含相关测试。沙箱先覆盖 Windows，其他平台单独评估。每完成一个阶段，根据实测结果重新排序。

## P0 · 稳定完成代码任务

### P0-6 建立编码评估基线 · 5–8 人日

- [x] 在可重置的临时仓库中复现并统计至少 30 个编码任务。

**基线记录** 见 [运行说明与评估边界](../../evals/coding/README.md) 和 [30 个样例](../../evals/coding/cases.mjs)。在 Windows x64、Node 24.19.0 上运行 `npm run evals:coding -- --repeat 2`。固定 SSE 回放每轮覆盖只读 6、单文件 12、跨文件 6、故障 6 项，两轮共 60/60 通过。除耗时和轮次编号外，两轮逐项记录一致。共 220 次模拟模型请求、160 次命令调度、38 次带成功标记的测试回执。详细报告默认写入本地 `out/coding-evals.json`。

**评估器自检** `npm run test:coding-evals` 通过 7/7，包含越界修改、漏跑测试、重复写入的反例。旧 `npm run evals` 在 `tool-file-create-001` 未观察到 `write_file`，在修改前的 `2544d05` 同样复现，独立跟踪。

**真实模型未运行** 本机 Ollama 接口无法连接，未指定其他模型。报告单列未运行项。接入后用 `--live` 对 24 个正常任务另测，6 个故障任务仅用于固定回放。以上成绩衡量执行链路和精确文本变更，不能用作模型解题成功率。恢复场景覆盖重新加载后的快照撤销，项目任务恢复另见 P0-5 专项测试。

**入口**  [现有评估脚本](../../scripts/run-evals.mjs)、[项目 Agent 测试](../../scripts/test-project-agent.mjs)、`evals/`、`runtime/trace.ts`。

1. 先建 3 个小样例，分别做只读分析、单文件修复、跨文件修改并运行测试。每个样例保存初始文件、用户要求、允许变更范围、验收脚本和预期结果。
2. 保留现有模拟路由与 RAG 评估，另建编码评估入口。用固定模型回放验证执行逻辑，再用真实模型测任务结果。加入拒绝审批、外部并发修改、流式中断和重启恢复案例。
3. 每次从相同快照开始，输出实际差异、检查退出码、耗时、调用次数、失败阶段。按模型分组，记录失败样本，避免只保留最佳结果。

**验收** 同一条命令能重建样例并生成报告。故意加入越界修改、跳过测试和重复写入时，评估器均能判失败。未运行的真实模型用例单列。

**风险** 模型随机性和费用会干扰比较。首批 3 个样例完成后即可开始其他 P0 项，剩余样例随功能补齐。

### P0-2 只读权限与命令隔离 · 12–20 人日

- [x] 用户可只读打开项目，受限任务的文件和网络边界由执行环境强制实施。

**实施记录** 新授权默认只读，原生读取不再检查写入或删除权限。已有目录保留原文件权限，旧授权不会自动开启宿主命令。文件夹授权与审批模式分开设置，未保存设置时任务和定时任务默认使用“帮我批准”。见 [权限与迁移说明](../agent-permissions.md)。

**验收范围** Windows 首版采用 AppContainer 与 Node 权限限制，仅开放单文件脚本和语法检查。实测拒绝读取项目外测试文件、写入项目、启动子进程及连接本机监听端口。无法隔离时停止。Git、npm 和通用 Shell 须明确授权宿主终端，未提供这些工具的隔离执行。未验证安装包和其他平台。

**检查记录** [权限专项测试](../../scripts/test-project-permissions.mjs) 5/5，包含审批拒绝、重开项目、缺失启动器、运行中撤权及真实隔离进程。固定编码回放修改前后均为 30/30，评估器 7/7。类型检查、构建、文件变更、系统、凭据、就绪、任务和 Electron 权限页检查通过。项目套件 59/60，唯一失败为 GLM-5.3 thinking 参数测试，修改前 `d60c493` 已复现同一 HTTP 400。

**入口** [projects.ts](../../src/main/runtime/projects.ts)、[workspaces.ts](../../src/main/runtime/workspaces.ts)、[projectCommandRunner.ts](../../src/main/runtime/projectCommandRunner.ts)、`runtime/approvalMode.ts`、`tools/policy.ts`。

1. 先拆分 `list_files`、`read_text` 与写入、删除、Shell 的权限判断。检查打开和重新打开项目的授权行为，保留用户已撤销的权限。
2. 明确普通、后台、定时任务的审批默认值和迁移策略。把允许执行的范围与是否弹出审批分开处理。
3. 引入受限子进程执行接口，限制文件、网络和子进程访问。隔离不可用时明确提示，禁止静默降级为宿主机完全访问。

**验收** 只授予读取时能列目录和分段读文件，无法写入或删除。用临时目录验证隔离进程无法访问未授权文件和网络。拒绝审批或撤销授权后不产生副作用。

**风险** 构建工具可能依赖系统缓存和临时目录。逐项声明所需权限并测试。检查组 A、B。

### P0-1 统一 Agent 执行内核 · 8–12 人日

- [x] 普通工具对话、项目编码和后台任务共用执行状态、工具回执、预算与取消协议。

**实现记录** [AgentRuntime](../../src/main/runtime/agentRuntime.ts) 通过 `nextRound`、`model`、`dispatch` 和 `reserve` 管理模型轮次、超时、取消和工具预算。工具回执包含 `runId`、`stepId`、`callId`、轮次、状态和耗时。普通对话与项目分别记录到 `chat-tool` 和 `project-tool` 日志，后台任务将回执保存在 v2 检查点的可选 `steps` 中。旧检查点仍可读取。

**工具和权限** [工具 Schema](../../src/main/tools/schemas.ts) 与项目命令的 `commandSchema` 同时用于生成模型定义和执行校验。普通及后台工具仍由 `ToolExecutor` 执行审批，项目命令沿用 P0-2 的工作区授权与隔离。审批等待可取消，执行超时从审批通过后计算。项目按实际拆分的命令计数，后台的文档交付独立于资料采集预算。

**回放与边界** [内核专项测试](../../scripts/test-agent-runtime.mjs) 10/10。相同轨迹在三个入口的执行次数与完成、重复、失败、取消状态一致。另覆盖 SSE 残缺参数、模拟 Ollama 工具消息配对、拒绝授权、预算耗尽、检查点写入失败及模型断线恢复。相同写入按运行内的参数指纹去重，换调用 ID 仍能识别。无法据此判断不同 Shell 命令是否等价。后台遇到结果未知的写入会阻止自动重放。普通对话的运行状态仅在内存中保存，项目对话已在 P0-5 接入 SQLite。

**验证记录** Windows x64、Node 24.19.0，类型检查和构建通过。固定 SSE 编码回放 30/30，评估器自检 7/7，系统 95/95、任务 40/40、变更 11/11、存储 14/14、消息 18/18、模型设置 11/11、知识库 13/13、工作台 Node 测试 8/8 及任务 UI 通过。本次未调用真实模型。

**既有失败** 在修改前的 `1c997c0` 和本次修改后分别复现相同的三项失败。项目测试 59/60，GLM-5.3 思考参数触发 HTTP 400。工作台 UI 找不到“项目执行过程”元素。旧 `npm run evals` 的 `tool-file-create-001` 未观察到 `write_file` 调度。

**入口** [agent.ts](../../src/main/agent.ts)、[projectAgent.ts](../../src/main/projectAgent.ts)、[taskRunner.ts](../../src/main/taskRunner.ts)、[taskWorkflow.ts](../../src/main/runtime/taskWorkflow.ts)、`runtime/ToolExecutor.ts`。

1. 从 `chatWithProjectAgent` 和 `runWorkflow` 提取运行状态、模型轮次、工具请求与回执。为每次运行、步骤和调用分配稳定 ID。
2. 统一参数校验、权限、超时、去重、错误分类和停止条件。保留项目编辑、文档交付等场景策略，逐个迁移入口。
3. 统一工具 Schema 来源，生成模型定义和执行校验。保留现有本地模型兼容路径，分别验证流式与非流式响应。

**验收** 同一模拟调用轨迹在三个入口产生一致的取消、失败和去重行为。残缺的流式参数不得执行，重试模型请求不得重放已完成写入。

**风险** 改动可能破坏历史任务恢复和工具消息配对。先冻结回放样例，再分入口迁移。检查组 A、C、D。

### P0-3 多文件修改与回滚 · 8–12 人日

- [x] 一次任务可预览、应用和撤销关联文件变更，保留用户已有修改。

**使用方式** 项目 Agent 通过一次 `run_project_command` 调用提交 `command=apply_patch` 和 `edits` 数组。[变更集入口](../../src/main/runtime/projectPatch.ts) 支持新建、唯一片段替换、匹配完整旧正文后删除。需要审批时一次展示各文件差异，长内容会标注截断。应用后可在原有代码改动卡片逐文件查看、单独撤销或全部撤销。多次独立调用分别生效，只有同一个补丁内的文件一起回滚。

**恢复机制** [变更集执行器](../../src/main/runtime/changeSet.ts) 在写入前检查全部路径、正向和恢复权限、文件版本及快照可读性。新建需具备回滚删除权限。每个文件写入前复核版本，写入后记录恢复所需版本。应用和批量撤销都在失败时逆序恢复，发现外部修改就保留现场。可用错误中的变更集 ID 在数据目录 `code-changes/sets/<id>/` 查阅 `progress.json` 的逐文件状态和冲突信息。`snapshot.json` 含原文和目标内容，按敏感项目资料保管。进程异常退出后请按 P0-5 在原项目对话核对并恢复。

**范围** 补丁要求父目录存在，每个路径一项，每轮最多记录 100 个文件。支持单文件不超过 1 MB 的 UTF-8 文本，补丁 JSON 上限 4 MB，前后内容合计上限 16 MB。[宿主命令跟踪](../../src/main/runtime/commandChanges.ts) 比较执行前后的项目文件，包含未跟踪文件和非零退出前的修改，标注未声明路径。扫描最多 2000 项、16 MB，跳过链接、`.git`、`node_modules` 和部分敏感文件。执行前提示限制。二进制、超限、项目外及非文件副作用无法保证撤销。并发编辑可能被计入命令变更，撤销前应核对差异。

**验收记录** Windows x64、Node 24.19.0。[变更测试](../../scripts/test-code-changes.mjs) 20/20。10 文件用例覆盖 BOM、CRLF、新建、删除、拒绝授权、审批期间冲突、快照失败、写入及撤销中途失败、发布记录失败与回滚冲突。临时 Git 仓库验证撤销后文件内容、暂存区和未跟踪状态保持原样。[项目测试](../../scripts/test-project-agent.mjs) 验证一次审批、回读、去重和实际终端副作用。项目组 61/62，唯一失败为 GLM-5.3 思考参数 HTTP 400，修改前 `ee77272` 同样复现。内核 10/10、系统 95/95、信任 11/11、就绪 10/10，类型检查和构建通过。固定 SSE 编码回放 30/30，未使用真实模型。

**依赖** P0-2 的原生文件授权与 P0-1 的工具回执。**入口** [codeChanges.ts](../../src/main/runtime/codeChanges.ts)、`runtime/fileOperations.ts`、`runtime/projectCommandRunner.ts`、`projectAgent.ts`。

1. 引入变更集，记录操作前内容、版本、创建和删除状态。写入前对所有目标检查路径、授权、版本和快照可用性。
2. 逐文件应用 Patch，持久化写入进度。失败时恢复已写文件，恢复前再次核对版本，拒绝覆盖用户后续修改。
3. 比较命令前后的工作树，纳入未跟踪文件。对未声明副作用标出可恢复范围，无法恢复的操作在执行前提示。

**验收** 用 10 个关联文件测试成功、冲突、中途失败和撤销。包含原有未提交改动、新文件、CRLF 和外部编辑。快照失败时不能宣称可撤销。

**风险** 并发编辑和外部命令可能导致恢复冲突。保存冲突清单和恢复证据。检查组 A、B。

### P0-4 自动验证与修复闭环 · 7–10 人日

- [x] 每个编码任务都能列出必要检查、实际结果和未通过原因。

**实现记录** [验证计划与回执](../../src/main/runtime/projectVerification.ts) 从用户要求、根目录 `AGENTS.md`、`package.json` 和预期修改路径选择检查。首次已声明的编辑前采集基线。之后每批修改都运行 [变更回读与静态检查](../../src/main/runtime/projectWorkflow.ts)，包括失败命令留下的已跟踪改动。准备交付时补跑当前版本缺少的命令，已取得有效结果的检查不重复运行。

**结果判定** [项目 Agent](../../src/main/projectAgent.ts) 通过原执行内核与项目授权策略调用命令。工具结果的 `verification` 字段和 `project-verification` 日志记录运行、命令、实际调用、来源、项目目录、阶段、版本、耗时、退出码与诊断。版本指纹覆盖本轮修改序号、声明或已跟踪文件、根配置和计划中明确指定的 Node 测试文件。交付前再次核对变更记录。只有当前版本执行成功且退出码为零才算通过。

**失败处理** 修改前后同一命令的非零退出码和完整诊断一致时标为已有失败，比较时忽略常见计时字段。新失败的诊断送回模型，最多针对两个不同版本请求修复。修复后重新验证。跳过、超时、版本冲突、已有失败和缺少有效回执都会阻止验证通过。每个阶段一次最多自动派发 6 条命令，计入项目 48 条总预算。用户拒绝基线审批时停止本轮写入。

**边界** 自动命令支持常见 npm、pnpm、Yarn 检查脚本及受限的 `node --test`、`node --check` 形式。带额外参数或组合的命令需要单独核实。自定义检查可由模型显式提交，不能自动重放。未声明的终端副作用、修改后才发现的检查可能没有修改前基线，不能据此认定已有失败。指纹不覆盖整个依赖树和系统环境。项目脚本仍可能产生副作用，基线命令如产生可检测的文件变更会暂停后续写入。

**验收记录** Windows x64、Node 24.19.0。[自动验证专项](../../scripts/test-project-agent.mjs) 13/13，复跑命令为 `node --test --test-name-pattern="automatic verification" scripts/test-project-agent.mjs`。覆盖首次通过、新失败修复、已有失败、跳过、超时、通过后再次修改，以及外部编辑、缺少依赖、审批拒绝、预算耗尽等。修复用例使用模拟模型和真实 Node 测试进程。其他场景包含模拟命令结果，未调用真实模型。

**回归** 类型检查、构建通过，固定 SSE 编码回放 30/30，内核 10/10、变更 20/20、后台任务 40/40、存储 14/14、工作台 Node 8/8。项目测试 74/75，GLM-5.3 思考参数仍触发 HTTP 400。工作台 UI 仍找不到“项目执行过程”元素。两项失败均在修改前的 `b661535` 复现。

**依赖** P0-3 的变更版本。**入口** [projectWorkflow.ts](../../src/main/runtime/projectWorkflow.ts)、`runtime/codeValidation.ts`、`projectAgent.ts`、`runtime/projectCommandRunner.ts`。

1. 根据用户要求、项目指令、脚本和变更文件生成验证计划，保留现有 `verifyEdits` 回读与语法检查。验证选择不再只依赖模型的 `purpose=verify`。
2. 将命令、工作目录、退出码、诊断、被检查版本写入回执。用修改前基线区分已有失败。后续修改使相关旧结果失效。
3. 把失败诊断交还模型，修复后重跑相关检查。预算耗尽或缺少依赖时输出部分完成和阻塞原因。

**验收** 覆盖首次通过、失败修复、已有失败、跳过、超时、通过后再次修改六种情况。缺少有效回执时不能显示检查通过。

**风险** 仓库脚本可能触发联网或外部副作用。验证命令复用 P0-2 策略。检查组 A、C。

### P0-5 编码任务检查点与恢复 · 7–10 人日

- [x] 在模型请求、审批、修改和测试阶段中断后，可以安全继续任务。

**恢复入口** 应用重新启动后，打开原项目对话，发送下列命令。存在检查点时普通新消息只显示恢复提示，避免覆盖未结束的任务。

| 对话命令 | 行为 |
| --- | --- |
| `/checkpoint` | 查看原请求摘要、中断阶段、待核实命令和工具回执数量 |
| `/resume` | 检查项目路径、目录身份、权限和已记录文件版本，再继续任务。中断的审批重新发起 |
| `/resume retry` | 核对副作用后，明确允许重试结果未知的验证命令或仍保持原文的写入。实际执行前重新审批 |
| `/discard` | 删除本对话的待恢复状态，保留磁盘文件。需要撤销时使用原改动卡片并核对差异 |

**中断处理** [恢复逻辑](../../src/main/runtime/projectCheckpoint.ts) 与 [项目 Agent](../../src/main/projectAgent.ts) 共用运行 ID、步骤、去重指纹、命令预算及未执行的调用队列。模型中断后依据原请求、近期文本和工具结果摘要重新请求模型。若文件写入后未能保存回执，先对照拟写入内容。所有文件都已达到目标时补齐变更记录和执行回执，不再写入。混合状态或外部改动会暂停，用户可核对并恢复到一致版本后继续，或放弃检查点重新规划。未知结果的普通宿主命令不自动重放，`/resume retry` 也不会绕过该限制。

**存储与边界** [会话数据库](../../src/main/database/conversations.ts) 在 `conversations.sqlite` 增加 `project_runs` 表，每个项目对话保留一条活动检查点。保存运行状态、执行意图、文件摘要、变更记录 ID 和 [验证计划与回执](../../src/main/runtime/projectVerification.ts)。完成、放弃或删除会话时清除检查点。原请求、近期对话、工具结果和待写入文件内容可能包含敏感信息，请按项目数据保护本地库。检查点不保存模型密钥配置、系统提示词或审批凭据，不随便携会话 JSON 迁移。恢复不重放原图片附件或完整模型上下文。普通临时工作区未接入此入口，后台任务仍由 [taskRunner.ts](../../src/main/taskRunner.ts) 读取原有 `tasks.json`。

**验收记录** Windows x64、Node 24.19.0。[专项测试](../../scripts/test-project-recovery.mjs) 12/12。使用独立临时目录、真实 SQLite 和模拟模型，在中断后关闭并重开数据库、重新加载主进程模块。覆盖模型、审批、写入和测试四阶段，包含回执提交失败、多文件部分写入、同一文件连续修改后撤销、权限变化、同路径目录替换、依赖文件变化、未知终端副作用及旧任务兼容。未对 Electron 进程做强制断电测试，未使用真实模型。

**回归** 类型检查与构建通过。固定 SSE 编码回放 30/30，内核 10/10、变更 20/20、后台任务 40/40、存储 14/14、就绪 10/10、工作台 Node 测试 8/8。项目测试 74/75，GLM-5.3 思考参数仍触发 HTTP 400。工作台 UI 仍找不到“项目执行过程”元素。两项失败均在修改前的 `68bc294` 复现。

**依赖** P0-1、P0-3、P0-4。**入口** `taskRunner.ts`、`runtime/taskWorkflow.ts`、`database/`、`projectAgent.ts`。

1. 在 SQLite 中保存运行状态、执行意图、工具回执、变更版本和验证结果。保留旧版 `tasks.json` 的兼容读取或迁移路径。
2. 重启时核对项目位置、权限和文件版本。对已发出但缺少回执的操作先核实结果，无法确认时暂停并交给用户决定。

**验收** 在上述四个阶段分别模拟退出并重启。已完成写入只发生一次，旧审批不会自动授权新操作，文件冲突有明确恢复入口。

**风险** 外部命令执行与数据库落盘存在时间差，无法保证任意命令都能自动续跑。检查组 A、C。

## P1 · 提高复杂任务成功率

本阶段九项已完成，适用范围和验证方法见下文。每行的完成条件均需有测试或运行记录。

| 完成项与估算 | 依赖和实施入口 | 实现与验收 | 主要风险 |
| --- | --- | --- | --- |
| P1-3 项目指令 · 已完成 · 3–5 日 | P0-2，[分层加载](../../src/main/runtime/projectInstructions.ts) | 沿项目根到工作目录加载 AGENTS.md，识别多语言清单和锁文件。已验证嵌套优先级与项目隔离 | 指令冲突 |
| P1-9 事件回放 · 已完成 · 5–8 日 | P0-1，[事件回放](../../src/main/runtime/projectReplay.ts)、[会话数据库](../../src/main/database/conversations.ts) | 关联运行、轮次、调用、审批、变更和检查。已验证失败定位与脱敏导出 | 日志体积与隐私 |
| P1-1 上下文管理 · 已完成 · 7–10 日 | P1-3，`src/shared/chatContext.ts`、`projectAgent.ts`、`runtime/modelContext.ts` | 按模型窗口分配 Token，压缩时保留目标、约束、变更、失败和工具配对。长对话回放无遗漏且不超预算 | 摘要失真 |
| P1-2 代码语义索引 · 已完成 · 10–15 日 | P0-2，`runtime/codeIndex.ts`、`runtime/lsp.ts` | 已接入 TypeScript Language Service 与可选 stdio LSP。跨文件定义和引用能定位行号，编辑后结果更新 | 大仓库内存 |
| P1-4 模型网关 · 已完成 · 6–10 日 | P0-1，`agent.ts`、`openaiCompatible.ts`、`runtime/modelTransport.ts` | 统一 Ollama 和兼容接口配置、能力探测、超时及取消。三条任务路径用同一连接配置，工具能力不足时明确提示 | 供应商差异 |
| P1-6 Git 操作 · 已完成 · 5–8 日 | P0-3，`runtime/gitService.ts`、`runtime/projectActions.ts` | 提供状态、差异、暂存和提交预览。含既有暂存与未跟踪文件的样例只提交指定修改 | 误纳入用户修改 |
| P1-5 独立代码审查 · 已完成 · 5–8 日 | P1-6，`runtime/codeReview.ts`、项目对话 | 支持工作区与分支差异，输出问题级别、文件、行号、依据。对植入缺陷定位准确，审查全程只读 | 误报 |
| P1-7 浏览器与 UI 验证 · 已完成 · 6–10 日 | P0-2、P0-4，`runtime/browserCheck.ts`、`scripts/test-coding-browser.mjs` | 用受控浏览器测试加载、输入、提交和失败重试。保留截图与断言，失败能关联到任务 | 环境差异和截图隐私 |
| P1-8 成本控制 · 已完成 · 4–6 日 | P1-4、P1-9，`runtime/projectBudget.ts`、`runtime/projectReplay.ts` | 按任务统计 Token、耗时、费用和重试。超预算按策略暂停，缺失用量标未知，估算值单列 | 价格和用量缺失 |

### P1-3 项目指令与 AGENTS.md 分层加载

- [x] 在项目会话中按目录加载规则，并把来源和优先级交给模型。
- [x] 识别清单和锁文件，验证嵌套目录、并发项目、权限边界和中断恢复。

**使用** 每次任务默认从项目根目录开始。需要在子项目工作时，在同一条消息中输入两行，路径相对项目根目录，可含空格。

```text
/cwd packages/ui
修改 input.css，运行相关测试并汇报结果
```

**作用范围** [项目 Agent](../../src/main/projectAgent.ts) 依次加载根目录、`packages`、`packages/ui` 的 `AGENTS.md`，跳过缺失层。同一事项以更近的规则为准，其余继承。只沿指定路径加载，不扫描兄弟目录，也不因消息提到某个文件而自动切换目录。规则作为项目资料发送给所选模型，每层最多 8,000 字符，总计 16,000 字符，优先保留近层并提示截断。项目资料不能扩大授权。相对文件路径和宿主命令以任务目录为基准，变更记录仍相对项目根目录。隔离命令沿用原沙箱。

**工具链与验证** 识别 Node.js、Python、Rust、Go、JVM、.NET、Ruby、PHP、C/C++、Swift、Dart 和 Deno 的常见清单或锁文件。仅传文件名与工具链类别，另附 `package.json` 的包管理器、脚本与依赖摘要。识别工具链不会自动执行安装或新增语言命令。[自动验证](../../src/main/runtime/projectVerification.ts) 采用最近一层明确列出的受支持检查，保留上层禁止检查的限制。推断脚本使用工作目录的 `package.json`，优先采用其包管理器声明，再看最近一层 Node 锁文件，缺省用 npm。同层锁文件冲突且无有效声明，或推断为 Bun 时，暂停推断出的脚本并提示核实。

**恢复** [检查点](../../src/main/runtime/projectCheckpoint.ts) 保留原始任务。输入 `/resume` 时复核目录身份、授权、锁文件指示的包管理器和各层指令及包配置的版本。发生冲突时先核对文件，恢复原版本后继续，或用 `/discard` 放弃检查点重新规划。

**验收记录** 运行 `node --test --test-name-pattern="instructions" scripts/test-project-agent.mjs scripts/test-project-recovery.mjs`，8/8 通过。覆盖同名文件、真实 Node 宿主工作目录、规则截断、冲突锁文件、目录联接、子目录受限授权、并发只读项目和恢复时新增指令。类型检查和构建通过，恢复 13/13，执行内核 10/10，系统 95/95，变更集 20/20，固定编码回放 30/30。项目测试 80/81，修改前 74/75，唯一失败均为 GLM-5.3 思考参数用例返回 HTTP 400（1210）。模型请求使用模拟或固定回放，未验证真实模型对规则的遵循率。

### P1-9 事件回放

- [x] 关联项目运行、模型轮次、工具步骤、审批、文件变更、基线和检查回执。
- [x] 支持按失败步骤查询，重启后继续查看同一运行，按会话隔离并脱敏导出。

**使用** 在原项目对话中单独发送以下命令。方括号表示可选参数，输入时去掉方括号。即使存在待恢复的检查点也可查询。查询不请求模型、不执行工具、不改变检查点。

| 命令 | 结果 |
| --- | --- |
| `/replay` | 查看最近一次运行的结束状态、最近 6 条异常和最后 60 条事件。异常可能已在后续步骤修复 |
| `/replay list` | 按最近活动时间列出当前对话的运行 ID 和最后事件 |
| `/replay 运行ID [步骤号]` | 查看指定运行，或聚焦一次调用及关联的验证。步骤号取自“步骤”一栏，行首的 # 编号是事件序号 |
| `/replay export [运行ID]` | 通过系统保存窗口导出该次运行保留的全部事件，默认选最近一次。请选择新文件名，已有文件不会被覆盖 |

**排查示例** 若检查步骤 5 返回退出码 1，并标明关联修改步骤 3，先查看同一运行的基线，再用 `/replay 运行ID 3` 核对审批、变更和后续检查。用 `运行ID:步骤号` 对照本机 `project-tool` 日志里的 `stepId`，按运行 ID 和轮次对照 `project-model`。轮次 0 表示首次推理前的准备操作。恢复待执行队列标为 `queue`，沿用原运行 ID。若要实际继续任务，请另用 `/resume`。

**存储与隐私** [项目 Agent](../../src/main/projectAgent.ts) 通过[回放模块](../../src/main/runtime/projectReplay.ts) 写入 SQLite 的 `project_events`，独立于活动检查点。每个项目对话保留最近 30 次运行，每次最多 1,000 条事件，删除对话时一并清理。没有结束事件时提示可能中断。记录失败不会触发工具重试。旧任务、普通聊天和后台任务不补录。

写入和导出都按字段白名单筛选。保留时间、运行和变更 UUID、轮次、步骤号、操作类别、状态、耗时、文件数和检查退出码等。排查关联使用内核步骤号，省略供应商调用 ID、提示词、命令原文、路径、源码、输出及异常正文。JSON 中 `issueEvents` 指向异常事件，`incomplete` 标记已检测到的缺失。导出仍含可关联的标识和时间，分享前请核对。脱敏范围限于回放记录，原始日志和检查点仍需单独保护。

**验收记录** 运行 `node --test --test-name-pattern="replay " scripts/test-project-recovery.mjs`，专项 6/6 通过。覆盖模型断线与重启、审批拒绝、缺失文件、真实 Node 检查失败与退出码、污染字段过滤、JSON 写盘与防覆盖、对话隔离、删除和容量上限、记录故障时写入不重复。使用模拟模型，未手动验证 Electron 系统保存窗口。类型检查和生产构建通过，恢复 19/19，内核 10/10，变更集 20/20，存储 14/14，系统 95/95，固定编码回放 30/30。项目测试修改前后均为 80/81，唯一失败是 GLM-5.3 思考参数用例 HTTP 400（1210）。

### P1-1 上下文管理与 P1-8 成本控制

- [x] [项目模型上下文](../../src/main/runtime/modelContext.ts) 为输出、工具定义和图片预留空间，优先保留系统约束、任务目标、项目指令、变更、失败和工具调用配对。长工具参数与结果可被摘录。必要内容超过窗口时停止请求并保留检查点。
- [x] [项目预算](../../src/main/runtime/projectBudget.ts) 按项目对话保存配置，按运行 ID 累计请求与费用。恢复同一运行时沿用已消耗的额度。

在项目对话里单独发送 `/budget` 查看配置。下面的示例会替换当前配置，价格仅作演示。修改时请一并提交要保留的字段。

```text
/budget {"window":32768,"tokens":90000,"requests":8,"milliseconds":180000,"input":1,"output":4,"usd":0.25}
```

| 参数或命令 | 含义 |
| --- | --- |
| `window` | 单次请求的模型窗口，允许 4,096 到 2,000,000。默认本地 32,768，名称以 deepseek、gpt- 或 glm- 开头的在线模型 128,000，其他在线模型 65,536。均为应用默认假设，按实际部署调整 |
| `tokens`、`requests`、`milliseconds` | 每次运行的累计 Token、模型轮次和累计模型耗时上限。连接重试另计，耗时在下一次请求前检查 |
| `input`、`output`、`usd` | 每百万输入和输出 Token 的美元单价及预算上限。设置美元上限必须同时提供两项单价。切换模型后重新配置价格 |
| `/cost`、`/cost 运行ID` | 查询最近一次或指定运行的用量、重试、模型耗时、运行跨度和费用。缺失值标为未知，估计用量和费用另列 |
| `/budget off` | 清除配置。暂停后可先调高预算，再单独发送 `/resume` 继续 |

预算适用于项目 Agent 推理。发起请求前预留估算输入和最大输出。文本采用字符估算，图片每张预留 4,096 Token。供应商分词、缓存、隐藏推理和重试收费可能不同，请以供应商账单为准。事件缺失时有上限的运行会保守暂停。普通对话、后台任务和手动能力探测不计入项目运行费用。

### P1-2 代码语义索引与 P1-4 模型网关

- [x] [CodeIndex](../../src/main/runtime/codeIndex.ts) 使用 TypeScript Language Service 在授权项目内查找 JS/TS 定义和引用。行列从 1 开始，列按 UTF-16 计。每次查询重新读取快照，无需手动刷新。模型也能通过命令工具调用 `definition`、`references`。
- [x] [模型网关](../../src/main/runtime/modelGateway.ts) 统一普通 Agent、项目 Agent、后台工作流的连接配置、超时、取消与能力错误。在线模型复用当前在线配置。Ollama 默认使用 `http://localhost:11434`，可在启动应用前设置 `SAGE_OLLAMA_URL`。后台工作流通过同一服务的 `/v1` 兼容入口调用。

| 命令 | 作用 |
| --- | --- |
| `/symbol definition src/app.ts:12:8` | 定位此处符号的定义 |
| `/symbol references src/lib.ts:3:17` | 列出引用位置，最多显示 200 处 |
| `/lsp definition python src/app.py:10:3` | 调用可选的 [stdio LSP](../../src/main/runtime/lsp.ts)，也可将 definition 换为 references |
| `/probe` | 使用当前 Agent 模型的兼容接口发送一次固定工具探测请求，核对工具名与参数，不执行返回的调用。可能产生模型费用 |

默认索引跳过隐藏目录、链接、依赖和常见产物目录，最多 2,500 个源文件、16 MB、4,000 个目录。不解析项目自定义 tsconfig 别名或第三方类型。外部 LSP 需要宿主授权和逐次确认。在启动应用前将 `SAGE_LSP_COMMAND` 设为 JSON 参数数组，首项为已安装服务器的绝对可执行路径，其余为启动参数。服务器具有宿主进程权限，请只配置可信程序。

### P1-6 Git 操作与 P1-5 独立审查

- [x] [GitService](../../src/main/runtime/gitService.ts) 支持状态、工作区和分支差异、指定文件预览、暂存和提交。
- [x] [独立审查](../../src/main/runtime/codeReview.ts) 只分析差异快照，报告级别、文件、行号、判断理由和新增行证据。审查不调用模型、不编辑仓库，不运行项目测试。

在含 `.git` 目录的项目根目录使用。发送 `/git status` 查看暂存和工作区，`/git diff` 查看相对 HEAD 的工作区差异（包括未跟踪文件），`/git diff main` 查看从与 main 的共同祖先到 HEAD 的差异。相应的审查命令为 `/review` 和 `/review main`。分支审查不含未提交修改。

以下三条消息分别用于预览、暂存和提交。每条消息首行填写动作，其后每行指定一个相对文件路径，路径含空格时无需引号。

```text
/git preview
src/app.ts
src/app.test.ts
```

```text
/git stage
src/app.ts
src/app.test.ts
```

```text
/git commit 修复空输入处理并补齐测试
src/app.ts
src/app.test.ts
```

写操作要求宿主授权和单独确认，按整文件操作。选中的文件存在部分暂存或审批后内容变化时会拒绝。提交使用 `git commit --only`，其他路径保留原暂存状态。仓库钩子和过滤器可能执行，提交失败时检查暂存区。单次最多选择 50 个文件，仅支持常规 UTF-8 文本。差异最多 100 个文件，合计 4 MB，预览最多 60,000 字符。独立审查采用 JS/TS 静态规则，覆盖条件赋值、除零、NaN 比较、动态 HTML、eval、空 catch 和 debugger。未报告问题不能证明业务逻辑正确。

### P1-7 浏览器与 UI 验证

- [x] [受控浏览器](../../src/main/runtime/browserCheck.ts) 使用单独的 Electron 会话和沙箱加载自包含 HTML。关闭 Node 集成，拒绝外部请求、下载和新窗口。通过 [项目命令入口](../../src/main/runtime/projectActions.ts) 单独审批，截图和断言关联运行 ID。

在项目内准备场景文件，例如 `checks/login.json`。页面路径相对项目根目录。下面示例假设页面在首次提交后展示错误，重试后显示成功。

```json
{
  "page": "fixtures/login.html",
  "steps": [
    {"action": "expect", "selector": "#status", "text": "就绪"},
    {"action": "fill", "selector": "#name", "value": "测试用户"},
    {"action": "click", "selector": "#submit"},
    {"action": "expect", "selector": "#status", "text": "失败"},
    {"action": "click", "selector": "#retry"},
    {"action": "expect", "selector": "#status", "text": "成功"}
  ]
}
```

发送 `/ui checks/login.json`。每个场景最多 30 个动作且至少一个断言。加载页面及各步操作后保存截图，首个失败即停止。用 `/replay 运行ID` 查看失败步骤。应用数据目录 `browser-checks/<运行ID>/` 下的 `assertions.json` 和 PNG 不随回放导出，请自行保管和清理。使用模拟数据，避免页面和输入框含真实凭据。本版不支持远程网址、外部资源或需要后端的页面。

### P1 剩余七项验收记录

从 `dev@e4d660a` 开始，在 Windows、Node 24.19.0 验证。以下为最终单次运行结果，修复后复测的用例不重复计数。

| 检查 | 结果与证据 |
| --- | --- |
| `npm run test:coding-p1` | [专项测试](../../scripts/test-project-p1.mjs) 9/9，[Electron 场景](../../scripts/test-coding-browser.mjs) 2/2。覆盖 30 组工具配对压缩、跨文件定位与更新、stdio 服务、审批、初次提交、部分暂存、并发修改、只读审查、过滤器隔离、工具探测与超时取消。实际创建临时仓库、运行 Git 和 Electron，检查截图及断言文件 |
| `npm run test:recovery` | [恢复测试](../../scripts/test-project-recovery.mjs) 22/22。包括 30 条历史消息与大文件读取在 16,384 估算窗口内保留早期约束，费用与 Token 预检、请求额度耗尽、跨重启续跑和未知用量 |
| 项目与模型 | 项目 81/81，消息 18/18，模型设置脚本及其 11 项测试通过。P1-4 统一智谱供应商判断，修改前失败的 GLM-5.3 工具请求用例现已通过 |
| 工程回归 | 类型检查、生产构建通过。执行内核 10/10，后台任务 40/40，可用性 10/10，系统 95/95，存储 14/14，变更集 20/20，知识库 13/13，信任与退出 11/11 |
| 评估边界 | `npm run evals:coding` 固定 SSE 回放 30/30。通用 `npm run evals` 在修改前后均停于 `tool-file-create-001`，未观察到 `write_file` 调度，后续用例未执行。模型及 LSP 协议使用模拟服务，未接真实付费模型或生产语言服务器，未对整套桌面命令逐项人工点验 |

## P2 · 并发、扩展与自动化

| 完成项与估算 | 依赖和实施入口 | 实现与验收 | 主要风险 |
| --- | --- | --- | --- |
| P2-3 工具并行 · 已完成 · 4–7 日 | P0-1、P0-3，`runtime/ToolExecutor.ts` | 独立读取并行，关联写入加锁。验证乱序回执正确配对、取消后不再派发 | 并发冲突 |
| P2-2 工作树隔离 · 已完成 · 7–12 日 | P1-6，GitService、`runtime/projects.ts` | 每个并行编码任务使用独立 Git Worktree。两个任务修改同一文件互不覆盖，清理前保护未合并改动 | 合并冲突 |
| P2-1 子 Agent 委派 · 已完成 · 10–15 日 | P2-2、P1-8，AgentRuntime、`runtime/taskScheduler.ts` | 分配调研、编码和审查任务。独立上下文、权限和预算，父任务能取消子任务并核对结果 | 成本放大和权限扩张 |
| P2-4 MCP 统一注册 · 已完成 · 6–10 日 | P0-1、P0-2，`runtime/mcp.ts`、工具注册表 | 共用权限、回执和预算，保留显式确认。禁用服务后旧调用失效，工具冲突可区分 | 外部工具可信度 |
| P2-5 插件生命周期 · 已完成 · 8–15 日 | P2-4，`skills.ts`、`agentSkillImport.ts` | 声明版本、工具和权限，验证安装、禁用、升级、卸载，升级新增权限需重新确认 | 依赖和权限变更 |
| P2-6 自动化编码 · 已完成 · 5–8 日 | P0-5、P1-9，`runtime/automation.ts`、`taskRunner.ts` | 支持定时审查与测试。重启或重复触发同一计划时不重复写入，失败可追踪 | 无人值守审批 |
| P2-7 本地模型优化 · 已实现，实测待验收 · 6–10 日 | P0-6、P1-4、P1-8，模型网关、`evals/` | 用相同任务比较准确率、时延和资源占用。记录路由依据，本地限定任务不会自动切到云端 | 硬件差异 |

### P2 使用与验收范围

下列命令在项目对话中逐条发送。若存在未完成的编码检查点，先核实 `/checkpoint`，再选择恢复或放弃。不要将审批过的宿主命令视为沙箱。

#### 并行读取、委派与工作树

- [工具调度](../../src/main/runtime/parallelTools.ts) 对白名单内的连续只读工具最多并发 4 个，按输入顺序配对结果。项目会话对连续的简单 `read_text` 请求并发预读 64 KiB 以内的普通文件，仍逐条校验、计入调用预算并生成回执。[文件锁](../../src/main/runtime/fileOperations.ts) 允许多个读者同时进入，写入独占。取消阻止后续派发，已发生的外部操作不会自动撤销。
- [委派](../../src/main/runtime/delegation.ts) 每批 1–6 项，全局最多同时运行 2 项。每项独立请求一次模型，只提供指定文件和任务，不继承整段对话，不向子模型开放 Shell。单项默认 8192 Token，包含输入及输出。父任务先按整批预算预检，再核对唯一原文证据。调研与审查只读，编码只允许替换一段，JS/TS 还检查语法。结论的业务正确性需另行验证。
- [工作树](../../src/main/runtime/worktrees.ts) 要求项目有宿主执行权限和初始提交。每个编码子任务从已提交的 HEAD 创建独立工作树，未提交内容不会复制。创建、写入及应用分别确认。文件用相对路径和正斜线，编码目标为已跟踪、不超过 100 KB 的 UTF-8 普通文件。父任务取消或失败后用 `/tree list` 找回已创建的工作树。

```text
/delegate [{"role":"research","task":"定位超时常量","file":"src/main/runtime/modelGateway.ts","tokens":8192},{"role":"review","task":"检查超时处理","file":"src/main/runtime/modelGateway.ts"}]
/delegate [{"role":"code","task":"完善超时提示","file":"src/main/runtime/modelGateway.ts"}]
/tree list
/tree status ID
/tree apply ID src/main/runtime/modelGateway.ts
/tree remove ID
```

也可用 `/tree create` 单独创建。应用只处理指定文件，要求主目录内容仍匹配工作树基准，应用后仍需在主目录执行验证。应用不会丢弃工作树内的修改，清理前需自行核对并保全改动。有未提交、未跟踪、忽略文件或未合并提交时拒绝移除。

#### MCP 与插件

1. 在插件中心连接本机 HTTP 服务，已有旧连接先刷新以保存工具定义签名。`/mcp list` 查看形如 `mcp:demo:echo` 的工具标识，`/mcp demo 处理这段文本` 只向指定服务发起请求。需要 OpenAI 兼容 Agent 模型。外部工具按网络、写入及删除风险检查，项目还需要宿主权限。每次调用都需确认，禁用再启用也会使旧请求失效。已发送给服务器的操作不能靠禁用撤销。
2. 声明式插件使用项目内的 `SKILL.md`，安装后配置保存在本机，按名称使用。每个插件至多引用一个服务，不加载任意脚本。纯提示词插件可将下列两组列表都改成 `[]`。

```yaml
---
name: demo-helper
description: 通过指定工具回显文本
version: 1.0.0
tools: ["mcp:demo:echo"]
permissions: [network, write, delete]
---
只回显用户指定的文本，说明工具是否成功。
```

3. 发送 `/plugin install demo/SKILL.md` 后可用 `/plugin list`、`/plugin run demo-helper 回显 hello`、`/plugin disable demo-helper`、`/plugin enable demo-helper` 和 `/plugin uninstall demo-helper`。修改版本后用 `/plugin upgrade demo/SKILL.md`。升级展示新增权限，拒绝时保留旧版本。扩展调用使用执行内核的回执与去重，最多 6 轮、12 次调用，项目对话还受 `/budget` 限制。

#### 定时审查与测试

- `/schedule review daily 09:00` 执行本地 Git 差异规则审查。`/schedule test hourly 00:30 checks.js` 在每小时第 30 分钟运行创建时确认的独立脚本。测试仅支持 Windows 隔离 Node 执行，不提供宿主命令回退或完整仓库依赖。脚本内容变动必须重新创建计划。
- `/schedule list` 查看下次时间、最近结果和运行 ID，用 `/replay ID` 查看事件，`/schedule remove ID` 删除计划。客户端运行时按本地时间调度，超过 90 秒的错过时段跳过。派发前先持久化下一次时间，崩溃后不会重跑同一时段，已领取但未完成的任务需核对回放。不会无人值守修改代码。

#### 本地限定与对比评估

- `/local 模型名` 绑定当前项目对话，`/local` 查看，`/local off` 需确认解除。校验回环地址、Ollama 模型元数据、重定向和已禁用模型，核验失败停止推理。限定的是模型路由，不能代替对命令本身的网络隔离。项目推理回放记录路由和窗口依据，物理内存不超过 16 GiB 默认 16384，否则 32768，可用 `/budget {"window":16384}` 指定。
- `npm run evals:local` 对相同的 24 个非故障任务进行两档固定回放，输出 `out/local-replay.json`。有本地模型后，在 PowerShell 将以下占位名换成已安装且支持工具的模型，再运行真实比较。只访问本机 Ollama，结果另存为 `out/local-models.json`。

```powershell
$env:SAGE_LOCAL_MODELS = '模型A,模型B'
npm run evals:local -- --live
```

报告按模型、窗口列出通过数、每题耗时、模型调用次数、客户端 CPU 时间和任务边界采样的最大 RSS。真实模式额外尝试从 `/api/ps` 读取模型驻留字节和显存。客户端指标包含测试框架、临时仓库和编译开销，不能据此推断模型推理速度或显存峰值。

## 验证与进度记录

按变更范围选择已有命令。新增能力需要补专项用例，现有命令通过只能证明对应回归检查通过。

| 组别 | 场景 | 仓库现有命令 |
| --- | --- | --- |
| A | 编码与变更 | `npm run typecheck`、`npm run test:runtime`、`npm run test:projects`、`npm run test:changes` |
| B | 权限与隔离 | `npm run test:system`、`npm run test:trust`、`npm run test:readiness` |
| C | 工作流和恢复 | `npm run test:recovery`、`npm run test:tasks`、`npm run test:storage`、`npm run test:workbench` |
| D | 模型与检索 | `npm run test:messages`、`npm run test:model-settings`、`npm run test:knowledge`、`npm run evals` |
| E | 界面交互 | `npm run test:project-activity-ui`、`npm run test:task-ui`、`npm run test:navigation-ui` |

涉及 UI 时另按 [项目协作约定](../../AGENTS.md) 和 [设计规范](../../DESIGN.md) 检查浅色、深色、1000 × 600、窄内容区和键盘交互。

**建议阶段指标** 在固定样例、相同模型和配置下，单文件任务成功率目标为 95%，跨文件为 85%。成功需同时满足目标断言、变更范围和必要检查。记录成功数与总数，小样本仅作基线。未授权修改、重复写入、覆盖用户修改、未检查却报告通过，任一出现都应阻止该阶段验收。

| 任务编号 | 状态 | 提交或证据 | 检查结果与下一步 |
| --- | --- | --- | --- |
| P0-6 | 已完成 | `aed1b5b` · [评估说明](../../evals/coding/README.md) | 固定回放 60/60，评估器 7/7。真实模型未运行 |
| P0-2 | 已完成（Windows 单文件 Node） | `aeab9b8` · [文件夹权限与隔离](../agent-permissions.md) | 权限专项 5/5，固定回放 30/30。通用宿主终端须单独授权 |
| P0-1 | 已完成 | `e181d59` · [执行内核](../../src/main/runtime/agentRuntime.ts) · [回放测试](../../scripts/test-agent-runtime.mjs) | 专项 10/10，编码回放 30/30。三项既有失败见上文 |
| P0-3 | 已完成 | `e4964aa` · [变更集](../../src/main/runtime/changeSet.ts) · [验收测试](../../scripts/test-code-changes.mjs) | 变更 20/20，编码回放 30/30，项目组保留一项既有失败 |
| P0-4 | 已完成 | `96ad9d8` · [验证计划与回执](../../src/main/runtime/projectVerification.ts) · [验收测试](../../scripts/test-project-agent.mjs) | 专项 13/13，编码回放 30/30，两项既有失败见上文 |
| P0-5 | 已完成 | `3b01807` · [检查点](../../src/main/runtime/projectCheckpoint.ts) · [恢复测试](../../scripts/test-project-recovery.mjs) | 专项 12/12，固定回放 30/30。P0 已完成 |
| P1-3 | 已完成 | `cfb07df` · [指令加载](../../src/main/runtime/projectInstructions.ts) · [项目测试](../../scripts/test-project-agent.mjs) | 指令相关 8/8，固定回放 30/30，项目组保留一项既有失败 |
| P1-9 | 已完成 | `b9ea16b` · [事件回放](../../src/main/runtime/projectReplay.ts) · [验收测试](../../scripts/test-project-recovery.mjs) | 专项 6/6，固定编码回放 30/30，项目组当时保留一项既有失败，已在 P1-4 修复 |
| P1-1 | 已完成 | `9808bce` · [上下文管理](../../src/main/runtime/modelContext.ts) | 长对话、变更与异常摘要、配对和窗口限制通过 |
| P1-2 | 已完成 | `9808bce` · [CodeIndex](../../src/main/runtime/codeIndex.ts) · [LSP](../../src/main/runtime/lsp.ts) | 跨文件定义、引用、编辑刷新、外部服务授权通过 |
| P1-4 | 已完成 | `9808bce` · [模型网关](../../src/main/runtime/modelGateway.ts) | 连接、探测、超时、取消和 GLM-5.3 回归通过 |
| P1-6 | 已完成 | `9808bce` · [GitService](../../src/main/runtime/gitService.ts) | 首次提交和混合暂存仓库均只提交指定文件 |
| P1-5 | 已完成 | `9808bce` · [只读审查](../../src/main/runtime/codeReview.ts) | 工作区与分支植入缺陷准确定位，仓库文件、HEAD 与索引保持不变 |
| P1-7 | 已完成 | `9808bce` · [浏览器验证](../../src/main/runtime/browserCheck.ts) | Electron 2/2，覆盖失败重试与失败截图 |
| P1-8 | 已完成 | `9808bce` · [预算和用量](../../src/main/runtime/projectBudget.ts) | 预算暂停、恢复与估算分列通过。P1 完成 |
| P2-3 | 已完成 | `0e496b2` · [调度](../../src/main/runtime/parallelTools.ts) · [文件锁](../../src/main/runtime/fileOperations.ts) | 乱序配对、取消、共享读和写入排队通过 |
| P2-2 | 已完成 | `0e496b2` · [工作树](../../src/main/runtime/worktrees.ts) | 两个临时工作树修改相同路径，验证独立应用、主目录冲突和未合并保护 |
| P2-1 | 已完成 | `0e496b2` · [委派](../../src/main/runtime/delegation.ts) | 三种角色、预算预留、父任务取消、错误证据及越权输出拦截通过 |
| P2-4 | 已完成 | `0e496b2` · [MCP](../../src/main/runtime/mcp.ts) | 本机 SDK 测试覆盖同名工具、拒绝、批准及审批中禁用后重新启用 |
| P2-5 | 已完成 | `0e496b2` · [插件](../../src/main/runtime/plugins.ts) | 安装、拒绝新增权限、确认升级、禁用、启用、旧版本失效与卸载通过 |
| P2-6 | 已完成 | `0e496b2` · [编码计划](../../src/main/runtime/codingSchedules.ts) | 模拟时钟与执行器验证重复触发、重启、脚本变化、授权变化和失败回放 |
| P2-7 | 已实现，待真实模型验收 | `0e496b2` · [本地路由](../../src/main/runtime/localRoute.ts) · [对比脚本](../../scripts/compare-local-models.mjs) | 会话重启保留绑定，模拟 Ollama 原生协议通过。补测真实模型后再判定性能 |

### P2 验证记录

在 Windows、Node 24.19.0 上，以 `dev@2d4489c` 为修改前基线。下表为 `0e496b2` 的最终固定回放，每档一次，期间同时运行工程回归。两档使用相同的预制 SSE 回答，数据仅用于检查评估链路，不能用于选择真实模型或窗口。

| 客户端窗口 | 通过 | 每题平均耗时 | 客户端 CPU 总时间 | 采样最大 RSS |
| --- | ---: | ---: | ---: | ---: |
| 16384 | 24/24 | 1275 ms | 27001 ms | 546 MiB |
| 32768 | 24/24 | 1103 ms | 22015 ms | 549 MiB |

- `npm run test:coding-p2` 11/11，覆盖 [P2 专项](../../scripts/test-project-p2.mjs) 和 [MCP](../../scripts/test-mcp.mjs)。`npm run evals:coding` 30/30。类型检查和生产构建通过。
- 项目 81/81、恢复 23/23、执行内核 10/10、后台任务 40/40、变更集 20/20、系统 95/95、信任与退出 11/11、存储 14/14、消息 18/18、可用性 10/10。P1 专项 9/9，浏览器场景 2/2。
- `npm run test:workbench` 的 Node 测试 8/8，Electron UI 在修改前后均未找到 `details[aria-label="项目执行过程"]`，读取 `.open` 失败。尚未逐条人工点验桌面命令。
- 本机找不到 Ollama 命令，访问 `127.0.0.1:11434/api/tags` 超时。真实评估需要运行中的回环 Ollama 服务及本机已安装的工具调用模型。未将测试数据发送给云端。
