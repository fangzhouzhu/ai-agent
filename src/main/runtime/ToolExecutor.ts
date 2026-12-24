import { executionTimeout } from './agentRuntime';
import { allTools } from "../tools";
import { toolPolicies, type ToolPolicy } from "../tools/policy";
import { toAppError } from "./errors";
import { createTraceId, previewTraceValue, recordTrace } from "./trace";
import { runWithSignal } from './async';
import { withToolSignal } from './toolContext';
import { assertToolAllowed, requiresToolConfirmation } from './toolPermissions';
import { prepareFileOperation, validateFileOperation, withFileOperationLock } from './fileOperations';
import { captureCodeBefore, recordCodeChanges } from './codeChanges';
import { hasTrustedProjectAccess } from './workspaces';
import { currentApprovalScope, resolveApprovalRequirement } from './approvalMode';

export type ToolApprovalRequest = {
  toolName: string;
  args: unknown;
  policy?: ToolPolicy;
  preview?: string;
};

export type ToolExecutionOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
  beforeInvoke?: () => Promise<void>;
  confirm?: (request: ToolApprovalRequest) => Promise<boolean>;
};

export type ToolExecutionResult = {
  status: 'completed' | 'cancelled';
  toolName: string;
  args: unknown;
  result: string;
  durationMs: number;
  policy?: ToolPolicy;
};

export async function executeTool(
  toolName: string,
  args: unknown,
  options: ToolExecutionOptions = {},
): Promise<ToolExecutionResult> {
  const traceId = createTraceId();
  const startedAt = Date.now();
  const policy = toolPolicies[toolName];

  recordTrace({
    type: "tool_start",
    traceId,
    tool: toolName,
    args,
    at: startedAt,
  });

  try {
    options.signal?.throwIfAborted();
    assertToolAllowed(toolName);
    const tool = allTools.find((item) => item.name === toolName);
    if (!tool) {
      throw new Error(`工具 ${toolName} 不存在`);
    }
    // Bind approval to a validated private copy, rather than mutable model args.
    const snapshot = JSON.parse(JSON.stringify(args ?? {}));
    let validatedArgs;
    try {
      validatedArgs = tool.schema && 'parse' in tool.schema && typeof tool.schema.parse === 'function' ? tool.schema.parse(snapshot) : snapshot;
    } catch (error) {
      const issues = (error as { issues?: Array<{ path: (string | number)[]; message: string; received?: string; expected?: string }> }).issues;
      if (!Array.isArray(issues)) throw error;
      const detail = issues.map(issue => `${issue.path.join('.') || '参数'}：${issue.received === 'undefined' ? `缺少必填参数${issue.expected ? `（${issue.expected}）` : ''}` : issue.message}`).join('；');
      throw new Error(`工具 ${toolName} 参数校验失败：${detail}。请按当前工具定义补齐参数，不要混用其他工具的字段。`);
    }
    const filePlan = prepareFileOperation(toolName, validatedArgs);
    const invocationArgs = filePlan?.args ?? validatedArgs;
    const changesExisting = filePlan?.accesses.some((item, index) => item.access !== 'read' && filePlan.states[index] !== 'missing');
    let confirmed = false;

    const deletes = filePlan?.accesses.some(item => item.access === 'delete');
    // Only skip the generic write prompt for validated new task outputs.
    // The outer policy still enforces ask mode and the file plan is rechecked under lock.
    const createsTaskOutput = filePlan?.mutates && !changesExisting && !deletes &&
      policy?.requiresConfirmation === false && policy.risk.every(risk => risk === 'read' || risk === 'write') &&
      currentApprovalScope() === 'task';
    const needsApproval = () => resolveApprovalRequirement(policy?.risk ?? [], Boolean(deletes ||
      (!createsTaskOutput && (requiresToolConfirmation(toolName) || changesExisting) && !(filePlan && hasTrustedProjectAccess()))));
    if (needsApproval()) {
      if (!options.confirm) throw new Error(`工具 ${policy.displayName || toolName} 需要用户确认，当前执行入口不支持确认。`);
      const approved = await runWithSignal(() => options.confirm!({ toolName, args: JSON.parse(JSON.stringify(invocationArgs)), preview: filePlan?.preview, policy: policy && { ...policy, requiresConfirmation: true } }), { signal: options.signal });
      if (!approved) {
        const result = `已取消${policy.displayName || toolName}`;
        const durationMs = Date.now() - startedAt;

        recordTrace({
          type: "tool_end",
          traceId,
          tool: toolName,
          durationMs,
          resultPreview: previewTraceValue(result),
          at: Date.now(),
        });

        return { status: 'cancelled', toolName, args, result, durationMs, policy };
      }
      confirmed = true;
    }

    options.signal?.throwIfAborted();
    const rawResult = await runWithSignal(
      signal => {
        const invoke = async () => {
          signal.throwIfAborted();
          assertToolAllowed(toolName);
          if (needsApproval() && !confirmed) throw new Error('工具确认策略已变化，请重新发起操作。');
          if (filePlan) {
            validateFileOperation(filePlan);
          }
          if (options.beforeInvoke) {
            await options.beforeInvoke();
            signal.throwIfAborted();
            if (filePlan) validateFileOperation(filePlan);
          }
          const before = filePlan ? captureCodeBefore(filePlan) : [];
          const output = await withToolSignal(signal, () => tool.invoke(invocationArgs as Record<string, unknown>, { signal }));
          try { recordCodeChanges(before); }
          catch (error) { return `${String(output)}\n变更预览记录保存失败：${(error as Error).message}。文件操作结果以上述工具返回为准。`; }
          return output;
        };
        return filePlan ? withFileOperationLock(invoke, !filePlan.mutates) : invoke();
      },
      { signal: options.signal, timeoutMs: options.timeoutMs ?? (toolName === 'generate_pptx' ? 300000 : executionTimeout.tool), label: `工具 ${toolName}` },
    );
    const result = String(rawResult);
    const durationMs = Date.now() - startedAt;

    recordTrace({
      type: "tool_end",
      traceId,
      tool: toolName,
      durationMs,
      resultPreview: previewTraceValue(result),
      at: Date.now(),
    });

    return { status: 'completed', toolName, args, result, durationMs, policy };
  } catch (error) {
    recordTrace({
      type: "error",
      traceId,
      error: toAppError(error, "tool", "TOOL_EXECUTION_FAILED"),
      at: Date.now(),
    });
    throw error;
  }
}
