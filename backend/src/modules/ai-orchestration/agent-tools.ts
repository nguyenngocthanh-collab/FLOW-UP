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
]);

export const AGENT_TOOL_DECLARATIONS: LLMToolDeclaration[] = [
  // --- READ TOOLS ---
  {
    name: "get_workspace_overview",
    description:
      "Return a compact overview of active goals, projects, milestones, open actions, and upcoming schedules with their IDs.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        includeCompleted: { type: "boolean", description: "Include recently completed actions (default false)." },
      },
    },
  },
  {
    name: "search_entities",
    description:
      "Fuzzy search across goals, projects, milestones, and actions by title/description (Vietnamese accent-insensitive). Always call before editing or deleting by name.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords or partial title to search for." },
        types: {
          type: "array",
          items: { type: "string", enum: ["goal", "project", "milestone", "action"] },
          description: "Optional filter of entity types.",
        },
        includeCompleted: { type: "boolean", description: "Include completed actions/milestones." },
      },
      required: ["query"],
    },
  },
  {
    name: "get_entity",
    description: "Fetch full details of a single goal, project, milestone, or action by its ID.",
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
    description: "Retrieve scheduled time blocks between startDate and endDate (YYYY-MM-DD) along with their action titles and priorities.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string", description: "YYYY-MM-DD" },
        endDate: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["startDate", "endDate"],
    },
  },
  {
    name: "analyze_workload",
    description:
      "Analyze real daily workload, calibrated capacity, burnout score, overdue/unscheduled items, and time conflicts. Supports dry-run hypotheticalChanges BEFORE proposing or executing schedule edits.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string", description: "YYYY-MM-DD (defaults to today)" },
        horizonDays: { type: "number", description: "7 to 28 days (default 7)" },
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
    description: "Find conflict-free open calendar slots respecting existing schedules, buffers, and busy windows.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        startDate: { type: "string", description: "YYYY-MM-DD" },
        endDate: { type: "string", description: "YYYY-MM-DD" },
        durationMinutes: { type: "number" },
        preferredStartHour: { type: "number" },
        preferredEndHour: { type: "number" },
      },
      required: ["startDate", "endDate", "durationMinutes"],
    },
  },
  {
    name: "get_saved_context",
    description:
      "Retrieve saved personal context, past analyses, and prior decisions (with revisit conditions) from FLOW-UP's Thinking Memory layer.",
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
    description:
      "Single-shot external web grounding (max 1 call per turn). Use ONLY when initiating a new plan or giving practical advice missing real-world benchmark/cost/method reference data.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Focused search query to get real benchmarks, timelines, or methods." },
      },
      required: ["query"],
    },
  },

  // --- WRITE & CONTROL TOOLS (staged into server pipeline) ---
  {
    name: "create_goal_tree",
    description:
      "Propose or create a structured plan (Goal + optional Project + Milestones + Measurements + Actions) with clear rationale, expected outcome, resources, costs, and risks.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        rationale: { type: "string", description: "Why this strategy fits the user's reality." },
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
            targetDate: { type: ["string", "null"] },
            priorityTier: { type: "string", enum: ["TIER_1", "TIER_2", "MAINTENANCE", "SOMEDAY"] },
          },
          required: ["title"],
        },
        project: {
          type: "object",
          properties: {
            name: { type: "string" },
            description: { type: "string" },
            deadline: { type: ["string", "null"] },
          },
          required: ["name"],
        },
        milestones: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              targetDate: { type: ["string", "null"] },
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
              unit: { type: ["string", "null"] },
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
              dueDate: { type: ["string", "null"] },
              estimatedDurationMinutes: { type: "number" },
              recurrenceRule: { type: ["string", "null"] },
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
    description: "Create a single goal, project, milestone, action, or measurement.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        entityType: { type: "string", enum: ["goal", "project", "milestone", "action", "measurement"] },
        data: {
          type: "object",
          description: "Fields for the entity (title/name, description, goalId, projectId, priority, dueDate, targetDate, estimatedDurationMinutes, valueType, unit, targetValue, etc.).",
        },
      },
      required: ["entityType", "data"],
    },
  },
  {
    name: "update_entity",
    description: "Partially patch an existing goal, project, milestone, action, or measurement by ID.",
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
    description: "Archive or soft-delete a goal, project, milestone, action, or measurement by ID. Always triggers confirmation.",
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
    description: "Mark an existing action as COMPLETED.",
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
    description: "Reopen a completed/cancelled action back to TODO.",
    parametersJsonSchema: {
      type: "object",
      properties: { actionId: { type: "string" } },
      required: ["actionId"],
    },
  },
  {
    name: "schedule_action",
    description: "Create a calendar schedule block for an EXISTING action ID.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionId: { type: "string" },
        date: { type: "string", description: "YYYY-MM-DD" },
        startHour: { type: "number" },
        startMinute: { type: "number" },
        durationMinutes: { type: "number" },
      },
      required: ["actionId", "date", "startHour", "durationMinutes"],
    },
  },
  {
    name: "create_scheduled_event",
    description: "Create a brand-new action AND schedule it at a specific date/time.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        title: { type: "string" },
        description: { type: "string" },
        priority: { type: "string", enum: ["LOW", "MEDIUM", "HIGH", "URGENT"] },
        date: { type: "string", description: "YYYY-MM-DD" },
        startHour: { type: "number" },
        startMinute: { type: "number" },
        durationMinutes: { type: "number" },
      },
      required: ["title", "date", "startHour", "durationMinutes"],
    },
  },
  {
    name: "move_schedule",
    description: "Move an existing schedule block to a new date/time.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        scheduleId: { type: "string" },
        toDate: { type: "string", description: "YYYY-MM-DD" },
        toStartHour: { type: "number" },
        toStartMinute: { type: "number" },
        durationMinutes: { type: "number" },
      },
      required: ["scheduleId", "toDate", "toStartHour"],
    },
  },
  {
    name: "remove_schedule",
    description: "Remove a calendar schedule block without deleting the underlying action.",
    parametersJsonSchema: {
      type: "object",
      properties: { scheduleId: { type: "string" } },
      required: ["scheduleId"],
    },
  },
  {
    name: "shift_due_date",
    description: "Change the dueDate/scheduledDate of an existing action.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        actionId: { type: "string" },
        toDate: { type: "string", description: "YYYY-MM-DD" },
      },
      required: ["actionId", "toDate"],
    },
  },
  {
    name: "bulk_reschedule",
    description: "Move multiple schedules or shift multiple due dates in one batch (e.g., handling a disruption or moving today's work).",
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
    description: "Split a large or overloaded action into smaller 30-60 minute child actions under the same Goal/Project.",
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
              dueDate: { type: ["string", "null"] },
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
    description:
      "Save durable personal context, analysis/option comparison, or user decision with revisit triggers into FLOW-UP's Thinking Memory layer.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        kind: { type: "string", enum: ["USER_CONTEXT", "ANALYSIS", "DECISION"] },
        title: { type: "string" },
        summary: { type: "string" },
        impactLevel: { type: "string", enum: ["SOFT", "COMMITTED"] },
        revisitConditions: { type: "array", items: { type: "string" } },
        revisitAfterDate: { type: ["string", "null"] },
        supersedesRecordId: { type: ["string", "null"] },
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
    description: "Record user's direct feedback on workload/energy (OVERLOADED, BALANCED, UNDERLOADED) to calibrate capacity.",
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
    name: "ask_user",
    description:
      "Ask the user 1-4 concise clarification or disambiguation questions with options, a recommended choice, and a brief reason.",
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
