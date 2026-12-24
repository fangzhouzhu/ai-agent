import { z } from 'zod'

const label = z.string().trim().min(1).max(80)
const unique = (values: string[]) => new Set(values).size === values.length
const options = z.array(label).min(2).max(12).refine(unique)
const field = z.discriminatedUnion('type', [
  z.object({ type: z.literal('select'), label, options, required: z.boolean().optional() }).strict(),
  z.object({ type: z.enum(['text', 'number', 'textarea']), label, required: z.boolean().optional() }).strict(),
])
const cell = z.union([z.string().max(500), z.number().finite(), z.null()])
const schema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('chart'), title: label, kind: z.enum(['bar', 'line']), unit: z.string().max(16).optional(),
    points: z.array(z.tuple([label, z.number().finite().min(-1e100).max(1e100)])).min(1).max(60) }).strict(),
  z.object({ type: z.literal('table'), title: label, columns: z.array(label).min(1).max(12).refine(unique),
    rows: z.array(z.array(cell).max(12)).max(200) }).strict(),
  z.object({ type: z.literal('form'), title: label,
    fields: z.array(field).min(1).max(8).refine(fields => unique(fields.map(f => f.label))) }).strict(),
  z.object({ type: z.literal('choices'), title: label, options }).strict(),
])

export type MessageBlock = z.infer<typeof schema>

// Keep the wire format in the original Markdown so storage, retry and copy remain lossless.
export function parseMessageBlock(raw: string): MessageBlock | null {
  if (raw.length > 64000) return null
  try {
    const result = schema.safeParse(JSON.parse(raw))
    if (!result.success) return null
    const block = result.data
    if (block.type === 'table' && block.rows.some(row => row.length !== block.columns.length)) return null
    return block
  } catch { return null }
}
