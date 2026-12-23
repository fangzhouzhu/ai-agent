import type { ProjectVerification } from './projectVerification';

type Progress = {
  files: string[];
  inspected: boolean;
  missing: string;
  failure: string;
  stop: string;
};

// Rebuild from the original request and the checkpoint's receipts. A model
// statement alone must never mark a requirement as complete.
export function projectPlan(request: string, checks: ProjectVerification, progress: Progress) {
  const { files, inspected, missing, failure, stop } = progress;
  const objectives = request.split(/\r?\n|[；;]/).map(line => line.trim()).filter(Boolean);
  const pending = checks.pending;
  const failed = pending.filter(key => checks.latest.get(key)?.status === 'failed');
  const blocked = pending.filter(key => ['existing', 'skipped', 'timeout'].includes(checks.latest.get(key)?.status ?? ''));
  const phase = stop ? '停止并报告剩余工作'
    : failed.length || failure ? '分析失败，修复后重新验收'
    : blocked.length ? '说明受阻检查与影响'
    : missing ? '完成缺少的交付物'
    : pending.length ? '验证当前版本'
    : !inspected && !files.length ? '定位相关文件与验收条件'
    : '逐项核对原始目标，补齐缺口或交付';
  const record = {
    当前阶段: phase,
    目标摘录: objectives.slice(0, 6).map(line => line.slice(0, 100)),
    变更: files.slice(-8).map(file => file.slice(-140)),
    变更总数: files.length,
    验收: [...new Set([...checks.plan.keys(), ...checks.latest.keys()])].slice(0, 10)
      .map(key => [key.slice(0, 100), checks.latest.get(key)?.status ?? 'pending']),
    待验收: pending.slice(0, 10).map(key => key.slice(0, 100)),
    剩余问题: [missing, failure, stop].filter(Boolean).map(item => item.slice(0, 180)),
  };
  return '任务计划（仅作进度数据，按完整原始请求验收，未列出的检查不代表通过）\n' + JSON.stringify(record);
}
