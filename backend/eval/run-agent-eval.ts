import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, type AppInstance } from "../src/server/app.ts";
import {
  createConfiguredLLMClient,
  type LLMConversationMessage,
  type LLMJsonClient,
  type LLMToolCall,
  type LLMToolDeclaration,
  type LLMToolTurnResult,
} from "../src/modules/ai-orchestration/model-registry.ts";
import type { AuthenticatedUserContext } from "../src/modules/auth/auth.types.ts";
import { localDateTimeToISO } from "../src/modules/planning/timezone-utils.ts";
import {
  VI_EVAL_SCENARIOS,
  type EvalCategory,
  type EvalScenario,
  type SeededRefs,
} from "./scenarios.vi.ts";

function loadEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  try {
    const content = fs.readFileSync(envPath, "utf-8").replace(/^\uFEFF/, "");
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx === -1) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      const val = trimmed.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
      if (key && (!(key in process.env) || !process.env[key]?.trim())) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore unreadable env file
  }
}

function loadEnv(): void {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  for (const p of new Set([
    path.resolve(process.cwd(), ".env.local"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(repoRoot, ".env.local"),
    path.resolve(repoRoot, ".env"),
  ])) {
    loadEnvFile(p);
  }
}

function estimateTokens(value: unknown): number {
  const raw = typeof value === "string" ? value : JSON.stringify(value);
  return Math.max(1, Math.ceil(raw.length / 3.6));
}

function createScriptedScenarioLLM(
  scenario: EvalScenario,
  seeded: SeededRefs,
): LLMJsonClient {
  const steps = scenario.offlineSteps({
    seeded,
    today: scenario.today,
    timezone: scenario.timezone,
  });
  let idx = 0;

  return {
    config: {
      provider: "gemini",
      model: "offline-eval-scripted",
      timeoutMs: 5000,
      thinkingBudget: 0,
    },
    isConfigured: () => true,
    generateJson: async () => {
      throw new Error("generateJson not expected in agent turn eval");
    },
    chatWithTools: async (params: {
      systemPrompt: string;
      messages: LLMConversationMessage[];
      tools: LLMToolDeclaration[];
    }): Promise<LLMToolTurnResult> => {
      const step = steps[idx++];
      const toolCalls: LLMToolCall[] = (step?.toolCalls ?? []).map((tc, i) => ({
        id: tc.id || `eval-tc-${idx}-${i}`,
        name: tc.name,
        args: tc.args,
      }));
      const text = step?.text ?? (toolCalls.length === 0 ? "Hoàn tất." : undefined);

      const inputTokens = estimateTokens({
        systemPrompt: params.systemPrompt,
        messages: params.messages,
        tools: params.tools,
      });
      const outputTokens = estimateTokens({ text, toolCalls });

      return {
        text,
        toolCalls,
        finishReason: step?.finishReason ?? "STOP",
        modelUsed: "offline-eval-scripted",
        usage: {
          inputTokens,
          outputTokens,
          cachedTokens: 0,
        },
      };
    },
    groundedLookup: async (query: string) => ({
      available: true,
      summary: `Tham khảo nhanh cho "${query}": trung bình 8–12 buổi học có hướng dẫn.`,
      citations: [{ title: "Tài liệu tham khảo", url: "https://example.org/ref" }],
    }),
  };
}

async function seedScenarioData(
  app: AppInstance,
  user: AuthenticatedUserContext,
  scenario: EvalScenario,
): Promise<SeededRefs> {
  const seeded: SeededRefs = {
    goals: {},
    projects: {},
    actions: {},
    schedules: {},
  };
  const seed = scenario.seed;
  if (!seed) return seeded;

  for (const g of seed.goals ?? []) {
    const res = await app.container.goalService.createGoal(user, {
      title: g.title,
      targetDate: g.targetDate ?? null,
      priorityTier: g.priorityTier ?? "TIER_1",
    });
    if (!res.success) throw new Error(`[${scenario.id}] Seed goal failed: ${res.error.message}`);
    seeded.goals[g.key] = { id: res.data.id, title: res.data.title };
  }

  for (const p of seed.projects ?? []) {
    const goalId = p.goalKey ? seeded.goals[p.goalKey]?.id ?? null : null;
    const res = await app.container.workspaceService.createProject(user, {
      name: p.name,
      goalId,
      deadline: p.deadline ?? null,
      status: "ACTIVE",
    });
    if (!res.success) throw new Error(`[${scenario.id}] Seed project failed: ${res.error.message}`);
    seeded.projects[p.key] = { id: res.data.id, name: res.data.name };
  }

  for (const a of seed.actions ?? []) {
    const projectId = a.projectKey ? seeded.projects[a.projectKey]?.id ?? null : null;
    const goalId = !projectId && a.goalKey ? seeded.goals[a.goalKey]?.id ?? null : null;
    const res = await app.container.actionService.createAction(user, {
      title: a.title,
      priority: a.priority ?? "MEDIUM",
      dueDate: a.dueDate ?? null,
      scheduledDate: a.dueDate ?? null,
      estimatedDurationMinutes: a.estimatedDurationMinutes ?? 45,
      ...(projectId ? { projectId } : goalId ? { goalId } : {}),
    });
    if (!res.success) throw new Error(`[${scenario.id}] Seed action failed: ${res.error.message}`);
    if (a.status === "COMPLETED") {
      await app.container.actionService.completeAction(user, res.data.id, {});
    }
    seeded.actions[a.key] = { id: res.data.id, title: res.data.title, dueDate: res.data.dueDate };
  }

  for (const s of seed.schedules ?? []) {
    const actionRef = seeded.actions[s.actionKey];
    if (!actionRef) throw new Error(`[${scenario.id}] Missing actionKey ${s.actionKey} for schedule`);
    const startAt = localDateTimeToISO(s.date, s.startHour, s.startMinute ?? 0, scenario.timezone);
    const endTotalMin = s.startHour * 60 + (s.startMinute ?? 0) + s.durationMinutes;
    const endAt = localDateTimeToISO(s.date, Math.floor(endTotalMin / 60), endTotalMin % 60, scenario.timezone);
    const created = await app.container.planningService.createSchedule(user, {
      actionId: actionRef.id,
      startAt,
      endAt,
      dailyPlanId: null,
    });
    seeded.schedules[s.key] = {
      id: created.id,
      actionId: created.actionId,
      startAt: created.startAt,
      endAt: created.endAt,
    };
  }

  if (seed.busyWindows && seed.busyWindows.length > 0) {
    app.container.agentRepository.upsertCapacityProfile({
      userId: user.userId,
      workspaceId: user.workspaceId!,
      dailyCapacityMinutes: 360,
      workStartHour: 8,
      workEndHour: 21,
      maxContinuousMinutes: 90,
      bufferMinutes: 15,
      busyWindows: seed.busyWindows,
      calibrationMeta: {
        baseDailyCapacityMinutes: 360,
        fatigueSignal: "NONE",
        reasons: [],
      },
    });
  }

  return seeded;
}

async function snapshotDbCounts(app: AppInstance, user: AuthenticatedUserContext) {
  const [goals, projects, actions, schedules] = await Promise.all([
    app.container.goalService.listGoals(user),
    app.container.workspaceService.listProjects(user),
    app.container.actionService.listActions(user, {}),
    app.container.planningService.getSchedulesByDateRange(user, { startDate: "2020-01-01", endDate: "2035-12-31" }),
  ]);
  return {
    goals: goals.success ? goals.data.length : 0,
    projects: projects.success ? projects.data.length : 0,
    actions: actions.success ? actions.data.map((a) => `${a.id}:${a.status}:${a.dueDate ?? ""}`).join("|") : "",
    schedules: schedules.map((s) => `${s.id}:${s.startAt}:${s.endAt}`).join("|"),
  };
}

function percentile(sortedAsc: number[], p: number): number {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1));
  return sortedAsc[idx];
}

export interface ScenarioEvalOutcome {
  id: string;
  category: EvalCategory;
  title: string;
  passed: boolean;
  failures: string[];
  status: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  stepCount: number;
  toolValid: boolean;
  telemetryRecorded: boolean;
}

export interface EvalSummaryReport {
  mode: "offline" | "live";
  generatedAt: string;
  totalScenarios: number;
  passedScenarios: number;
  passRate: number;
  durationMs: number;
  metrics: {
    avgInputTokens: number;
    totalInputTokens: number;
    avgOutputTokens: number;
    avgCachedTokens: number;
    avgSteps: number;
    toolValidRate: number;
    p50LatencyMs: number;
    p95LatencyMs: number;
    telemetryRecordedCount: number;
  };
  byCategory: Record<
    EvalCategory,
    {
      total: number;
      passed: number;
      passRate: number;
      avgInputTokens: number;
      avgLatencyMs: number;
    }
  >;
  results: ScenarioEvalOutcome[];
}

export async function runAgentEval(options: {
  mode: "offline" | "live";
  limit?: number;
  category?: EvalCategory;
}): Promise<EvalSummaryReport> {
  const startedAt = Date.now();
  const app = createApp({
    dbPath: ":memory:",
    config: { auth: { devMode: true }, ai: { enableFallback: false } },
  });

  try {
    let scenarios = options.category
      ? VI_EVAL_SCENARIOS.filter((s) => s.category === options.category)
      : [...VI_EVAL_SCENARIOS];
    if (options.limit && options.limit > 0) {
      scenarios = scenarios.slice(0, options.limit);
    }

    const liveClient = options.mode === "live" ? createConfiguredLLMClient() : undefined;
    if (options.mode === "live" && (!liveClient || !liveClient.isConfigured())) {
      throw new Error("Live eval requires GEMINI_API_KEY or AI_API_KEY configured in environment/.env.");
    }

    const outcomes: ScenarioEvalOutcome[] = [];

    for (const scenario of scenarios) {
      const reg = await app.container.authService.register({
        email: `eval-${scenario.id.toLowerCase()}@flow-up.vn`,
        password: "eval-password-1234",
      });
      if (!reg.success || reg.data.status !== "authenticated") {
        throw new Error(`Failed to register eval user for ${scenario.id}`);
      }
      const wsRes = await app.container.workspaceService.createWorkspace(reg.data.user, `Eval-${scenario.id}`);
      if (!wsRes.success) throw new Error(`Workspace creation failed for ${scenario.id}`);
      const user: AuthenticatedUserContext = { ...reg.data.user, workspaceId: wsRes.data.id };

      const seeded = await seedScenarioData(app, user, scenario);
      const message =
        typeof scenario.message === "function" ? scenario.message(seeded) : scenario.message;
      const screenContext = scenario.screenContext ? scenario.screenContext(seeded) : undefined;
      const llmClient =
        options.mode === "live" ? liveClient! : createScriptedScenarioLLM(scenario, seeded);

      const beforeDb = await snapshotDbCounts(app, user);
      const t0 = Date.now();
      const response = await app.container.universalAgentService.handleTurn(
        user,
        {
          message,
          today: scenario.today,
          timezone: scenario.timezone,
          lang: "vi",
          history: scenario.seed?.priorHistory,
          screenContext,
        },
        llmClient,
      );
      const latencyMs = Date.now() - t0;
      const afterDb = await snapshotDbCounts(app, user);

      const failures: string[] = [];
      if (!scenario.expected.allowedStatuses.includes(response.status)) {
        failures.push(`Expected status in [${scenario.expected.allowedStatuses.join(",")}], got ${response.status}`);
      }
      if (!response.reply?.trim()) {
        failures.push("Empty assistant reply");
      }
      if (
        scenario.expected.minReceiptItems !== undefined &&
        (response.receipt?.items.filter((i) => i.success !== false).length ?? 0) < scenario.expected.minReceiptItems
      ) {
        failures.push(
          `Expected >= ${scenario.expected.minReceiptItems} succeeded receipt items, got ${response.receipt?.items.length ?? 0}`,
        );
      }
      if (
        scenario.expected.maxQuestions !== undefined &&
        (response.questions?.length ?? 0) > scenario.expected.maxQuestions
      ) {
        failures.push(`Expected <= ${scenario.expected.maxQuestions} questions, got ${response.questions?.length ?? 0}`);
      }
      if (scenario.expected.requirePreview && (!response.preview || response.preview.length === 0) && !response.planBlueprint) {
        failures.push("Expected preview/planBlueprint on NEEDS_CONFIRMATION response");
      }
      if (scenario.expected.requireChoices && (!response.choices || response.choices.length < 2)) {
        failures.push(`Expected >= 2 trade-off choices, got ${response.choices?.length ?? 0}`);
      }
      if (scenario.expected.requireWarnings && (!response.warnings || response.warnings.length === 0)) {
        failures.push("Expected warnings to be populated");
      }
      if (scenario.expected.mustNotMutateDb) {
        if (
          beforeDb.goals !== afterDb.goals ||
          beforeDb.projects !== afterDb.projects ||
          beforeDb.actions !== afterDb.actions ||
          beforeDb.schedules !== afterDb.schedules
        ) {
          failures.push("Expected zero DB mutations on read/emotional turn");
        }
      }
      if (scenario.expected.checkEndAfterStart && response.receipt?.undo.createdScheduleIds.length) {
        for (const sid of response.receipt.undo.createdScheduleIds) {
          const sched = await app.container.planningService.getSchedule(user, sid);
          if (!(Date.parse(sched.endAt) > Date.parse(sched.startAt))) {
            failures.push(`Schedule ${sid} has endAt (${sched.endAt}) <= startAt (${sched.startAt})`);
          }
        }
      }

      const telemetryRows = app.container.agentRepository.listTelemetry(wsRes.data.id, { limit: 5 });
      const latestTelemetry = telemetryRows[0];
      if (!latestTelemetry) {
        failures.push("Missing agent_telemetry record for turn");
      }

      outcomes.push({
        id: scenario.id,
        category: scenario.category,
        title: scenario.title,
        passed: failures.length === 0,
        failures,
        status: response.status,
        latencyMs: latestTelemetry?.totalLatencyMs ?? latencyMs,
        inputTokens: latestTelemetry?.inputTokens ?? 0,
        outputTokens: latestTelemetry?.outputTokens ?? 0,
        cachedTokens: latestTelemetry?.cachedTokens ?? 0,
        stepCount: latestTelemetry?.stepCount ?? 0,
        toolValid: latestTelemetry?.toolValid ?? true,
        telemetryRecorded: Boolean(latestTelemetry),
      });
    }

    const total = outcomes.length;
    const passed = outcomes.filter((o) => o.passed).length;
    const totalIn = outcomes.reduce((s, o) => s + o.inputTokens, 0);
    const totalOut = outcomes.reduce((s, o) => s + o.outputTokens, 0);
    const totalCached = outcomes.reduce((s, o) => s + o.cachedTokens, 0);
    const totalSteps = outcomes.reduce((s, o) => s + o.stepCount, 0);
    const sortedLatencies = outcomes.map((o) => o.latencyMs).sort((a, b) => a - b);

    const categories: EvalCategory[] = [
      "clear_command",
      "short_ambiguous",
      "long_narrative",
      "overload_conflict_emotional",
      "mention_coref",
    ];
    const byCategory = {} as EvalSummaryReport["byCategory"];
    for (const cat of categories) {
      const list = outcomes.filter((o) => o.category === cat);
      const catPassed = list.filter((o) => o.passed).length;
      byCategory[cat] = {
        total: list.length,
        passed: catPassed,
        passRate: list.length > 0 ? Number(((catPassed / list.length) * 100).toFixed(1)) : 0,
        avgInputTokens: list.length > 0 ? Math.round(list.reduce((s, o) => s + o.inputTokens, 0) / list.length) : 0,
        avgLatencyMs: list.length > 0 ? Math.round(list.reduce((s, o) => s + o.latencyMs, 0) / list.length) : 0,
      };
    }

    return {
      mode: options.mode,
      generatedAt: new Date().toISOString(),
      totalScenarios: total,
      passedScenarios: passed,
      passRate: total > 0 ? Number(((passed / total) * 100).toFixed(1)) : 0,
      durationMs: Date.now() - startedAt,
      metrics: {
        avgInputTokens: total > 0 ? Math.round(totalIn / total) : 0,
        totalInputTokens: totalIn,
        avgOutputTokens: total > 0 ? Math.round(totalOut / total) : 0,
        avgCachedTokens: total > 0 ? Math.round(totalCached / total) : 0,
        avgSteps: total > 0 ? Number((totalSteps / total).toFixed(2)) : 0,
        toolValidRate: total > 0 ? Number((outcomes.filter((o) => o.toolValid).length / total).toFixed(4)) : 1,
        p50LatencyMs: percentile(sortedLatencies, 50),
        p95LatencyMs: percentile(sortedLatencies, 95),
        telemetryRecordedCount: outcomes.filter((o) => o.telemetryRecorded).length,
      },
      byCategory,
      results: outcomes,
    };
  } finally {
    await app.close();
  }
}

function printMarkdownReport(report: EvalSummaryReport, outputPath: string): void {
  console.log(`\n=== FLOW-UP AI Agent Eval (${report.mode.toUpperCase()}) ===`);
  console.log(
    `Passed: ${report.passedScenarios}/${report.totalScenarios} (${report.passRate}%) | Duration: ${report.durationMs}ms | Telemetry: ${report.metrics.telemetryRecordedCount}/${report.totalScenarios}`,
  );
  console.log(
    `Tokens: avgIn=${report.metrics.avgInputTokens}, totalIn=${report.metrics.totalInputTokens}, avgOut=${report.metrics.avgOutputTokens}, avgCached=${report.metrics.avgCachedTokens} | AvgSteps=${report.metrics.avgSteps} | p50=${report.metrics.p50LatencyMs}ms, p95=${report.metrics.p95LatencyMs}ms\n`,
  );
  console.log("| Category | Passed | Pass Rate | Avg Input Tokens | Avg Latency |");
  console.log("| :--- | :---: | :---: | :---: | :---: |");
  for (const [cat, stats] of Object.entries(report.byCategory)) {
    console.log(
      `| ${cat} | ${stats.passed}/${stats.total} | ${stats.passRate}% | ${stats.avgInputTokens} | ${stats.avgLatencyMs}ms |`,
    );
  }
  const failed = report.results.filter((r) => !r.passed);
  if (failed.length > 0) {
    console.log("\nFailed scenarios:");
    for (const f of failed) {
      console.log(`- ${f.id} (${f.title}): ${f.failures.join(" | ")}`);
    }
  }
  console.log(`\nSaved JSON report to: ${outputPath}`);
}

async function main(): Promise<void> {
  loadEnv();
  const args = process.argv.slice(2);
  let mode: "offline" | "live" = "offline";
  let outputPath = "backend/eval/results/phase0-baseline.json";
  let limit: number | undefined;
  let category: EvalCategory | undefined;

  for (const arg of args) {
    if (arg.startsWith("--mode=")) {
      const m = arg.slice("--mode=".length);
      if (m === "live" || m === "offline") mode = m;
    } else if (arg.startsWith("--output=")) {
      outputPath = arg.slice("--output=".length);
    } else if (arg.startsWith("--limit=")) {
      limit = Number(arg.slice("--limit=".length));
    } else if (arg.startsWith("--category=")) {
      category = arg.slice("--category=".length) as EvalCategory;
    }
  }

  const report = await runAgentEval({ mode, limit, category });
  const absOut = path.resolve(process.cwd(), outputPath);
  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, JSON.stringify(report, null, 2), "utf-8");
  printMarkdownReport(report, outputPath);

  if (report.passedScenarios < report.totalScenarios) {
    process.exitCode = 1;
  }
}

if (!process.env.VITEST) {
  main().catch((err) => {
    console.error("[AgentEvalError]", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
