import { nativePreview } from './powerpoint'
import PptxGenJS from 'pptxgenjs'
import JSZip from 'jszip'
import { nativeImage } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Box, Deck, Page, Preview } from '../../../shared/presentation'
import { assertWorkspaceAccess } from '../workspaces'
import { throwIfToolAborted } from '../toolContext'
import { folder, hash } from './pictures'

export const activeDeck = new AsyncLocalStorage<Deck>()
const width = (deck: Deck) => deck.ratio === '4:3' ? 720 : 960
function luminance(hex: string) {
  return [0,2,4].reduce((sum,i) => {
    const c = parseInt(hex.slice(i,i+2),16)/255
    return sum + [0.2126,0.7152,0.0722][i/2]*(c <= .04045 ? c/12.92 : ((c+.055)/1.055)**2.4)
  },0)
}
function contrast(bg: string, color: string) {
  const a = luminance(bg)+.05, b = luminance(color)+.05
  return Math.max(a/b,b/a) >= 4.5 ? color : a > .18 ? '101010' : 'FFFFFF'
}
function fit(text: string, w: number, h: number, size: number) {
  for (; size>=12; size--) {
    const lines: string[] = []
    for (const row of text.split('\n')) {
      let line = '', length = 0
      for (const token of row.match(/[a-zA-Z0-9]{1,12}|./gu) || []) {
        const advance = size * (/^[\x00-\x7f]+$/.test(token) ? token.length*.61 : 1.04)
        if (length + advance > w-4 && line) { lines.push(line); line=''; length=0 }
        line += token
        length += advance
      }
      lines.push(line)
    }
    if (lines.length*size*1.38 <= h) return { text: lines.join('\n'), size }
  }
  throw new Error('当前版式文字过长')
}
// Coordinates are in PowerPoint points. The viewer consumes these same boxes.
export function compose(deck: Deck, page: Page): Box[] {
  const { title, content, image, layout } = page
  const w = width(deck)
  const { background, foreground, accent } = deck.theme
  const fg = contrast(background, foreground), ink = contrast(background,accent)
  const boxes: Box[] = []
  const shape = (x:number,y:number,bw:number,h:number,color:string,photo=false,opacity=1) =>
    boxes.push({x,y,w:bw,h,color,photo,opacity})
  const text = (value:string,x:number,y:number,bw:number,h:number,size:number,bold=false,color=fg,center=false) => {
    if (value.trim()) boxes.push({ x,y,w:bw,h,color,bold,center,...fit(value.trim(),bw,h,size) })
  }
  try {
    if (['left','right'].includes(layout) && image) {
      const x = layout==='left' ? 42 : w*.52+35
      shape(layout==='left' ? w*.48 : 0,0,w*.52,540,background,true)
      shape(x,85,48,4,ink)
      text(title,x,100,w*.48-76,135,37,true)
      text(content,x,248,w*.48-76,225,21)
    } else if (['comparison','timeline','metric'].includes(layout)) {
      if (image) { shape(0,0,w,540,background,true); shape(0,0,w,540,background,false,.86) }
      const rows = content.split('\n').filter(Boolean)
      if (rows.length > 4) throw new Error('分项过多')
      text(title,46,42,w-92,100,34,true)
      const column = (w-92)/Math.max(1,rows.length)
      if (layout==='timeline') shape(46,216,w-92,2,ink)
      rows.forEach((row,i)=>{
        const x = 46+i*column
        shape(x,211,layout==='timeline'?12:column*.32,layout==='timeline'?12:4,ink)
        const parts = row.split(/[：:]/)
        text(parts[0],x,230,column-15,100,layout==='metric'?46:26,true,ink)
        text(parts.slice(1).join('：'),x,334,column-15,150,18)
      })
    } else {
      const center = ['section','quote'].includes(layout)
      const cinema = layout==='cinema'
      if (image) {
        shape(0,0,w,540,background,true)
        if (cinema) shape(0,310,w,230,background,false,.88)
        else if (layout==='cover') shape(0,0,w*.56,540,background,false,.87)
        else shape(0,0,w,540,background,false,.80)
      }
      const area = layout==='cover' && image ? w*.56-90 : w-100
      if (!center) shape(50,cinema?332:90,58,4,ink)
      text(title,50,cinema?342:112,area,cinema?76:176,layout==='cover'?50:40,true,layout==='quote'?ink:fg,center)
      text(content,50,cinema?423:300,area,cinema?92:196,22,false,fg,center)
    }
  } catch {
    if (layout !== 'minimal') return compose(deck,{ ...page,layout:'minimal' })
    throw new Error('页面文字过长，请精简：'+title)
  }
  for (const [i,b] of boxes.entries()) {
    if (b.x<0 || b.y<0 || b.x+b.w>w+.01 || b.y+b.h>540) throw new Error('版式越界：'+title)
    if (b.text && boxes.slice(0,i).some(a=>a.text && a.x<b.x+b.w && b.x<a.x+a.w && a.y<b.y+b.h && b.y<a.y+a.h))
      throw new Error('文字重叠：'+title)
  }
  return boxes
}
function crop(data:string, ratio:number) {
  const photo = nativeImage.createFromDataURL(data)
  const { width, height } = photo.getSize()
  if (!width || !height) throw new Error('配图无法解码')
  const w = Math.round(Math.min(width,height*ratio)), h = Math.round(Math.min(height,width/ratio))
  return 'data:image/jpeg;base64,'+photo.crop({ x: Math.floor((width-w)/2), y:Math.floor((height-h)/2),width:w,height:h }).toJPEG(90).toString('base64')
}
export function issues(deck: Deck) {
  return deck.slides.flatMap((p,i)=>p.issue ? ['第 '+(i+1)+' 页 '+p.issue] : [])
}
export async function render(deck: Deck) {
  const ppt = new PptxGenJS()
  ppt.layout = deck.ratio==='4:3' ? 'LAYOUT_4x3' : 'LAYOUT_WIDE'
  ppt.title = deck.title
  ppt.author = 'Sage'
  for (const page of deck.slides) {
    throwIfToolAborted()
    const slide = ppt.addSlide()
    slide.background = { color:deck.theme.background }
    for (const box of compose(deck,page)) {
      const pos = { x:box.x/72,y:box.y/72,w:box.w/72,h:box.h/72 }
      if (box.photo && page.image) slide.addImage({ ...pos,data:crop(page.image,box.w/box.h),altText:page.visual })
      else if (box.text) slide.addText(box.text,{ ...pos,margin:0,fontFace:deck.theme.font,fontSize:box.size,
        bold:box.bold,color:box.color,align:box.center?'center':'left',valign:'middle',paraSpaceAfter:0,fit:'shrink' })
      else slide.addShape(ppt.ShapeType.rect,{...pos,line:{transparency:100},fill:{ color:box.color, transparency:Math.round(100*(1-(box.opacity??1))) }})
    }
    slide.addNotes([page.notes, page.visual && '配图描述：'+page.visual, page.source && '素材来源：'+page.source].filter(Boolean).join('\n\n'))
  }
  const data = await ppt.write({outputType:'nodebuffer',compression:true}) as Buffer
  if (data.length>50*1024*1024) throw new Error('演示文稿超过 50 MiB，请减少图片或分册生成。')
  const zip = await JSZip.loadAsync(data)
  const root = await zip.file('ppt/presentation.xml')!.async('string')
  if (zip.file(/^ppt\/slides\/slide\d+\.xml$/).length!==deck.slides.length ||
    !root.includes('cx="'+width(deck)*12700+'" cy="6858000"')) throw new Error('页数或比例校验失败')
  for (const [i,page] of deck.slides.entries()) {
    const xml = await zip.file(`ppt/slides/slide${i+1}.xml`)!.async('string')
    const notes = await zip.file(`ppt/notesSlides/notesSlide${i+1}.xml`)!.async('string')
    if (!/<a:t>[^<]+/.test(notes) || !page.notes.trim() || (page.image && !xml.includes('<p:pic>'))) throw new Error('图片或备注校验失败：'+page.title)
  }
  return data
}
export async function writeDeck(deck: Deck, path: string, approvedReplace = false) {
  let bytes = await render(deck)
  throwIfToolAborted()
  const dir = join(folder(),'decks')
  await fs.mkdir(dir,{recursive:true})
  const overflow = await nativePreview(bytes,dir,hash(bytes),deck.slides.length)
  if (overflow.length) {
    for (const index of overflow) {
      const slide = deck.slides[index-1]
      slide.layout = 'minimal'
      slide.content = slide.content.replace(/\s+/g,' ')
    }
    bytes = await render(deck)
    const remaining = await nativePreview(bytes,dir,hash(bytes),deck.slides.length)
    if (remaining.length) throw new Error('PowerPoint 检测到文字越界，请精简第 '+remaining.join('、')+' 页。')
  }
  await fs.writeFile(join(dir,hash(bytes)+'.json'),JSON.stringify(deck))
  throwIfToolAborted()
  // Dedicated runs always choose a fresh path. Never replay an overwrite.
  await fs.writeFile(path,bytes,{flag:approvedReplace?'w':'wx'})
}
async function saved(path: string): Promise<{ deck: Deck; key:string }> {
  const safe = assertWorkspaceAccess(path,'read')
  if (!/\.pptx$/i.test(safe) || (await fs.stat(safe)).size>50*1024*1024) throw new Error('无效的演示文稿')
  const key = hash(await fs.readFile(safe))
  const file = join(folder(),'decks',key+'.json')
  try { return {deck:JSON.parse(await fs.readFile(file,'utf8')),key} }
  catch { throw new Error('没有此版本的预览数据，请用 PowerPoint 打开。') }
}
export async function readDeck(path:string) { return (await saved(path)).deck }
export async function preview(path:string,index:number):Promise<Preview> {
  const {deck,key} = await saved(path)
  const page = deck.slides[index]
  if (!Number.isInteger(index) || !page) throw new Error('页码无效')
  const jpeg = await fs.readFile(join(folder(),'decks',key,(index+1)+'.jpg')).catch(()=>null)
  const rendered = jpeg ? 'data:image/jpeg;base64,' + jpeg.toString('base64') : undefined
  return { rendered, title:deck.title,count:deck.slides.length,ratio:deck.ratio,theme:deck.theme,page,boxes:compose(deck,page),warnings:issues(deck) }
}
