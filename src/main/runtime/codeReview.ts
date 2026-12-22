import ts from 'typescript';
import type { Changes } from './gitService';

export type Finding = { severity: 'P1' | 'P2'; file: string; line: number; reason: string; evidence: string };

// Deliberately independent of the editing loop. Only inspect new lines in the supplied snapshot.
export function review(changes: Changes) {
  const findings: Finding[] = [];
  let scanned = 0;
  for (const { name, lines, after } of changes) {
    if (!after || !/\.[cm]?[jt]sx?$/i.test(name)) continue;
    scanned++;
    const added = new Map(lines.filter(l => l.kind === 'added').map(l => [l.newLine!, l.text]));
    const file = ts.createSourceFile(name, after, ts.ScriptTarget.Latest, true);
    const report = (node: ts.Node, reason: string, severity: Finding['severity'] = 'P1') => {
      const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
      if (added.has(line)) findings.push({ file: name, line, severity, reason, evidence: added.get(line)!.trim().slice(0, 200) });
    };
    const visit = (node: ts.Node) => {
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.EqualsToken && (ts.isIfStatement(node.parent) || ts.isWhileStatement(node.parent)))
          report(node, '条件中赋值会改写变量，并以赋值结果决定分支，请核对是否应使用严格比较。');
        if ([ts.SyntaxKind.SlashToken, ts.SyntaxKind.PercentToken].includes(op) && node.right.getText(file) === '0')
          report(node, '除数为零，数值结果将是 Infinity 或 NaN。');
        if (op === ts.SyntaxKind.EqualsToken && /\.innerHTML$/.test(node.left.getText(file)) && !ts.isStringLiteralLike(node.right))
          report(node, '动态内容直接写入 innerHTML，请核对来源和 HTML 清理。');
        if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(op)
          && [node.left, node.right].some(n => n.getText(file) === 'NaN')) report(node, '与 NaN 直接比较结果恒定，请使用 Number.isNaN。');
      }
      if (ts.isCallExpression(node) && node.expression.getText(file) === 'eval') report(node, 'eval 会把数据作为代码执行，请移除动态执行。');
      if (ts.isCatchClause(node) && !node.block.statements.length) report(node, '空 catch 丢弃失败信息，调用方可能误判成功。', 'P2');
      if (ts.isDebuggerStatement(node)) report(node, '调试语句可能中断正常运行。', 'P2');
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return { findings, scanned };
}

export function reviewReport(changes: Changes) {
  const { findings, scanned } = review(changes);
  return ['只读静态审查 · JS/TS 覆盖 ' + scanned + '/' + changes.length + ' 个变更文件 · ' + findings.length + ' 项发现',
    ...findings.slice(0, 100).map(f => '**' + f.severity + '** ' + f.file + ':' + f.line + ' ' + f.reason + '\n\n    ' + f.evidence),
    '仅检查新增行的赋值条件、除零、NaN、动态 HTML、eval、空异常处理和调试语句。最多展示 100 项，未执行代码。'].join('\n\n');
}
