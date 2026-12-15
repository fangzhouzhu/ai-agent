export type MemoryNote = { text: string; enabled: boolean }
export type MemorySettings = {
  personal: MemoryNote
  project: MemoryNote
  kbIds: string[]
}
