export type ColorMode = 'light' | 'dark'

export const WINDOW_PALETTES = {
  default: { light: '#f7f9fb', dark: '#121518' },
  graphite: { light: '#ebebed', dark: '#121214' },
  linen: { light: '#f2ebe0', dark: '#1a1612' },
} as const

export type AppearancePalette = keyof typeof WINDOW_PALETTES

export function isAppearancePalette(value: unknown): value is AppearancePalette {
  return typeof value === 'string' && Object.hasOwn(WINDOW_PALETTES, value)
}
