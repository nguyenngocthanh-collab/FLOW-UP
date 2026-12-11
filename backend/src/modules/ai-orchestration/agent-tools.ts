import type { AgentRouteKind } from "./agent-router.ts";
import type { LLMToolDeclaration } from "./model-registry.ts";

export const READ_ONLY_TOOL_NAMES = new Set([
  "get_workspace_overview",
  "search_entities",
  "get_entity",
  "get_schedule",
  "analyze_workload",
  "find_free_slots",
  "get_saved_context",
  "web_lookup_reference",
  "simulate_changes",
  "declare_constraints",
]);

export const AGENT_TOOL_DECLARATIONS: LLMToolDeclaration[] = [
  // --- READ TOOLS ---
  {
    name: "get_workspace_overview",
    description: "Get active goals, projects, milestones, actions, and schedules.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        includeCompleted: { type: "boolean" },
      },
    },
  },
  {
    name: "search_entities",
    description: "Fuzzy accent-insensitive search across goals, projects, milestones, and actions.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        types: {
          type: "array",
          items: { type: "string", enum: ["goal", "project", "milestone", "action"] },
        },
        includeCompleted: { type: "boolean" },
      },
      required: ["query"],
    },
  },
  {
    name: "get_entity",
    description: "Get full details of one entity by type and ID.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        type: { type: "string", enum: ["goal", "project", "milestone", "action"] },
        id: { type: "string" },
      },
      required: ["type", "id"],
    },
  },
  {
    name: "get_schedule",
    description: "Get scheduled blocks between startDate and endDate (YYYY-MM-DD).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string" },
        endDate: { type: "string" },
      },
      required: ["startDate", "endDate"],
    },
  },
  {
    name: "analyze_workload",
    description: "Analyze daily workload, burnout, conflicts, and dry-run hypotheticalChanges (dates YYYY-MM-DD, horizon 7-28d).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string" },
        horizonDays: { type: "number" },
        hypotheticalChanges: {
          type: "object",
          properties: {
            addSchedules: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  actionId: { type: "string" },
                  title: { type: "string" },
                  startAt: { type: "string" },
                  endAt: { type: "string" },
                  priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
                },
                required: ["startAt", "endAt"],
              },
            },
            moveSchedules: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  scheduleId: { type: "string" },
                  toStartAt: { type: "string" },
                  toEndAt: { type: "string" },
                },
                required: ["scheduleId", "toStartAt", "toEndAt"],
              },
            },
            removeScheduleIds: { type: "array", items: { type: "string" } },
            shiftDueDates: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  actionId: { type: "string" },
                  toDate: { type: "string" },
                },
                required: ["actionId", "toDate"],
              },
            },
            newActions: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  title: { type: "string" },
                  priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
                  dueDate: { type: "string" },
                  estimatedDurationMinutes: { type: "number" },
                },
                required: ["title", "estimatedDurationMinutes"],
              },
            },
          },
        },
      },
    },
  },
  {
    name: "find_free_slots",
    description: "Find conflict-free calendar slots between startDate and endDate (YYYY-MM-DD).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string" },
        endDate: { type: "string" },
        durationMinutes: { type: "number" },
        preferredStartHour: { type: "number" },
        preferredEndHour: { type: "number" },
      },
      required: ["startDate", "endDate", "durationMinutes"],
    },
  },
  {
    name: "get_saved_context",
    description: "Retrieve saved personal context, analyses, and decisions from Thinking Memory.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        kinds: {
          type: "array",
          items: { type: "string", enum: ["USER_CONTEXT", "ANALYSIS", "DECISION"] },
        },
      },
    },
  },
  {
    name: "web_lookup_reference",
    description: "Single-shot external web lookup (max 1/turn) for missing real-world benchmarks/timelines.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
      },
      required: ["query"],
    },
  },
  {
    name: "simulate_changes",
    description: "Dry-run [{tool,args}] via SSOT validator.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        operations: { type: "array", items: { type: "object" } },
        hardConstraints: { type: "object" },
      },
      required: ["operations"],
    },
  },
  {
    name: "declare_constraints",
    description: "Register narrative constraints for SSOT.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        goals: { type: "array", items: { type: "string" } },
        hardDeadlines: { type: "array", items: { type: "object" } },
        fixedBusySlots: { type: "array", items: { type: "object" } },
        energyLevel: { type: "string", enum: ["LOW", "MEDIUM", "HIGH"] },
        maxDailyMinutes: { type: "number" },
        maxContinuousMinutes: { type: "number" },
        noWorkAfterMinute: { type: "number" },
        noWorkBeforeMinute: { type: "number" },
        softPreferences: { type: "array", items: { type: "string" } },
      },
    },
  },

  // --- WRITE & CONTROL TOOLS (staged into server pipeline) ---
  {
    name: "create_goal_tree",
    description: "Propose/create structured plan (Goal + optional Project, Milestones, Measurements, Actions).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        rationale: { type: "string" },
        expectedOutcome: { type: "string" },
        estimatedResources: { type: "array", items: { type: "string" } },
        estimatedCosts: { type: "array", items: { type: "string" } },
        risks: {
          type: "array",
          items: {
            type: "object",
            properties: { risk: { type: "string" }, mitigation: { type: "string" } },
            required: ["risk", "mitigation"],
          },
        },
        assumptions: { type: "array", items: { type: "string" } },
        goal: {
          type: "object",
          properties: {
            title: { type: "string" },
            description: { type: "string" },
            category: { type: "string" },
            successCriteria: { type: "string" },
            targetDate: { type: "string" },
            priorityTier: { type: "string", enum: ["TIER_1", "TIER_2", "MAINTENANCE", "SOMEDAY"] },
          },
          required: ["title"],
        },
        project: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            deadline: { type: "string" },
          },
          required: ["name"],
        },
        milestones: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              targetDate: { type: "string" },
              completionCriteria: { type: "string" },
            },
            required: ["title"],
          },
        },
        measurements: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              valueType: { type: "string", enum: ["NUMBER", "BOOLEAN", "TEXT"] },
              unit: { type: "string" },
              targetValue: { type: ["number", "boolean", "string", "null"] },
            },
            required: ["label", "valueType"],
          },
        },
        actions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
              dueDate: { type: "string" },
              estimatedDurationMinutes: { type: "number" },
              recurrenceRule: { type: "string" },
            },
            required: ["title"],
          },
        },
      },
      required: ["goal"],
    },
  },
  {
    name: "create_entity",
    description: "Create a goal, project, milestone, action, or measurement.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        entityType: { type: "string", enum: ["goal", "project", "milestone", "action", "measurement"] },
        data: {
          type: "object",
          description: "title/name, goalId, projectId, priority, dueDate, targetDate, estimatedDurationMinutes, valueType, unit, targetValue.",
        },
      },
      required: ["entityType", "data"],
    },
  },
  {
    name: "update_entity",
    description: "Patch an existing goal, project, milestone, action, or measurement by ID.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        entityType: { type: "string", enum: ["goal", "project", "milestone", "action", "measurement"] },
        id: { type: "string" },
        patch: { type: "object" },
      },
      required: ["entityType", "id", "patch"],
    },
  },
  {
    name: "delete_entity",
    description: "Archive/soft-delete an entity by ID (requires confirmation).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        entityType: { type: "string", enum: ["goal", "project", "milestone", "action", "measurement"] },
        id: { type: "string" },
        reason: { type: "string" },
      },
      required: ["entityType", "id"],
    },
  },
  {
    name: "complete_action",
    description: "Mark an action as COMPLETED.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionId: { type: "string" },
        executionNote: { type: "string" },
      },
      required: ["actionId"],
    },
  },
  {
    name: "reopen_action",
    description: "Reopen a completed/cancelled action to TODO.",
    parametersJsonSchema: {
      type: "object",
      properties: { actionId: { type: "string" } },
      required: ["actionId"],
    },
  },
  {
    name: "schedule_action",
    description: "Schedule an existing action on date (YYYY-MM-DD).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionId: { type: "string" },
        date: { type: "string" },
        startHour: { type: "number" },
        startMinute: { type: "number" },
        durationMinutes: { type: "number" },
      },
      required: ["actionId", "date", "startHour", "durationMinutes"],
    },
  },
  {
    name: "create_scheduled_event",
    description: "Create a new action and schedule it on date (YYYY-MM-DD).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
        date: { type: "string" },
        startHour: { type: "number" },
        startMinute: { type: "number" },
        durationMinutes: { type: "number" },
      },
      required: ["title", "date", "startHour", "durationMinutes"],
    },
  },
  {
    name: "move_schedule",
    description: "Move an existing schedule block to toDate (YYYY-MM-DD).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        scheduleId: { type: "string" },
        toDate: { type: "string" },
        toStartHour: { type: "number" },
        toStartMinute: { type: "number" },
        durationMinutes: { type: "number" },
      },
      required: ["scheduleId", "toDate", "toStartHour"],
    },
  },
  {
    name: "remove_schedule",
    description: "Remove a schedule block without deleting its action.",
    parametersJsonSchema: {
      type: "object",
      properties: { scheduleId: { type: "string" } },
      required: ["scheduleId"],
    },
  },
  {
    name: "shift_due_date",
    description: "Change dueDate/scheduledDate of an existing action to toDate (YYYY-MM-DD).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionId: { type: "string" },
        toDate: { type: "string" },
      },
      required: ["actionId", "toDate"],
    },
  },
  {
    name: "bulk_reschedule",
    description: "Move multiple schedules or shift multiple due dates in one batch.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        moves: {
          type: "array",
          items: {
            type: "object",
            properties: {
              scheduleId: { type: "string" },
              toDate: { type: "string" },
              toStartHour: { type: "number" },
              toStartMinute: { type: "number" },
              durationMinutes: { type: "number" },
            },
            required: ["scheduleId", "toDate", "toStartHour"],
          },
        },
        shifts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              actionId: { type: "string" },
              toDate: { type: "string" },
            },
            required: ["actionId", "toDate"],
          },
        },
        reason: { type: "string" },
      },
    },
  },
  {
    name: "split_action",
    description: "Split a large action into smaller 30-60m child actions.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionId: { type: "string" },
        parts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              estimatedDurationMinutes: { type: "number" },
              dueDate: { type: "string" },
              priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
            },
            required: ["title", "estimatedDurationMinutes"],
          },
        },
        archiveOriginal: { type: "boolean" },
      },
      required: ["actionId", "parts"],
    },
  },
  {
    name: "save_thinking_record",
    description: "Save durable user context, analysis, or decision with revisit conditions.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["USER_CONTEXT", "ANALYSIS", "DECISION"] },
        title: { type: "string" },
        summary: { type: "string" },
        impactLevel: { type: "string", enum: ["SOFT", "COMMITTED"] },
        revisitConditions: { type: "array", items: { type: "string" } },
        revisitAfterDate: { type: "string" },
        supersedesRecordId: { type: "string" },
        linkedEntityIds: {
          type: "array",
          items: {
            type: "object",
            properties: {
              targetType: { type: "string", enum: ["GOAL", "PROJECT", "MILESTONE", "ACTION", "SCHEDULE", "THINKING_RECORD"] },
              targetId: { type: "string" },
              relation: { type: "string", enum: ["INFORMS", "MOTIVATES", "CONSTRAINS", "SUPERSEDES", "DEFERRED_FROM", "RELATED"] },
            },
            required: ["targetType", "targetId"],
          },
        },
        body: { type: "object" },
      },
      required: ["kind", "title", "summary"],
    },
  },
  {
    name: "record_capacity_feedback",
    description: "Record user workload feedback (OVERLOADED, BALANCED, UNDERLOADED).",
    parametersJsonSchema: {
      type: "object",
      properties: {
        sentiment: { type: "string", enum: ["OVERLOADED", "BALANCED", "UNDERLOADED"] },
        note: { type: "string" },
      },
      required: ["sentiment"],
    },
  },
  {
    name: "plan_schedule",
    description: "Schedule unscheduled/overdue tasks into free slots.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionIds: { type: "array", items: { type: "string" } },
        filter: { type: "string", enum: ["overdue", "unscheduled_high", "all_unscheduled"] },
        startDate: { type: "string" },
        endDate: { type: "string" },
        preference: { type: "string", enum: ["morning", "afternoon", "spread"] },
        dryRun: { type: "boolean" },
      },
    },
  },
  {
    name: "reschedule_range",
    description: "Move schedules/tasks from fromDate..fromEndDate.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        fromDate: { type: "string" },
        fromEndDate: { type: "string" },
        toDate: { type: "string" },
        strategy: { type: "string", enum: ["move_all_spread", "keep_urgent_move_rest", "defer_low_medium"] },
        dryRun: { type: "boolean" },
      },
      required: ["fromDate"],
    },
  },
  {
    name: "rebalance_overload",
    description: "Rebalance overloaded days with 2-3 options.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string" },
        horizonDays: { type: "number" },
        dryRun: { type: "boolean" },
      },
    },
  },
  {
    name: "ask_user",
    description: "Ask 1-4 concise clarification questions with options and a recommendation.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        reply: { type: "string" },
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              question: { type: "string" },
              options: { type: "array", items: { type: "string" } },
              recommendedOption: { type: "string" },
              allowCustom: { type: "boolean" },
              why: { type: "string" },
            },
            required: ["id", "question", "options"],
          },
        },
      },
      required: ["questions"],
    },
  },
];

export const ALL_TOOL_NAMES = new Set(AGENT_TOOL_DECLARATIONS.map((t) => t.name));

const ROUTE_TOOL_ALLOWLIST: Record<AgentRouteKind, Set<string>> = {
  CHITCHAT_INFO: new Set(["get_workspace_overview", "get_saved_context"]),
  EMOTIONAL_SUPPORT: new Set([
    "get_schedule",
    "analyze_workload",
    "find_free_slots",
    "record_capacity_feedback",
    "save_thinking_record",
  ]),
  FAST_ACTION: new Set([
    "search_entities",
    "get_entity",
    "get_schedule",
    "find_free_slots",
    "create_entity",
    "update_entity",
    "complete_action",
    "reopen_action",
    "schedule_action",
    "create_scheduled_event",
    "move_schedule",
    "remove_schedule",
    "shift_due_date",
  ]),
  PLANNER: ALL_TOOL_NAMES,
};

const ROUTE_DECLARATIONS_CACHE: Record<AgentRouteKind, LLMToolDeclaration[]> = {
  CHITCHAT_INFO: AGENT_TOOL_DECLARATIONS.filter((t) => ROUTE_TOOL_ALLOWLIST.CHITCHAT_INFO.has(t.name)),
  EMOTIONAL_SUPPORT: AGENT_TOOL_DECLARATIONS.filter((t) => ROUTE_TOOL_ALLOWLIST.EMOTIONAL_SUPPORT.has(t.name)),
  FAST_ACTION: AGENT_TOOL_DECLARATIONS.filter((t) => ROUTE_TOOL_ALLOWLIST.FAST_ACTION.has(t.name)),
  PLANNER: AGENT_TOOL_DECLARATIONS,
};

export function getToolNamesForRoute(route: AgentRouteKind): Set<string> {
  return ROUTE_TOOL_ALLOWLIST[route];
}

export function getToolDeclarationsForRoute(route: AgentRouteKind): LLMToolDeclaration[] {
  return ROUTE_DECLARATIONS_CACHE[route];
}
