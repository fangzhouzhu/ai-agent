export type TaskStrategy = {
  version: 1;
  mode: 'response' | 'research' | 'action';
  domains: string[];
  guidance: string[];
  officialHosts: string[];
  evidenceRequired: boolean;
  minSources: number;
  minHosts: number;
  requireOfficialSource: boolean;
  timeSensitive: boolean;
  asOf: string;
  timeScope: string;
  budget: { searches: number; calls: number; rounds: number; qualityRetries: number };
};
export type TaskEvidence = {
  url: string; title: string; host: string; excerpt: string; fetchedAt: number;
  authority: 'official-candidate' | 'unclassified';
  publicationDate: null; // A successful fetch does not prove publication date or factual correctness.
  images?: Array<{ url: string; alt: string; sourceUrl: string }>;
};

