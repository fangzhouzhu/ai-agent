export const layouts = ['cover','left','right','cinema','section','metric','comparison','timeline','minimal','quote'] as const
export type Layout = typeof layouts[number]
export type Theme = { background: string; foreground: string; accent: string; direction: string; font: string }
export type Page = {
  title: string; content: string; notes: string; visual: string; layout: Layout
  search?: string; image?: string; source?: string; issue?: string
}
export type Deck = { title: string; theme: Theme; ratio: '16:9' | '4:3'; slides: Page[] }
export type Box = {
  x: number; y: number; w: number; h: number; color: string
  ellipse?: boolean; text?: string; size?: number; bold?: boolean; center?: boolean; photo?: boolean; opacity?: number
}
export type Preview = { rendered?:string; title: string; ratio: Deck['ratio']; count: number; page: Page; boxes: Box[]; theme: Theme; warnings: string[] }
export type PictureSettings = {
  mode: 'auto' | 'off' | 'ai' | 'web' | 'local' | 'mixed'
  baseUrl: string; apiKey: string; model: string; quality: string; concurrency: number; minutes: number
}
export const initialPictures: PictureSettings = { mode: 'auto', baseUrl: '', apiKey: '', model: '', quality: 'auto', concurrency: 2, minutes: 45 }
