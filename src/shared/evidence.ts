export interface EvidenceSource {
  index: number;
  documentId: string;
  chunkId: string;
  version: string;
  source: string;
  kbName?: string;
  originalPath?: string;
  updatedAt?: number;
  content: string;
}

export interface EvidenceSnapshot {
  mode: 'retrieved' | 'fallback';
  capturedAt: number;
  sources: EvidenceSource[];
}

export function captureEvidence(sources: EvidenceSource[], mode: EvidenceSnapshot['mode'] = 'retrieved'): EvidenceSnapshot {
  return { mode, capturedAt: Date.now(), sources: mode === 'fallback' ? [] : sources.map(source => ({ ...source })) };
}

// Show the shortest distinct suffix, even when two parents share a name.
export function sourceLabel(source: EvidenceSource, sources: EvidenceSource[]) {
  const peers = sources.filter(s => s.documentId !== source.documentId && s.source.toLowerCase() === source.source.toLowerCase())
  if (!peers.length || !source.originalPath) return source.source
  const parts = (s: EvidenceSource) => s.originalPath?.split(/[\\/]/).filter(Boolean) ?? []
  const own = parts(source)
  for (let n = 2; n <= own.length; n++) {
    const label = own.slice(-n).join('/')
    if (!peers.some(s => parts(s).slice(-n).join('/').toLowerCase() === label.toLowerCase())) return label
  }
  return own.join('/') + ' · ' + source.documentId.slice(0, 8)
}
