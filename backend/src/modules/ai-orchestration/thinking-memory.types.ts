import type {
  ThinkingImpactLevel,
  ThinkingKind,
  ThinkingProvenance,
  ThinkingRecord,
  ThinkingRecordLink,
  ThinkingStatus,
} from "../../infrastructure/repositories/sqlite-agent.repository.ts";

export type {
  ThinkingImpactLevel,
  ThinkingKind,
  ThinkingProvenance,
  ThinkingRecord,
  ThinkingRecordLink,
  ThinkingStatus,
};

export interface SaveThinkingInput {
  kind: ThinkingKind;
  title: string;
  summary: string;
  body?: Record<string, unknown>;
  provenance?: ThinkingProvenance;
  impactLevel?: ThinkingImpactLevel;
  revisitConditions?: string[];
  revisitAfterDate?: string | null;
  supersedesRecordId?: string | null;
  sourceSessionId?: string | null;
  links?: Array<{
    targetType: ThinkingRecordLink["targetType"];
    targetId: string;
    relation: ThinkingRecordLink["relation"];
  }>;
}
