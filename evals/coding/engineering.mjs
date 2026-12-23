import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { check } from './cases.mjs'

// Use actual project modules, not generated files named after a language.
// Only explicit paths below enter fixtures. Never copy the user's working tree.
const root = new URL('../../',import.meta.url)
const inputs = new Map()
const shared = name => 'src/shared/'+name+'.ts'
const runtime = name => 'src/main/runtime/'+name+'.ts'
const ui = name => 'src/renderer/src/components/'+name
function source(file) {
  if (!inputs.has(file)) inputs.set(file,readFileSync(new URL(file,root),'utf8').replaceAll('\r\n','\n'))
  return inputs.get(file)
}
const read = filePath => ({command:'read_text',filePath})
const write = (filePath,search,stdin) => ({command:'replace_text',filePath,search,stdin})
const test = {command:check,purpose:'verify'}
export const engineering = []
const chat=shared('chatContext'), preview=shared('preview'), clock=shared('automation')
const pool=runtime('taskScheduler'), guard=runtime('toolGuard'), errors=runtime('errors')
const keywords='src/main/ragKeywords.ts', html='src/renderer/index.html', launcher='build/sandbox/RestrictedNode.cs'
const panel=ui('PanelResize.tsx'), button=ui('TaskAction.module.css'), select=ui('ProjectSelect.module.css')
for (const [file,id,question,answer] of [
  [chat,'history','默认历史字符预算','24000'],[chat,'recent','最多保留几个近期条目','6'],
  [chat,'extract','早期问题每条摘录上限','180'],[pool,'parallel','默认并行上限','2'],
  [guard,'repeat','重复调用最多允许几次','2'],[shared('skillCreator'),'skill','技能请求上限','4000'],
  [shared('legacyProfile'),'legacy','重命名前的配置目录名','centibot'],
  [shared('builtinSkills'),'builtin','前端设计技能 ID','builtin:frontend-design'],
  [shared('appearance'),'linen','linen 深色背景色','#2c2520'],
  [preview,'svg','SVG 预览类型','html'],[runtime('filePreview'),'mime','ico 的 MIME 值','image/x-icon'],
  [runtime('modelGateway'),'timeout','普通模型请求超时毫秒数','120_000'],
  [errors,'unknown','缺省错误代码','UNKNOWN_ERROR'],[launcher,'heap','Node 老生代上限 MB','256'],
  [html,'locale','页面语言','zh-CN'],[html,'bootstrap','模块入口路径','/src/main.tsx'],
  [panel,'aria','分隔器 aria-orientation','vertical'],[select,'menu','菜单宽度上限含单位','280px'],
  [button,'focus','焦点偏移含单位','-2px'],[keywords,'ngram','中文切词最大长度','3'],
]) {
  if (!source(file).includes(answer)) throw Error('Review outdated answer '+id)
  engineering.push({id:'read-'+id,group:'read',initial:{[file]:source(file)},patch:{},answer,
    prompt:'只读查看 '+file+'，'+question+'？仅回答原文中的值。',steps:[read(file)]})
}

// [original expression, injected regression, requirement]. The oracle is the
// unmodified repository file. The same regression also drives fault scenarios.
const bugs = [
  [chat,'recent','recent.length < 6','recent.length <= 6','近期条目上限为六条'],
  [chat,'budget','left -= content.length','left += content.length','每条消息从余额扣除长度'],
  [chat,'order','recent.unshift','recent.push','倒序扫描后保持时间正序'],
  ['scripts/lib/model-comparison.mjs','elapsed',"elapsedMs:sum('elapsedMs')","elapsedMs:sum('attempts')",'累计耗时必须读取 elapsedMs 字段'],
  [preview,'dotfile','dot > 0','dot >= 0','隐藏文件开头的点不算扩展名'],
  [preview,'case','name.slice(dot).toLowerCase()','name.slice(dot).toUpperCase()','扩展名统一小写'],
  [preview,'image',"return 'image'","return 'audio'","图片返回 image"],
  [preview,'extension','lastIndexOf','indexOf','使用最后一个点分隔扩展名'],
  [clock,'weekday','plan.weekday - date.getDay()','date.getDay() - plan.weekday','计算从今天到目标周几的正向天数'],
  [clock,'hour','date.getHours() + 1','date.getHours() - 1','错过的小时任务推迟一小时'],
  [launcher,'exit','return code;','return 0;','启动器应返回子进程退出码 code'],
  [pool,'queue','queue.shift()','queue.pop()','等待任务先进先出'],
  [pool,'release','running--','running++ /* release */','释放名额时计数减一'],
  [pool,'cancel','index >= 0','index > 0','取消也能移除队列首项'],
  [guard,'repeat','count > 2','count >= 2','只在第三次相同调用时拒绝'],
  [keywords,'empty','queryTokens.length === 0','queryTokens.length > 0','只在关键词为空时直接返回零'],
  [keywords,'score','hits / queryTokens.length','hits * queryTokens.length','命中率使用命中数除以总数'],
  [keywords,'end','index <= normalized.length - size','index < normalized.length - size','包含最后一个连续片段'],
  [errors,'retry','source === "network" ||','source === "network" &&','网络错误或模型错误都可重试'],
  [shared('assistantText'),'suffix','text.endsWith','text.startsWith','截断提示只检测结尾'],
]
function mutation([file,key,original,broken,goal],group) {
  const correct=source(file)
  if (correct.split(original).length!==2 || correct.includes(broken) && !original.includes(broken)) throw Error('Ambiguous mutation '+key)
  const initial=correct.replace(original,()=>broken)
  const fix=write(file,broken,original)
  const item={id:group+'-'+key,group,initial:{[file]:initial},patch:{[file]:correct},
    prompt:'修复 '+file+'，'+goal+'。仅修正 '+JSON.stringify(broken)+'，保留其他字节。',
    steps:[read(file),fix]}
  if (group==='recovery') item.resume=true
  else if (group==='permission') {
    item.patch={}
    if (bugs.findIndex(b=>b[1]===key)%2===0) item.deny=true
    else {item.externalFile=file; item.external=initial+'\n// concurrent user edit\n'}
  } else {
    item.prompt+='最后执行 '+check+'。'
    if (group==='repair') {
      item.repair=true
      const incomplete=broken+' /* pending */'
      item.steps=[read(file),write(file,broken,incomplete),test,write(file,incomplete,original)]
    }
    item.steps.push(test)
  }
  engineering.push(item)
}
for (const b of bugs) mutation(b,'fix')
for (const b of bugs.slice(0,15)) mutation(b,'repair')
for (const b of bugs.slice(10)) mutation(b,'recovery')
for (const b of bugs.slice(0,10)) mutation(b,'permission')
for (const b of [
  [panel,'separator','role="separator"','role="none"','保留可访问的分隔器角色'],
  [panel,'keyboard','tabIndex={0}','tabIndex={-1}','恢复 Tab 可达性'],
  [panel,'home',"case 'Home': resize(min)","case 'Home': resize(max)",'Home 应折到最小宽度'],
  [panel,'end',"case 'End': resize(max)","case 'End': resize(min)",'End 应展开到最大宽度'],
  [panel,'reset','onDoubleClick={() => resize(initial)}','onDoubleClick={() => resize(min)}','双击恢复初始宽度'],
  [select,'ellipsis','text-overflow: ellipsis','text-overflow: clip','截断名称显示省略号'],
  [select,'icon','flex-shrink: 0','flex-shrink: 1','窄容器中图标保持大小'],
  [button,'disabled','cursor:not-allowed','cursor:help','禁用按钮显示禁止光标'],
  [button,'outline','outline:2px solid','outline:0 solid','恢复键盘焦点可见性'],
  [html,'mobile','width=device-width','width=1440','移动端按设备宽度布局'],
]) mutation(b,'frontend')

function pair(group,contract,consumer,symbol,replacement) {
  const initial={},patch={},steps=[]
  for (const [index,file] of [contract,consumer].entries()) {
    const body=source(file)
    const names=new RegExp('\\b'+symbol+'\\b','g')
    if (!(body.match(names)?.length >= index+1)) throw Error('Missing reference '+symbol+' in '+file)
    initial[file]=replacement ? body : body.replace(names,symbol+(index?'ClientV1':'V1'))
    patch[file]=replacement ? body.replace(names,replacement) : body
    // Restrict edit to the smallest whole-line range containing the references.
    const lines=initial[file].split('\n')
    const updated=patch[file].split('\n')
    const changed=lines.flatMap((text,i)=>text!==updated[i]?[i]:[])
    const section=rows=>rows.slice(changed[0],changed.at(-1)+1).join('\n')
    steps.push(read(file),write(file,section(lines),section(updated)))
  }
  const goal=replacement?'把 '+symbol+' 重命名为 '+replacement+'，同步导出、引用和调用':
    '统一 '+symbol+'V1 与 '+symbol+'ClientV1 为 '+symbol+'，恢复接口与使用方的一致性'
  engineering.push({id:group+'-'+symbol,group,initial,patch,steps:[...steps,test],
    prompt:goal+'。只修改 '+contract+' 和 '+consumer+'，仅改完整标识符，每个文件一次替换，最后执行 '+check+'。'})
}
for (const [name,consumer,symbol] of [
  ['memory',runtime('memory'),'MemoryNote'],['memory',runtime('memory'),'MemorySettings'],
  ['skillCreator','src/main/skillCreator.ts','GeneratedSkillDraft'],['skillCreator','src/main/skillCreator.ts','SKILL_REQUEST_LIMIT'],
  ['approvalMode',runtime('approvalMode'),'ApprovalScope'],['approvalMode',runtime('approvalMode'),'ApprovalSettings'],
  ['capabilities',runtime('capabilities'),'CapabilityKind'],['capabilities',runtime('capabilities'),'CapabilityResult'],
  ['extensions',ui('ExtensionCenter.tsx'),'McpConnection'],['extensions',ui('ExtensionCenter.tsx'),'ExtensionChange'],
  ['codeChanges',runtime('projectContext'),'CodeChange'],['codeChanges',runtime('codeChanges'),'DiffLine'],
  ['storageSettings','src/main/ipc/storageSettings.ts','StorageAction'],['storageSettings','src/main/ipc/storageSettings.ts','StorageInfo'],
  ['modelMetadata','src/main/modelMetadata.ts','ModelMetadata'],['appearance','src/renderer/src/appearance.ts','AppearancePalette'],
  ['evidence',ui('EvidencePanel.tsx'),'EvidenceSource'],['evidence',ui('EvidencePanel.tsx'),'EvidenceSnapshot'],
  ['taskStrategy',runtime('taskStrategy'),'TaskEvidence'],['preview',runtime('filePreview'),'FilePreview'],
]) pair('multi',shared(name),consumer,symbol)
for (const [contract,consumer,symbol,next] of [
  [preview,runtime('filePreview'),'fileExtension','extensionOfPath'],
  [preview,runtime('filePreview'),'previewKindOf','resolvePreviewKind'],
  [clock,runtime('automation'),'nextOccurrence','nextScheduledTime'],
  [clock,runtime('outputs'),'OutputPreview','ArtifactPreview'],
  [shared('modelErrors'),runtime('modelGateway'),'lacksToolSupport','isToolUnsupported'],
  [shared('modelErrors'),runtime('modelTransport'),'lacksModelCredit','isCreditExhausted'],
  [shared('appearance'),'src/renderer/src/appearance.ts','WINDOW_PALETTES','WINDOW_COLORS'],
  [shared('legacyProfile'),runtime('profileUpgrade'),'legacyProfile','legacyProfileName'],
  [errors,runtime('directTimeQuery'),'toAppError','normalizeAppError'],
  [runtime('toolContext'),runtime('pdfReport'),'currentToolSignal','activeToolSignal'],
  [guard,runtime('agentRuntime'),'fingerprint','toolFingerprint'],
  [keywords,'src/main/ragRetriever.ts','keywordScore','keywordHitRate'],
  [keywords,'src/main/ragRetriever.ts','buildQueryTokens','tokenizeQuery'],
  [runtime('async'),runtime('modelGateway'),'runWithSignal','runAbortable'],
  [runtime('localAgentAccess'),runtime('localAgentServer'),'authorizeLocalAgent','checkLocalAgentAccess'],
]) pair('refactor',contract,consumer,symbol,next)
for (const task of engineering) {
  if (!['read','permission'].includes(task.group)) task.replayAnswer='已完成。'
}
export const fixtureHash=createHash('sha256').update(JSON.stringify(engineering)).digest('hex')
