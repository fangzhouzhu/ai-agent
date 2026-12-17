// The first editCount bodies update existing rows. The rest replace the tail
// after the retained prefix. The anchor guards against stale page boundaries.
export interface MessagePatch {
  retained: number
  anchor: string
  editCount: number
}
