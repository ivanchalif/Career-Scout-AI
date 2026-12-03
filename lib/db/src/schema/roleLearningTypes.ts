/** Persisted, evidence-backed observations; null means unknown, never "junior". */
export type RoleFact = { value: string | null; confidence: number; excerpt: string };
export type RoleEvidence = {
  version: number;
  fingerprint: string;
  sourceFingerprint?: string;
  analyzedAt: string;
  completeness: "full" | "partial" | "unavailable";
  scope: {
    leadership: RoleFact;
    peopleManagement: RoleFact;
    ownership: RoleFact;
    strategy: RoleFact;
    experience: RoleFact;
  };
  domains: { function: RoleFact[]; product: RoleFact[]; industry: RoleFact[] };
};
export type RoleLearningSettings = { enabled: boolean; resetAt: string | null };
export type RolePreference = {
  status: "pending" | "uncertain" | "current" | "disabled";
  adjustment: number;
  reasons: string[];
  updatedAt: string;
  revision?: string;
  evidenceAt?: string | null;
};
