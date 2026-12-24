import { execFile } from 'node:child_process'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { currentToolSignal } from '../toolContext'

// Only a newly serialized, macro-free presentation is staged here. Never open
// paths supplied by the renderer or by a model in the Office automation host.
const exportScript = String.raw`
$ErrorActionPreference = 'Stop'
$app = New-Object -ComObject PowerPoint.Application
$doc = $app.Presentations.Open((Join-Path $env:SAGE_SLIDE_STAGE 'source.pptx'), -1, 0, 0)
try {
  $width = [int](720 * $doc.PageSetup.SlideWidth / $doc.PageSetup.SlideHeight)
  foreach ($slide in $doc.Slides) {
    foreach ($shape in $slide.Shapes) {
      if ($shape.HasTextFrame -eq -1 -and $shape.TextFrame.HasText -eq -1) {
        $range = $shape.TextFrame.TextRange
        if ($range.BoundHeight -gt ($shape.Height + 3) -or $range.BoundWidth -gt ($shape.Width + 3)) {
          Write-Output $slide.SlideIndex
        }
      }
    }
    $slide.Export((Join-Path $env:SAGE_SLIDE_STAGE ($slide.SlideIndex.ToString()+'.jpg')), 'JPG', $width, 720)
  }
} finally {
  $doc.Close()
}
`
export async function nativePreview(bytes: Buffer, dir: string, key: string, count: number) {
  if (process.platform !== 'win32' || !process.versions.electron || process.type !== 'browser') return []
  const signal = currentToolSignal()
  const stage = await fs.mkdtemp(join(dir,'export-'))
  try {
    await fs.writeFile(join(stage,'source.pptx'),bytes,{flag:'wx'})
    const exe = join(process.env.SystemRoot || 'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe')
    const {stdout} = await promisify(execFile)(exe,['-NoProfile','-NonInteractive','-Command',exportScript],{
      windowsHide:true, timeout:90000,signal,env:{...process.env,SAGE_SLIDE_STAGE:stage},
    })
    const overflow = [...new Set(stdout.trim().split(/\s+/).map(Number).filter(n=>n>0 && n<=count))]
    if (overflow.length) return overflow
    await fs.unlink(join(stage,'source.pptx'))
    await fs.rename(stage,join(dir,key))
  } catch {
    signal?.throwIfAborted()
    // Office may be unavailable, busy, or blocked by organizational policy.
    // The same layout remains available to the built-in preview.
  } finally {
    await fs.rm(stage,{recursive:true,force:true}).catch(()=>{})
  }
  return []
}
