export interface EvidenceSource {
  index: number;
  documentId: string;
  chunkId: string;
  version: string;
  source: string;
  kbName?: string;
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
