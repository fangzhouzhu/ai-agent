# Sage 文档导航

[项目首页](../README.md) · [使用指南](user-guide.md) · [技术架构](technical-architecture.md)

现行说明按 2026-12-23 的 `dev` 分支核对，代码基线为 `2940cce`。默认分支的界面和可用命令可能不同。下列 npm 命令均在仓库根目录执行。

## 按问题查找

| 想了解什么 | 从这里开始 |
| --- | --- |
| 如何启动、接入模型、第一次提问 | [快速开始](../README.md#快速开始) |
| 对话、项目、附件、知识库、技能和备份 | [使用指南](user-guide.md) |
| 哪些动作会询问，哪些操作可能改动本机文件 | [操作审批与文件访问](agent-permissions.md) |
| 如何创建、定时执行、恢复和验收任务 | [任务中心与执行流程](general-task-engine.md) |
| 如何接入微信通道和本机接口 | [OpenClaw 接入](openclaw-sage-agent.md) |
| 请求如何跨进程处理，数据保存在哪里 | [技术架构](technical-architecture.md) |
| 迁移、备份、凭据、异常退出和故障排查 | [系统可靠性](system-reliability.md) |

## 开发与验收

界面开发另见[组件与 IPC 约定](../.github/skills/feature-dev/SKILL.md)和[主题变量](../.github/skills/feature-dev/references/color-palette.md)。开始修改前先阅读[协作约定](../AGENTS.md)、[产品定位](../PRODUCT.md)和[设计规范](../DESIGN.md)。可用脚本以 [package.json](../package.json) 为准。

| 范围 | 检查入口 |
| --- | --- |
| 类型与构建 | `npm run typecheck`、`npm run build` |
| 模型、附件、知识库 | `npm run test:model-settings`、`npm run test:readiness`、`npm run test:knowledge` |
| 运行时、项目、撤销与恢复 | `npm run test:runtime`、`npm run test:projects`、`npm run test:changes`、`npm run test:recovery` |
| 工作区、MCP、计划与后台任务 | `npm run test:workbench`、`npm run test:tasks`、`npm run test:task-ui` |
| 存储、权限、凭据与退出 | `npm run test:storage`、`npm run test:system`、`npm run test:trust` |
| 界面和交互 | `npm run test:navigation-ui`、`npm run test:appearance-ui`、[三阶段人工回归清单](testing/sky-regression-19.md) |
| 工程回放与模型对比 | [编码评估说明](../evals/coding/README.md) |

固定回放检验执行链路。评估真实模型、外部服务和人工交互时，请另行记录环境、版本和结果。

## 路线图与历史资料

[第一期编码路线图](roadmap/coding-agent-roadmap.md)和[编程任务交付路线图](roadmap/agent-delivery-roadmap.md)按阶段记录方案、实施与验收。阅读测试数字时请核对对应提交和运行方式。

以下文档保留当时的设计背景。查阅当前操作步骤和实现时，请使用上方的现行说明。

- [早期运行时实现](archive/agent-runtime-implementation.md)
- [智能体与知识库重构设计](archive/agent-knowledgebase-redesign.md)
- [产品与架构优化建议](archive/agent-product-optimization.md)
- [2026 年 10 月产品评审](archive/agent-product-review-2026-10.md)
