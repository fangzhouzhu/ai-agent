import { build } from 'esbuild'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sage-check-'))
try {
  const bundle = path.join(temp, 'check.cjs')
  await build({ entryPoints: ['src/main/runtime/browserCheck.ts'], bundle: true, platform: 'node',
    external: ['electron'], outfile: bundle })
  const harness = path.join(temp, 'run.cjs')
  fs.writeFileSync(harness, String.raw`
const { app } = require('electron')
const { checkPage, scenario, previewLocalHtml } = require('./check.cjs')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
app.setPath('userData', __dirname)
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  let thumbnail
  assert.match(await previewLocalHtml('<svg width="100" height="30"></svg><script>document.body.innerHTML=""</script>',
    undefined, src => { thumbnail = src }), /SVG 1/)
  assert.match(thumbnail, /^data:image\/jpeg;base64,/)
  assert.equal(require('electron').nativeImage.createFromDataURL(thumbnail).getSize().width, 240)
  await assert.rejects(previewLocalHtml('<svg style="display:none"></svg>'), /SVG/)
  const html = '<input id="name"><button id="submit">Submit</button><div id="status">ready</div><button id="retry">Retry</button>' +
    '<script>const show = x => document.querySelector("#status").innerText=x;document.querySelector("#submit").onclick=()=>show("failed");' +
    'document.querySelector("#retry").onclick=()=>show(document.querySelector("#name").value + " "+ typeof require)</script>'
  const { steps } = scenario.parse({page:'test.html', steps:[
    {action:'expect',selector:'#status',text:'ready'}, {action:'fill',selector:'#name',value:'Ada'},
    {action:'click',selector:'#submit'}, {action:'expect',selector:'#status',text:'failed'},
    {action:'click',selector:'#retry'}, {action:'expect',selector:'#status',text:'Ada undefined'}]})
  for (const id of ['success','failure']) {
    const dir = path.join(__dirname,id)
    const records = await checkPage(id,dir,html,id === 'success' ? steps : [steps.at(-1)])
    assert.equal(records.length,id === 'success'?7:2,JSON.stringify(records))
    assert.equal(records.at(-1).passed,id === 'success')
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'assertions.json'))).runId,id)
    for(const r of records) assert.ok(fs.statSync(path.join(dir,r.screenshot)).size > 100)
  }
  console.log('Browser scenarios passed: 2/2')
  app.exit(0)
}).catch(error => {console.error(error);app.exit(1)})
`)
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  const result = spawnSync(require('electron'), [harness], { env, timeout: 35000, stdio: 'inherit' })
  assert.equal(result.status, 0)
  assert.ok(fs.existsSync(path.join(temp,'failure','1.png')))
} finally { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }) }
