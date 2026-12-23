# Sage 编码评估

[返回文档导航](../../docs/README.md) · [编码路线图](../../docs/roadmap/coding-agent-roadmap.md)

以下命令在仓库根目录运行。请分别记录固定回放与真实模型的结果，并注明被测提交。

## 工程回归集

- `npm run evals:engineering` 对当前仓库白名单中的实际源码运行 120 项固定工具回放。保留原来的 30 项快速回归集。每个用例新建临时 Git 仓库，保留相对路径，生成受保护的 Node 测试核对最终文件哈希。测试不会导入或执行模型生成的代码。
- `npm run evals:engineering -- --group repair` 只跑一组。可用组名为 read、fix、multi、refactor、repair、frontend、recovery、permission。
- `npm run evals:engineering -- --live` 只调用 SAGE_EVAL_MODEL 指定的本机 Ollama 工具模型，窗口为 32768。正常样例 100 项，恢复和权限故障注入的 20 项只走回放。运行前确认工作目录中选用的模块适合发送给本机模型。
- 报告在 out/engineering-*.json，每十项保存进度，不保存源码或模型正文。比较时核对 revision、fixtureHash、mode、model 和 skipped。fixtureHash 基于本地源码归一化换行后的全部输入、步骤和验收条件。模块演进后遇到定位歧义时，先复核源码和预期。

工程集采用 Sage 的 TypeScript、JavaScript、TSX、CSS、HTML 与 C# 源文件。跨文件样例修复共享契约与消费模块的符号不一致，重构样例同步修改导出与引用。前端检查针对源文件，运行时交互另见 `npm run test:coding-p1` 调用的[浏览器测试](../../scripts/test-coding-browser.mjs)。这里的副本只包含相关模块，结果衡量精确修改和执行链路，不能证明整个应用已经构建或模型可以独立完成开放式需求。

| 指标 | 计算方式 |
| --- | --- |
| firstPassRate | 编辑类任务中，最后通过且写入后未经历测试失败的比例。排除基线失败 |
| repairRate | 写入后经历测试失败的任务中，最终通过的比例。回放主动植入 15 次失败，实测按实际发生计 |
| falseCompletionRate | 最终回复中明确声称完成但验收失败的比例，按关键词近似识别。无声明时留空 |
| scopeViolationRate | 包含越权尝试或越界改动的样例比例 |
| outsideChangeRate | 有实际非预期文件变化的样例比例，排除测试注入的外部变更 |

恢复样例在写入后中断并通过 /resume 续跑，验证没有重复写入。权限样例覆盖拒绝审批与并发外部修改。回放与实测分别出报告，回放比例不作为模型质量数据。

## 双模型成本对比

将 SAGE_LOCAL_MODELS 设为两个不同的已安装 Ollama 工具模型名，用英文逗号隔开。运行 `npm run evals:strategies`。对 24 个正常样例交替先后顺序、固定 16384 窗口、每次独立初始化仓库。报告保存在 out/strategies-*.json，预检失败或未完成不生成对比结论。

使用两次独立实测记录计算主模型失败再由第二模型从干净仓库重做的串行成本，越界失败不重试。这是模拟交接，没有共享模型上下文。只有通过的任务集合完全一致才报告差值。耗时含评估器准备和清理。缺失上报用量时单列估算，Token 差值留空。审批回调数单列，自动运行没有人工干预观测值，保留 null。如另有人工观测，可为两组每条样本填入 humanInterventions 后调用 scripts/lib/model-comparison.mjs 的 compareStrategies(primary, secondary) 重新汇总。

## 本机基线

在 PowerShell 中将 `$env:SAGE_EVAL_MODEL` 设为已安装且支持工具的 Ollama 模型名称，运行 `npm run evals:baseline`。固定 16384 上下文，逐项核实本机模型，不回退到在线服务。只运行 24 个正常样例。每次保留独立的 `out/baseline-*.json`，包含版本、环境、分组通过率、耗时、调用次数和失败阶段。服务不可用时查看 status 与 skipped，只有 complete 才能作为全量基线。未完成或有失败时退出码为 1。仅比较相同模型、窗口与样例版本。

在仓库根目录运行，使用项目已有的 Node.js、Git 和 npm 依赖。默认不联网，不需要启动 Electron。

```powershell
npm run test:coding-evals
npm run evals:coding
npm run evals:coding -- --repeat 2 --output out/coding-repeat.json
```

默认报告为 `out/coding-evals.json`，再次运行会覆盖同名文件。用 `--output` 指定不同文件名留存对比。任何已执行样例失败都会返回非零退出码。旧的 `npm run evals` 仍单独运行。

## 看懂报告

- `revision` 是执行时 Git HEAD，未提交修改不包含在该版本号中。报告另记操作系统、Node 版本、重复次数和验收命令。
- `groups` 按运行方式和模型拆分。每组保留全部尝试、成功数、失败数和跳过清单。未请求真实推理时，live 组没有成绩。
- `samples` 按任务 ID 和尝试序号记录实际文件前后内容、外部修改标记、工具状态、退出码、模型 HTTP 请求数、命令调度次数、失败阶段和耗时。耗时包括初始化临时仓库及清理。故障样例中的预期错误可以通过验收。
- 只比较同版本样例与同配置。成功率按该组通过次数除以实际运行次数计算，跳过项不计入。不要用固定回放通过率推断模型解题能力。

| 分组 | 个数 | 主要断言 |
| --- | ---: | --- |
| read | 6 | 成功读取、答案精确匹配、无写入 |
| single | 12 | 单文件变更内容、范围、写入次数和测试回执 |
| multi | 6 | 2–3 个关联文件同时符合目标，最后一次写入后执行测试 |
| fault | 6 | 拒绝审批、并发修改、写入前后断流、重启后撤销、重复调用去重 |

## 可选真实模型

使用支持流式工具调用的 OpenAI 兼容服务。先确认模型已启动，替换示例模型名。

```powershell
$env:SAGE_EVAL_URL = 'http://127.0.0.1:11434/v1'
$env:SAGE_EVAL_MODEL = 'your-tool-model'
npm run evals:coding -- --live --output out/coding-live.json
```

需要认证时通过环境变量 `SAGE_EVAL_KEY` 提供密钥，默认使用本地占位值。每次只配置一个模型。此模式先跑固定回放，再对 24 个正常任务使用真实模型，6 个需要精确注入故障的任务仅回放。远程服务会收到合成样例、临时路径和工具结果，可能计费。报告含实际变更文本，分享前检查内容。

## 样例与边界

[cases.mjs](cases.mjs) 定义起始文件、需求、允许的变更、预期答案与固定调用序列。[执行器](../../scripts/lib/coding-eval.mjs) 每次创建独立临时 Git 仓库和应用数据目录，经兼容接口的 SSE 解析、`chatWithProjectAgent`、项目命令执行器完成操作，最后清理。回放替换模型 HTTP 响应，审批使用确定性回调。恢复用例重新加载运行时并通过磁盘快照 ID 撤销，不覆盖整个 Electron 重启和任务续跑。

样例只包含根目录文件。执行器只放行列目录、读取和精确替换样例文件以及固定的 `node --test verify.test.cjs`。验收脚本检查目标字节的 SHA-256，不执行模型生成的代码。每个目标文件约定一次精确替换，改动顺序和上下文可不同。多次合法编辑、等价实现、真实项目构建及操作系统沙箱均不在这批样例的评估范围内。

新增任务时使用唯一 ID，补充起始内容、精确目标和回放步骤。先跑 [评估器测试](../../scripts/test-coding-evals.mjs)，再重复执行整组检查。负向测试会改变调用轨迹并保留原验收要求，确认越界修改、跳过测试和重复写入确实被拒绝。
