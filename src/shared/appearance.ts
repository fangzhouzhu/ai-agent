export type ColorMode = 'light' | 'dark'

export const WINDOW_PALETTES = {
  default: { light: '#f7f7f8', dark: '#20242a' },
  graphite: { light: '#eeeff1', dark: '#222224' },
  linen: { light: '#f0e9df', dark: '#2c2520' },
} as const

export type AppearancePalette = keyof typeof WINDOW_PALETTES

export function isAppearancePalette(value: unknown): value is AppearancePalette {
  return typeof value === 'string' && Object.hasOwn(WINDOW_PALETTES, value)
}
