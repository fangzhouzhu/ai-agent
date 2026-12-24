// Run under Electron to exercise native JPEG decoding, cropping and Office export.
const {app,nativeImage} = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const out = fs.mkdtempSync(path.join(os.tmpdir(),'sage-office-'))
app.setPath('userData',out)
app.disableHardwareAcceleration()
app.whenReady().then(async()=>{
  const {createTsLoader} = await import('./lib/load-typescript.mjs')
  const load = createTsLoader({electron:{app,nativeImage}})
  const {writeDeck,preview} = load('src/main/runtime/presentation/render.ts')
  const {layouts} = load('src/shared/presentation.ts')
  const pixels = Buffer.alloc(1200*800*4)
  for(let y=0;y<800;y++) for(let x=0;x<1200;x++){
    pixels.set([80+x/8,30+y/5,40+x*y/6000,255],(y*1200+x)*4)
  }
  const image = nativeImage.createFromBitmap(pixels,{width:1200,height:800}).toDataURL()
  const dir = path.join(out,'ai-agent','artifacts')
  fs.mkdirSync(dir,{recursive:true})
  const file = path.join(dir,'sample.pptx')
  const theme={background:'0B2035',foreground:'FFFFFF',accent:'51DDD6',font:'Microsoft YaHei',direction:'海洋'}
  const slides=layouts.map(layout=>({layout,title:'一滴水的旅程',content:'清晨：在山谷凝成薄雾\n午后：沿溪流奔向湖泊\n黄昏：回到海洋',notes:'水循环示例',visual:'海浪与光',image}))
  await writeDeck({title:'自然课',theme,ratio:'16:9',slides},file)
  for(let i=0;i<slides.length;i++){
    const view=await preview(file,i)
    assert.equal(view.page.notes,slides[i].notes)
    if(process.env.SAGE_REQUIRE_OFFICE==='1') assert.ok(view.rendered,'PowerPoint unavailable')
    if(view.rendered) fs.writeFileSync(path.join(out,i+'.jpg'),Buffer.from(view.rendered.split(',')[1],'base64'))
  }
  console.log('Verified presentation',out)
  app.exit(0)
}).catch(e=>{console.error(e);app.exit(1)})
