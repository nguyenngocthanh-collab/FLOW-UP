import { GoogleGenAI, type GenerateContentResponse } from "@google/genai";
import type { AIProvider } from "./ai-orchestration.repository";
import type { AIProviderRequest, AIProviderResponse } from "./ai-orchestration.types";
import { AIOrchestrationError } from "./ai-orchestration.errors";

const CLARIFICATION_SCHEMA = {
  type: "object",
  properties: {
    outcome: { type: "string" },
    successCriteria: { type: "array", items: { type: "string" } },
    knownFacts: { type: "array", items: { type: "string" } },
    assumptions: { type: "array", items: { type: "string" } },
    missingInformation: { type: "array", items: { type: "string" } },
    questions: { type: "array", items: { type: "object", properties: {
      id: { type: "string" }, prompt: { type: "string" }, why: { type: "string" },
      answerType: { type: "string", enum: ["TEXT", "NUMBER", "DATE", "CHOICE"] },
      required: { type: "boolean" }, options: { type: "array", items: { type: "string" } },
    }, required: ["id", "prompt", "why", "answerType", "required", "options"] } },
  }, required: ["outcome", "successCriteria", "knownFacts", "assumptions", "missingInformation", "questions"],
} as const;

const FEASIBILITY_SCHEMA = {
  type: "object",
  properties: {
    assessment: { type: "string", enum: ["FEASIBLE", "CONCERN", "INSUFFICIENT_INFORMATION"] },
    summary: { type: "string" },
    concerns: { type: "array", items: { type: "string" } },
    alternatives: { type: "array", items: { type: "string" } },
    assumptions: { type: "array", items: { type: "string" } },
    missingInformation: { type: "array", items: { type: "string" } },
  }, required: ["assessment", "summary", "concerns", "alternatives", "assumptions", "missingInformation"],
} as const;

const PROPOSAL_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    items: { type: "array", items: { type: "object", properties: {
      id: { type: "string" }, type: { type: "string", enum: ["GOAL", "PROJECT", "MILESTONE", "ACTION", "MEASUREMENT"] },
      title: { type: "string" }, description: { type: "string" }, targetDate: { type: ["string", "null"] },
      parentItemId: { type: ["string", "null"] }, rationale: { type: "string" },
      valueType: { type: ["string", "null"], enum: ["NUMBER", "TEXT", "BOOLEAN", null] },
      unit: { type: ["string", "null"] }, targetValue: { type: ["number", "string", "boolean", "null"] },
    }, required: ["id", "type", "title", "description", "targetDate", "parentItemId", "rationale"] } },
  }, required: ["summary", "items"],
} as const;

const SCHEMAS = {
  GOAL_CLARIFICATION: CLARIFICATION_SCHEMA,
  GOAL_FEASIBILITY: FEASIBILITY_SCHEMA,
  GOAL_TREE_PROPOSAL: PROPOSAL_SCHEMA,
  DAILY_PLAN_PROPOSAL: PROPOSAL_SCHEMA,
} as const;

const INSTRUCTIONS: Record<AIProviderRequest["operationType"], string> = {
  GOAL_CLARIFICATION:
    "You are FLOW-UP's structured planning assistant (not a freeform chatbot). Respond in the SAME language as the user's input (Vietnamese if Vietnamese, English if English). Adapt your 2-5 concise questions to the domain: for quick tasks/meetings ask only timing/duration/location; for health/fitness ask target metric/timeframe/weekly sessions; for business/startup ask budget/deadline/weekly hours/KPI; for study ask target score/exam date/daily study time. Always include at least one capacity/time-availability CHOICE question so the scheduling engine can prevent burnout. Separate explicit facts from assumptions. Do not invent facts. Return concise JSON matching the schema.",
  GOAL_FEASIBILITY:
    "Assess feasibility in the SAME language as the user's input (Vietnamese if Vietnamese, English if English) using only the supplied information. Check whether timeline and daily workload risk burnout. State uncertainty and missing prerequisites clearly. Give practical scope adjustments or alternatives without replacing the user's core goal.",
  GOAL_TREE_PROPOSAL:
    "Respond in the SAME language as the user's input (Vietnamese if Vietnamese, English if English). Propose a clean, realistic structure using a single root GOAL (parentItemId null), optional PROJECTs under the Goal, verifiable MILESTONEs (under Goal or Project), actionable 30-60 minute ACTIONs (under Project or directly under Goal), and when measurable, 1-2 MEASUREMENTs under the Goal. Never nest Goals inside Goals. IDs must be unique strings; parentItemId must reference another proposed item or be null. A Measurement must be a child of the Goal, use NUMBER, TEXT, or BOOLEAN, with targetValue matching valueType (number for NUMBER, boolean for BOOLEAN, string for TEXT) or null; unit must be null unless valueType is NUMBER. Keep titles concrete and concise.",
  DAILY_PLAN_PROPOSAL:
    "Propose a bounded daily plan in the user's language using only supplied actions, times, and commitments. Do not invent availability.",
};

export class GeminiAIProvider implements AIProvider {
  private readonly client: GoogleGenAI | null;
  private readonly model: string;

  constructor(
    apiKey = process.env.AI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim(),
    model = process.env.AI_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
    timeoutMs = 75_000,
  ) {
    this.client = apiKey ? new GoogleGenAI({ apiKey, httpOptions: { timeout: timeoutMs } }) : null;
    this.model = model;
  }

  async generate(request: AIProviderRequest): Promise<AIProviderResponse> {
    if (!this.client) {
      throw new AIOrchestrationError("AI_PROVIDER_UNAVAILABLE", "AI assistance is unavailable. Add GEMINI_API_KEY to the backend environment or continue manually.");
    }
    const prompt = [
      INSTRUCTIONS[request.operationType],
      "Return only the requested structured result. Keep output concise.",
      `User input:\n${request.input}`,
      `Authorized context:\n${JSON.stringify(request.context)}`,
    ].join("\n\n");
    let response: GenerateContentResponse;
    try {
      response = await this.client.models.generateContent({
        model: this.model,
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseJsonSchema: SCHEMAS[request.operationType],
          maxOutputTokens: 8192,
        },
      });
    } catch (error) {
      const candidate = error as { status?: number; code?: number; name?: string };
      if (candidate?.name === "TimeoutError" || candidate?.name === "AbortError") {
        throw new AIOrchestrationError("AI_REQUEST_TIMEOUT", "The AI request timed out. You can retry or continue manually.", error);
      }
      if (candidate?.status === 429 || candidate?.code === 429) {
        throw new AIOrchestrationError("AI_PROVIDER_RATE_LIMITED", "The AI service is at its current quota. Try again later or continue manually.", error);
      }
      if (candidate?.status === 401 || candidate?.status === 403 || candidate?.code === 401 || candidate?.code === 403) {
        throw new AIOrchestrationError("AI_PROVIDER_AUTH_FAILED", "The configured AI key was rejected.", error);
      }
      throw error;
    }
    const finishReason = response.candidates?.[0]?.finishReason;
    if (finishReason === "MAX_TOKENS") {
      throw new AIOrchestrationError("AI_OUTPUT_INVALID", "The AI response was truncated before completion (MAX_TOKENS).");
    }
    const text = response.text;
    let content: unknown;
    try {
      content = text ? JSON.parse(text) as unknown : null;
    } catch (error) {
      throw new AIOrchestrationError("AI_OUTPUT_INVALID", "The AI service returned invalid structured data.", error);
    }
    return {
      content,
      finishReason,
      truncated: false,
    };
  }
}

export const geminiSchemas = SCHEMAS;
