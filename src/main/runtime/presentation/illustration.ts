import { z } from 'zod'
import type { Deck, Page } from '../../../shared/presentation'
import { requestJson, type Model, type Progress } from './planner'

export const illustrationSource = 'AI 生成的矢量插画'

// Only accept paths and literal colors. Never pass model-supplied SVG, URLs or scripts to the renderer.
const color = z.string().regex(/^#?[0-9a-f]{6}$/i).transform(value => '#' + value.replace('#', ''))
const scene = z.object({
  sky: color,
  horizon: color,
  layers: z.array(z.object({
    d: z.string().trim().min(6).max(1800).regex(/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9.,+\s-]+$/),
    fill: color,
    opacity: z.number().min(0).max(1).default(1),
  })).min(6).max(96),
})

export async function drawScene(deck: Deck, page: Page, model: Model, signal: AbortSignal, progress: Progress) {
  const narrow = page.layout === 'left' || page.layout === 'right'
  const width = deck.ratio === '4:3' ? 720 : 960
  const w = narrow ? Math.round(width * .52) : width
  const placement = page.layout === 'cover' ? '主体放在右侧 44%，左侧留白。'
    : page.layout === 'cinema' ? '主体在上半部，下方留白。' : '主体完整居中。'
  const prompt = `为一页演示文稿绘制一幅原创、无文字的场景插画。按分镜画出可辨认的具体主体和环境，不要用抽象图标代替。
画布 ${w}×540，原点左上，向右向下为正。${placement}用远中近景、透视、轮廓、明暗和局部高光表现空间，延续全稿色调。
只返回 JSON {"sky":"071126","horizon":"136084","layers":[{"d":"M0 450 L230 340 L420 540 H0 Z","fill":"183455","opacity":1}]}。
sky 到 horizon 是纵向渐变底色。按从远到近给出 20–50 个填充路径，d 为 SVG 路径命令和数字，颜色为六位十六进制。禁止文字、外部资源和代码。
分镜资料：${JSON.stringify({ topic: deck.title, theme: deck.theme, title: page.title, scene: page.visual })}`
  const { sky, horizon, layers } = await requestJson(model, signal, prompt, data => scene.parse(data), progress)
  signal.throwIfAborted()
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="540">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${sky}"/><stop offset="1" stop-color="${horizon}"/></linearGradient></defs>
    <rect width="100%" height="100%" fill="url(#sky)"/>
    ${layers.map(layer => `<path d="${layer.d}" fill="${layer.fill}" opacity="${layer.opacity}"/>`).join('')}
  </svg>`
  const { renderAsync } = await import('@resvg/resvg-js')
  const image = await renderAsync(svg, { fitTo: { mode: 'width', value: Math.max(960, w * 2) }, font: { loadSystemFonts: false } })
  signal.throwIfAborted()
  // A gradient alone (for example, all paths outside the canvas) is not an illustration.
  const pixels = image.pixels
  let varied = 0
  for (let y = 0; y < image.height; y += 8) {
    const start = y * image.width * 4
    for (let x = 8; x < image.width; x += 8) {
      const i = start + x * 4
      if (Math.abs(pixels[i] - pixels[start]) + Math.abs(pixels[i+1] - pixels[start+1]) +
          Math.abs(pixels[i+2] - pixels[start+2]) > 30) varied++
    }
  }
  if (varied < image.width * image.height / 64 * .025) throw new Error('插画缺少可见主体')
  return image.asPng()
}
