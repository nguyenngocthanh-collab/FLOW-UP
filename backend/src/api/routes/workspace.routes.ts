import type { Router } from "../router.ts";
import { getStatusCodeForError, sendError, sendSuccess } from "../http.ts";

export function registerWorkspaceRoutes(router: Router): void {
  router.get(
    "/api/workspaces",
    async (ctx) => {
      const result = await ctx.container.workspaceService.listWorkspaces(ctx.user!);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.post(
    "/api/workspaces",
    async (ctx) => {
      const name = (ctx.body as { name?: unknown } | null)?.name;
      const result = await ctx.container.workspaceService.createWorkspace(ctx.user!, typeof name === "string" ? name : "");
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 201, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.delete(
    "/api/workspaces/:id",
    async (ctx) => {
      const result = await ctx.container.workspaceService.deleteWorkspace(ctx.user!, ctx.params.id);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, { deleted: result.data }, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.post(
    "/api/workspaces/initialize",
    async (ctx) => {
      const result = await ctx.container.workspaceService.initializePersonalWorkspace(ctx.user!);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 201, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/workspaces/current",
    async (ctx) => {
      const result = await ctx.container.workspaceService.getCurrentWorkspace(ctx.user!);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.get(
    "/api/workspaces/overview",
    async (ctx) => {
      const result = await ctx.container.workspaceService.getWorkspaceOverview(ctx.user!);
      if (!result.success) {
        const status = getStatusCodeForError(result.error.code);
        sendError(ctx.res, status, result.error.code, result.error.message, ctx.corsOrigin);
        return;
      }
      sendSuccess(ctx.res, result.data, 200, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );

  router.post(
    "/api/workspaces/demo-seed",
    async (ctx) => {
      const body = (ctx.body && typeof ctx.body === "object" ? ctx.body : {}) as { lang?: string };
      const vi = body.lang !== "en";
      const wsName = vi ? "Khởi nghiệp & Cá nhân (Mẫu)" : "Startup & Life (Sample)";

      const createdWs = await ctx.container.workspaceService.createWorkspace(ctx.user!, wsName);
      if (!createdWs.success) {
        const status = getStatusCodeForError(createdWs.error.code);
        sendError(ctx.res, status, createdWs.error.code, createdWs.error.message, ctx.corsOrigin);
        return;
      }

      const workspace = createdWs.data;
      const scopedUser = { ...ctx.user!, workspaceId: workspace.id };
      const pad = (n: number) => String(n).padStart(2, "0");
      const dayISO = (offset: number) => {
        const d = new Date();
        d.setDate(d.getDate() + offset);
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
      };
      const slotISO = (offset: number, hour: number, minute = 0) => {
        const d = new Date(`${dayISO(offset)}T${pad(hour)}:${pad(minute)}:00`);
        return d.toISOString();
      };

      // 1. Primary Startup Goal (Tier 1, 55%)
      const g1 = await ctx.container.goalService.createGoal(scopedUser, {
        title: vi ? "Ra mắt FLOW-UP cho Hội đồng Khởi nghiệp 15/12" : "Launch FLOW-UP for Dec 15 Startup Council",
        description: vi ? "Hoàn thiện sản phẩm bản dùng được hoàn chỉnh, kiểm thử mượt mà và sẵn sàng thuyết trình." : "Ship a complete, polished product ready for live demo.",
        category: vi ? "Khởi nghiệp" : "Startup",
        successCriteria: vi ? "Đạt bản phát hành ổn định, demo trực tiếp không lỗi và có phản hồi thực tế từ người dùng." : "Stable release, zero-crash demo, and real beta user feedback.",
        targetDate: dayISO(6),
        priorityTier: "TIER_1",
        timeAllocationWeight: 55,
      });

      // 2. Health Goal (Tier 2, 25%)
      const g2 = await ctx.container.goalService.createGoal(scopedUser, {
        title: vi ? "Duy trì thể lực & chạy bền 5km không đuối sức" : "Build stamina & run 5K comfortably",
        description: vi ? "Giữ năng lượng cao trong tuần nước rút, tránh kiệt sức." : "Keep physical energy steady during sprint weeks.",
        category: vi ? "Sức khỏe" : "Health",
        successCriteria: vi ? "Chạy đều 4 buổi/tuần và hoàn thành 5km dưới 30 phút." : "4 sessions/week and 5K under 30 minutes.",
        targetDate: dayISO(45),
        priorityTier: "TIER_2",
        timeAllocationWeight: 25,
      });

      // 3. Intention-only Goal (0 actions — intentionally showcases "Mới là dự định")
      await ctx.container.goalService.createGoal(scopedUser, {
        title: vi ? "Đọc 12 cuốn sách tư duy sản phẩm & tăng trưởng" : "Read 12 books on product strategy & growth",
        description: vi ? "Mục tiêu dài hạn giúp mở rộng góc nhìn quản trị sản phẩm." : "Long-term learning intention.",
        category: vi ? "Phát triển bản thân" : "Learning",
        targetDate: dayISO(180),
        priorityTier: "SOMEDAY",
        timeAllocationWeight: 10,
      });

      if (g1.success) {
        // Project under Goal 1
        const p1 = await ctx.container.workspaceService.createProject(scopedUser, {
          name: vi ? "Hoàn thiện bản Release v1.0 & Slide Pitch" : "Finalize Release v1.0 & Pitch Deck",
          description: vi ? "Chốt toàn bộ tính năng lõi, kiểm thử trình duyệt và tập thuyết trình 7 phút." : "Finish core features, browser QA, and 7-min pitch rehearsal.",
          goalId: g1.data.id,
          startDate: dayISO(-4),
          deadline: dayISO(5),
          status: "ACTIVE",
        });

        const m1 = await ctx.container.milestoneService.createMilestone(scopedUser, {
          goalId: g1.data.id,
          title: vi ? "Đóng băng cấu trúc dữ liệu & API backend" : "Freeze core data model & backend APIs",
          completionCriteria: vi ? "Toàn bộ unit test và integration test xanh 100%" : "100% backend tests green",
          targetDate: dayISO(-1),
        });
        if (m1.success) {
          await ctx.container.milestoneService.completeMilestone(scopedUser, m1.data.id);
        }

        await ctx.container.milestoneService.createMilestone(scopedUser, {
          ...(p1.success ? { projectId: p1.data.id } : { goalId: g1.data.id }),
          title: vi ? "Chạy thử nghiệm hoàn chỉnh kịch bản demo 15/12" : "Complete full Dec 15 demo rehearsal",
          completionCriteria: vi ? "Demo liền mạch 6 luồng chính không lỗi vặt" : "All 6 core workflows pass smoothly",
          targetDate: dayISO(4),
        });

        // KPIs for Goal 1
        const kpi1 = await ctx.container.measurementService.createMeasurement(scopedUser, {
          goalId: g1.data.id,
          label: vi ? "Mức độ hoàn thiện tính năng lõi" : "Core feature completeness",
          valueType: "NUMBER",
          unit: "%",
          targetValue: 100,
        });
        await ctx.container.measurementService.recordMeasurementValue(scopedUser, {
          measurementId: kpi1.id,
          value: 78,
          note: vi ? "Đã nối xong API, còn tinh chỉnh giao diện & kiểm thử." : "APIs connected; finalizing UI polish & QA.",
        });

        const kpi2 = await ctx.container.measurementService.createMeasurement(scopedUser, {
          goalId: g1.data.id,
          label: vi ? "Số người dùng thử nghiệm thực tế" : "Beta testers interviewed",
          valueType: "NUMBER",
          unit: vi ? "người" : "users",
          targetValue: 20,
        });
        await ctx.container.measurementService.recordMeasurementValue(scopedUser, {
          measurementId: kpi2.id,
          value: 14,
          note: vi ? "Thu thập phản hồi từ bạn cùng lớp & CLB khởi nghiệp." : "Collected feedback from peers & startup club.",
        });

        if (p1.success) {
          const aDone = await ctx.container.actionService.createAction(scopedUser, {
            projectId: p1.data.id,
            title: vi ? "Rà soát luồng tạo Mục tiêu → Dự án → Hành động" : "Audit Goal → Project → Action workflow",
            priority: "HIGH",
            dueDate: dayISO(-1),
            estimatedDurationMinutes: 45,
          });
          if (aDone.success) {
            await ctx.container.actionService.completeAction(scopedUser, aDone.data.id);
            await ctx.container.actionService.recordExecution(scopedUser, aDone.data.id, {
              actualStartedAt: slotISO(-1, 9, 0),
              actualCompletedAt: slotISO(-1, 9, 45),
              actualDurationMinutes: 45,
              executionNote: vi ? "Đã sửa triệt để lỗi mất state và kiểm tra phân cấp." : "Fixed state bugs and verified hierarchy.",
            });
          }

          const aToday1 = await ctx.container.actionService.createAction(scopedUser, {
            projectId: p1.data.id,
            title: vi ? "Hoàn thiện slide trình bày bài toán & điểm khác biệt AI" : "Polish problem & structured AI slides",
            description: vi ? "Nhấn mạnh bảng hỏi thích ứng và động cơ chống quá tải thay vì chatbot tự do." : "Highlight adaptive intake and burnout guard.",
            priority: "URGENT",
            dueDate: dayISO(0),
            scheduledDate: dayISO(0),
            estimatedDurationMinutes: 60,
          });
          if (aToday1.success) {
            await ctx.container.actionService.updateActionStatus(scopedUser, aToday1.data.id, "IN_PROGRESS");
            await ctx.container.planningService.createSchedule(scopedUser, {
              actionId: aToday1.data.id,
              startAt: slotISO(0, 9, 0),
              endAt: slotISO(0, 10, 0),
              dailyPlanId: null,
            }).catch(() => {});
          }

          const aToday2 = await ctx.container.actionService.createAction(scopedUser, {
            projectId: p1.data.id,
            title: vi ? "Quay video dự phòng 2 phút luồng dùng app mượt mà" : "Record 2-minute backup product demo video",
            priority: "HIGH",
            dueDate: dayISO(1),
            scheduledDate: dayISO(1),
            estimatedDurationMinutes: 45,
          });
          if (aToday2.success) {
            await ctx.container.planningService.createSchedule(scopedUser, {
              actionId: aToday2.data.id,
              startAt: slotISO(1, 14, 0),
              endAt: slotISO(1, 14, 45),
              dailyPlanId: null,
            }).catch(() => {});
          }

          // Unscheduled action for Smart Scheduler demo
          await ctx.container.actionService.createAction(scopedUser, {
            projectId: p1.data.id,
            title: vi ? "Tập duyệt Q&A 10 câu hỏi phản biện từ Hội đồng" : "Rehearse 10 startup council Q&A questions",
            priority: "HIGH",
            dueDate: dayISO(2),
            estimatedDurationMinutes: 50,
          });
        }
      }

      if (g2.success) {
        const kpiRun = await ctx.container.measurementService.createMeasurement(scopedUser, {
          goalId: g2.data.id,
          label: vi ? "Số buổi chạy bộ/tuần" : "Weekly run sessions",
          valueType: "NUMBER",
          unit: vi ? "buổi" : "runs",
          targetValue: 4,
        });
        await ctx.container.measurementService.recordMeasurementValue(scopedUser, {
          measurementId: kpiRun.id,
          value: 2,
          note: vi ? "Duy trì tốt sáng Thứ 2 và Thứ 4." : "Consistent Mon & Wed mornings.",
        });

        const aRun = await ctx.container.actionService.createAction(scopedUser, {
          goalId: g2.data.id,
          title: vi ? "Chạy bộ nhẹ giãn đầu óc 30 phút" : "Easy 30-min recovery run",
          priority: "MEDIUM",
          dueDate: dayISO(0),
          scheduledDate: dayISO(0),
          estimatedDurationMinutes: 30,
          recurrenceRule: "WEEKLY",
        });
        if (aRun.success) {
          await ctx.container.planningService.createSchedule(scopedUser, {
            actionId: aRun.data.id,
            startAt: slotISO(0, 17, 30),
            endAt: slotISO(0, 18, 0),
            dailyPlanId: null,
          }).catch(() => {});
        }
      }

      // Independent Project (no Goal)
      const pExam = await ctx.container.workspaceService.createProject(scopedUser, {
        name: vi ? "Ôn thi cuối kỳ môn Cơ sở dữ liệu" : "Final Exam Prep: Database Systems",
        description: vi ? "Dự án học tập độc lập, hoàn thành trước kỳ thi tuần sau." : "Independent study deliverable.",
        startDate: dayISO(-2),
        deadline: dayISO(8),
        status: "ACTIVE",
      });
      if (pExam.success) {
        await ctx.container.actionService.createAction(scopedUser, {
          projectId: pExam.data.id,
          title: vi ? "Giải 2 đề mẫu chuẩn hóa 3NF & SQL JOIN" : "Solve 2 practice papers on 3NF & SQL JOINs",
          priority: "MEDIUM",
          dueDate: dayISO(3),
          estimatedDurationMinutes: 60,
        });
      }

      // Standalone quick actions (including 1 scheduled meeting today & 1 overdue chore)
      const aMeeting = await ctx.container.actionService.createAction(scopedUser, {
        title: vi ? "Họp nhanh với Mentor góp ý bản Demo" : "Quick sync with Mentor on demo script",
        description: vi ? "Họp đột xuất 30 phút qua Google Meet." : "30-min ad-hoc sync.",
        priority: "HIGH",
        dueDate: dayISO(0),
        scheduledDate: dayISO(0),
        estimatedDurationMinutes: 30,
      });
      if (aMeeting.success) {
        await ctx.container.planningService.createSchedule(scopedUser, {
          actionId: aMeeting.data.id,
          startAt: slotISO(0, 15, 0),
          endAt: slotISO(0, 15, 30),
          dailyPlanId: null,
        }).catch(() => {});
      }

      await ctx.container.actionService.createAction(scopedUser, {
        title: vi ? "Gửi email xác nhận lịch đăng ký gian hàng trưng bày" : "Confirm demo booth registration email",
        priority: "URGENT",
        dueDate: dayISO(-1), // Overdue to demonstrate Overdue & Smart Reschedule
        estimatedDurationMinutes: 20,
      });

      sendSuccess(ctx.res, workspace, 201, ctx.corsOrigin);
    },
    { requiresAuth: true }
  );
}
