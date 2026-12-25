export type ColorMode = 'light' | 'dark'

export const WINDOW_PALETTES = {
  default: { light: '#f7f9fb', dark: '#121518' },
  graphite: { light: '#ebebed', dark: '#121214' },
  glacier: { light: '#dcebf7', dark: '#0c1c30' },
  tundra: { light: '#e1ebe2', dark: '#13221c' },
  linen: { light: '#f2ebe0', dark: '#1a1612' },
} as const

export type AppearancePalette = keyof typeof WINDOW_PALETTES

export function isAppearancePalette(value: unknown): value is AppearancePalette {
  return typeof value === 'string' && Object.hasOwn(WINDOW_PALETTES, value)
}
