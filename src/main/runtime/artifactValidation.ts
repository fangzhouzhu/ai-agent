import { literalAnswer, checkTaskText } from './taskRequirements';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Readable } from 'node:stream';
import JSZip from 'jszip';
import { DOMParser } from '@xmldom/xmldom';
import pdfParse from 'pdf-parse';
import { assertWorkspaceAccess } from './workspaces';

export type ArtifactRequirements = { requireFile: boolean; formats: string[] };
export type TaskVerification = {
  checkedAt: number;
  passed: boolean;
  checks: Array<{ path?: string; ok: boolean; message: string }>;
};

// Only explicit output instructions create file requirements. Mentions of input
// documents and ordinary requests to summarize must remain text-capable.
export function resolveArtifactRequirements(prompt: string): ArtifactRequirements {
  if (literalAnswer(prompt) !== undefined) return { requireFile: false, formats: [] };
  const formats = new Set<string>();
  let requireFile = false;
  for (const clause of prompt.split(/[，,。；;！？!?\n]/)) {
    if (/(?:不要|无需|不用|不必|不需要|禁止).*(?:生成|导出|保存|创建|新建|制作|文件|ppt|pdf)|\b(?:do not|don't|no need to)\b/i.test(clause)) continue;
    const action = /生成|导出|保存|创建|新建|写入|制作|交付|提供|给我|整理成|转换[为成]|转为|做(?:一[个份])?|输出[为成]|\b(?:generate|export|save|create|write)\b/i.exec(clause);
    if (!action) continue;
    const output = clause.slice(action.index + action[0].length);
    const patterns: Array<[string, RegExp]> = [
      ['pdf', /\bpdf\b/i], ['pptx', /\bpptx?\b|演示文稿|幻灯片/i],
      ['md', /\bmarkdown\b|\bmd\b/i], ['txt', /\btxt\b|文本文件/i],
      ['json', /\bjson\b/i], ['csv', /\bcsv\b/i],
      ['docx', /\b(?:word|docx)\b/i], ['xlsx', /\b(?:excel|xlsx)\b/i],
    ];
    for (const [format, pattern] of patterns) if (pattern.test(output)) formats.add(format);
    if (/文件|附件|\bfile\b/i.test(output)) requireFile = true;
  }
  return { requireFile: requireFile || formats.size > 0, formats: [...formats] };
}

// Use the tool's confirmed, resolved output path, including spaces. Never infer
// artifacts from paths invented by the model in its final answer.
export function artifactPathFromToolResult(name: string, result: string): string | null {
  const prefixes: Record<string, string> = {
    replace_in_file: '文件内容替换成功', replace_regex_in_file: '正则替换成功', insert_into_file: '文本插入成功',
    generate_pdf: 'PDF 已生成', generate_pptx: 'PPT 已生成',
    write_file: '文件写入成功', append_file: '文件追加成功', write_json: 'JSON 写入成功',
  };
  const prefix = prefixes[name];
  if (!prefix) return null;
  const match = result.match(new RegExp(`^${prefix}[:：]([^\\r\\n]+)`));
  const target = match?.[1].trim();
  return target && path.isAbsolute(target) ? (name === 'insert_into_file' ? target.replace(/（第 \d+ 行，(?:之前|之后)）$/, '') : target) : null;
}

const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_XML_BYTES = 4 * 1024 * 1024;

async function readZipXml(zip: JSZip, name: string, budget: { bytes: number }, signal?: AbortSignal): Promise<Document> {
  const entry = zip.file(name);
  if (!entry) throw new Error(`缺少 ${name}`);
  const chunks: Buffer[] = [];
  let bytes = 0;
  const stream = new Readable().wrap(entry.nodeStream());
  try {
    for await (const chunk of stream) {
      signal?.throwIfAborted();
      const data = Buffer.from(chunk);
      bytes += data.length;
      budget.bytes += data.length;
      if (bytes > MAX_XML_BYTES || budget.bytes > 32 * 1024 * 1024) throw new Error('文档 XML 超过自动验证上限');
      chunks.push(data);
    }
  } finally { stream.destroy(); }
  const xml = Buffer.concat(chunks).toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('不支持带 DTD 或实体声明的文档');
  const fail = () => { throw new Error(`文档 XML 无效：${name}`); };
  const document = new DOMParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(xml, 'application/xml');
  if (!document.documentElement) fail();
  return document;
}

async function validateFormat(target: string, data: Buffer, signal?: AbortSignal): Promise<string> {
  const extension = path.extname(target).toLowerCase();
  if (extension === '.pdf') {
    if (!data.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('PDF 文件头无效');
    // Pass a standalone typed array: the bundled parser can fail to read xref
    // entries when given a Node Buffer directly.
    const parsed = await pdfParse(new Uint8Array(data));
    if (!((parsed.numpages ?? 0) > 0)) throw new Error('PDF 中没有可读取的页面');
    return `PDF 可解析，共 ${parsed.numpages} 页`;
  }
  if (extension === '.pptx') {
    const zip = await JSZip.loadAsync(data);
    if (Object.keys(zip.files).length > 2000) throw new Error('PPTX 条目超过验证上限');
    const budget = { bytes: 0 };
    const types = await readZipXml(zip, '[Content_Types].xml', budget, signal);
    const presentation = await readZipXml(zip, 'ppt/presentation.xml', budget, signal);
    const relations = await readZipXml(zip, 'ppt/_rels/presentation.xml.rels', budget, signal);
    if (types.documentElement.localName !== 'Types' || types.documentElement.namespaceURI !== 'http://schemas.openxmlformats.org/package/2006/content-types' ||
      relations.documentElement.localName !== 'Relationships' || relations.documentElement.namespaceURI !== 'http://schemas.openxmlformats.org/package/2006/relationships') {
      throw new Error('PPTX 包结构无效');
    }
    const overrides = Array.from(types.getElementsByTagNameNS('*', 'Override'));
    const mainType = overrides.some(item => item.getAttribute('PartName') === '/ppt/presentation.xml' && item.getAttribute('ContentType') === 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml');
    const namespace = presentation.documentElement.namespaceURI;
    if (!mainType || presentation.documentElement.localName !== 'presentation' || !namespace ||
      !['http://schemas.openxmlformats.org/presentationml/2006/main', 'http://purl.oclc.org/ooxml/presentationml/main'].includes(namespace)) {
      throw new Error('PPTX 缺少有效的演示文稿或幻灯片');
    }
    const slideIds = Array.from(presentation.getElementsByTagNameNS(namespace, 'sldId'));
    if (!slideIds.length || slideIds.length > 500) throw new Error('PPTX 幻灯片数量为空或超过验证上限');
    const relationships = Array.from(relations.getElementsByTagNameNS('*', 'Relationship'));
    for (const slideId of slideIds) {
      const id = slideId.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') ||
        slideId.getAttributeNS('http://purl.oclc.org/ooxml/officeDocument/relationships', 'id');
      const relation = relationships.find(item => item.getAttribute('Id') === id && /\/slide$/.test(item.getAttribute('Type') ?? ''));
      if (!relation || relation.getAttribute('TargetMode') === 'External') throw new Error('PPTX 幻灯片引用无效');
      const target = relation.getAttribute('Target') ?? '';
      const slide = target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join('ppt', target));
      if (!/^ppt\/slides\/[^/]+\.xml$/.test(slide)) throw new Error('PPTX 幻灯片路径无效');
      const document = await readZipXml(zip, slide, budget, signal);
      if (document.documentElement.localName !== 'sld' || document.documentElement.namespaceURI !== namespace) throw new Error(`幻灯片结构无效：${slide}`);
    }
    return `PPTX 结构检查通过，共 ${slideIds.length} 张幻灯片`;
  }
  if (['.txt', '.md', '.csv', '.json'].includes(extension)) {
    const text = data.toString('utf8').replace(/^\uFEFF/, '');
    if (!text.trim()) throw new Error('文本文件没有有效内容');
    if (extension === '.json') JSON.parse(text);
    return extension === '.json' ? 'JSON 可解析' : '文本内容非空';
  }
  return '文件存在且非空（未验证该格式内部结构）';
}

export async function verifyTaskArtifacts(
  task: { prompt?: string; result: string; outputFiles: string[]; artifactRequirements: ArtifactRequirements },
  signal?: AbortSignal,
): Promise<TaskVerification> {
  signal?.throwIfAborted();
  const checks: TaskVerification['checks'] = checkTaskText(task.prompt ?? '', task.result);
  if (task.prompt && literalAnswer(task.prompt) === undefined) {
    if (/(?:^|[，,。；;\n])\s*(?:请)?(?:修改|编辑|替换|追加到)(?:文件|[^，,。；;\n]*\.\w+\b)/.test(task.prompt) && !task.outputFiles.length)
      checks.push({ ok: false, message: '要求修改文件，但未收到成功写入的工具回执' });
    if (/(?:^|[，,。；;\n])\s*(?:请)?(?:运行|执行)(?:全部|单元|回归)?测试(?:[，,。；;\n]|$)/.test(task.prompt))
      checks.push({ ok: false, message: '任务中心无法验证测试执行结果，请在项目会话中运行并核对测试回执' });
  }
  const validFormats = new Set<string>();
  let validFiles = 0;
  for (const target of [...new Set(task.outputFiles)]) {
    signal?.throwIfAborted();
    try {
      const safePath = assertWorkspaceAccess(target, 'read');
      const stat = await fs.promises.stat(safePath);
      if (!stat.isFile()) throw new Error('目标不是普通文件');
      if (stat.size === 0) throw new Error('文件为空');
      if (stat.size > MAX_FILE_BYTES) throw new Error('文件超过 50 MiB 自动验证上限');
      const data = await fs.promises.readFile(safePath);
      signal?.throwIfAborted();
      const message = await validateFormat(safePath, data, signal);
      signal?.throwIfAborted();
      validFormats.add(path.extname(target).slice(1).toLowerCase());
      validFiles++;
      checks.push({ path: target, ok: true, message });
    } catch (error) {
      signal?.throwIfAborted();
      checks.push({ path: target, ok: false, message: error instanceof Error ? error.message : String(error) });
    }
  }
  if (task.artifactRequirements.requireFile && !validFiles) checks.push({ ok: false, message: '要求交付文件，但没有通过验证的工具产物' });
  for (const format of task.artifactRequirements.formats) {
    if (!validFormats.has(format)) checks.push({ ok: false, message: `缺少通过验证的 .${format} 交付文件` });
  }
  if (!task.result.trim() && !validFiles) checks.push({ ok: false, message: '没有最终文本或有效文件' });
  if (!checks.length) checks.push({ ok: true, message: '已生成文本结果（未自动评判内容质量）' });
  return { checkedAt: Date.now(), passed: checks.every(check => check.ok), checks };
}
