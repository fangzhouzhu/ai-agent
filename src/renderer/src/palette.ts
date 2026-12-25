import { WINDOW_PALETTES, type AppearancePalette, type ColorMode } from '../../shared/appearance'

function colors(page: string, card: string, soft: string, border: string, body: string, accent: string) {
  return { page, card, soft, border, body, accent }
}

export const palettes = {
  default: {
    label: '经典',
    light: colors('#ffffff', '#ffffff', '#f3f6f9', '#e2e8ee', '#3D3D3D', '#000000'),
    dark: colors('#171a1e', '#22272d', '#292f37', '#39424c', '#E5E8EC', '#ffffff'),
  },
  graphite: {
    label: '石墨',
    light: colors('#f4f4f5', '#fafafa', '#eaeaed', '#d7d7dc', '#343439', '#484856'),
    dark: colors('#171719', '#242426', '#2c2c30', '#404046', '#ececf0', '#cdcde0'),
  },
  linen: {
    label: '亚麻',
    light: colors('#faf6ef', '#fffaf2', '#f4ebdd', '#e3d6c6', '#453831', '#85451e'),
    dark: colors('#211b17', '#2e2620', '#39302a', '#514238', '#f3e9dc', '#ffbe87'),
  },
  glacier: {
    label: '冰川',
    light: colors('#f1f8ff', '#fbfdff', '#e4f1fd', '#bfd6e9', '#203954', '#075592'),
    dark: colors('#0e1e32', '#172c44', '#203953', '#365774', '#e0efff', '#90d6ff'),
  },
  tundra: {
    label: '苔原',
    light: colors('#f2f7f1', '#fbfdf8', '#e8f0e5', '#c6d7c8', '#2b4236', '#275e47'),
    dark: colors('#14211c', '#20322a', '#2b4035', '#425e50', '#e3f2e6', '#a6dfbd'),
  },
} satisfies Record<AppearancePalette, Record<ColorMode, ReturnType<typeof colors>> & { label: string }>

function rgb(hex: string) {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
}

function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map(value => {
    const x = value / 255
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function mix(from: string, to: string, amount: number) {
  const target = rgb(to)
  return '#' + rgb(from).map((v, i) =>
    Math.round(v + (target[i] - v) * amount).toString(16).padStart(2, '0')).join('')
}

export function resolvePalette(key: AppearancePalette, mode: ColorMode, high: boolean,
  requestedAccent: string, requestedBody: string) {
  const dark = mode === 'dark'
  const base = palettes[key][mode]
  const ink = dark ? '#ffffff' : '#000000'
  const paper = dark ? '#000000' : '#FFFFFF'
  const shell = high ? paper : dark ? base.card : WINDOW_PALETTES[key][mode]
  const { page, card, soft } = high ? { page: paper, card: paper, soft: paper } : base
  const ratio = high ? 7 : 4.5
  // Restrict only the rendered value. Keep the user's original HEX for other surfaces/modes.
  function readable(color: string, backgrounds: string[], minimum = ratio) {
    const edge = (dark ? Math.max : Math.min)(...backgrounds.map(luminance))
    for (let step = 0; step < 100; step++) {
      const candidate = step ? mix(color, ink, step / 100) : color
      const contrast = (luminance(candidate) + 0.05) / (edge + 0.05)
      if (dark ? contrast >= minimum : 1 / contrast >= minimum) return candidate
    }
    return ink
  }
  const surfaces = [shell, page, card, soft]
  const tint = mix(page, requestedAccent, 0.10)
  const hover = mix(shell, requestedAccent, 0.07)
  // Sidebar selections mix against the title bar, including in high contrast mode.
  const rail = WINDOW_PALETTES[key][mode]
  surfaces.push(tint, hover, rail, mix(rail, requestedAccent, dark ? 0.18 : 0.1))
  const accent = readable(requestedAccent, surfaces)
  const body = readable(requestedBody, surfaces)
  const strong = high ? ink : readable(base.border, surfaces, 3.1)
  const border = high ? ink : base.border
  const actionHover = readable(mix(accent, paper, 0.12), [paper])
  const actionPressed = readable(mix(accent, paper, 0.2), [paper])
  const tokens = {
    'ui-shell': shell, 'ui-bg-page': page,
    'ui-surface-card': card, 'ui-surface-card-soft': soft, 'ui-surface-glass': card,
    'ui-surface-glass-strong': dark ? soft : card, 'ui-border': border, 'ui-border-strong': strong,
    'ui-color-body': body, 'appearance-accent': accent, 'ui-accent-on': paper,
    'ui-action-hover': actionHover, 'ui-action-pressed': actionPressed, 'ui-hover': hover, 'ui-surface-accent': tint,
    'ui-inactive-ink': readable(mix(body, page, high ? 0 : 0.25), surfaces),
    'ui-color-danger': readable(dark ? '#ffacb8' : '#ac3045', [...surfaces, dark ? '#412a32' : '#fdeeee']),
    'ui-color-warning': readable(dark ? '#f1c58d' : '#924322', [...surfaces, dark ? '#3b3123' : '#fff3e0']),
    'ui-color-success': readable(dark ? '#8bd1ac' : '#216652', [...surfaces, dark ? '#20382f' : '#e7f6ef']),
    'dark-surface': card, 'dark-surface-raised': soft, 'dark-surface-hover': hover,
    'dark-surface-accent': tint, 'dark-border': border, 'dark-border-strong': strong,
    'dark-text': body, 'dark-text-muted': body, 'dark-text-accent': accent,
  }
  return { tokens, accent, body, adjusted: accent !== requestedAccent || body !== requestedBody }
}
