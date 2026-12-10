import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../../src/server/app.ts";

const RUN_LIVE = process.env.RUN_LIVE_AI_TESTS === "true" && Boolean(process.env.GEMINI_API_KEY);

describe.skipIf(!RUN_LIVE)("@live Universal Agent with real Gemini API", () => {
  it("handles natural Vietnamese planning turn end-to-end", async () => {
    const dbPath = path.join(os.tmpdir(), `flow-up-live-${Date.now()}.sqlite`);
    const app = createApp({ dbPath, config: { auth: { devMode: true } } });
    try {
      const reg = await app.container.authService.register({ email: "live@flow-up.vn", password: "live-password-123" });
      if (!reg.success || reg.data.status !== "authenticated") throw new Error("Auth failed");
      const ws = await app.container.workspaceService.createWorkspace(reg.data.user, "Live Space");
      if (!ws.success) throw new Error("WS failed");
      const user = { ...reg.data.user, workspaceId: ws.data.id };

      const res = await app.container.universalAgentService.handleTurn(user, {
        message: "Cảm ơn nhé, bạn hỗ trợ được những gì?",
        lang: "vi",
        today: "2026-12-10",
      });
      expect(res.status).toBe("INFO");
      expect(res.reply.length).toBeGreaterThan(10);
    } finally {
      await app.close();
      try { fs.unlinkSync(dbPath); } catch { /* ignore */ }
    }
  }, 60_000);
});
