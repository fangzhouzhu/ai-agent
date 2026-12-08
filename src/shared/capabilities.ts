export type CapabilityKind = 'chat' | 'document' | 'project';
export interface CapabilityResult {
  kind: CapabilityKind;
  status: 'unchecked' | 'checking' | 'available' | 'unavailable';
  message: string;
  action?: 'models' | 'tools';
}
