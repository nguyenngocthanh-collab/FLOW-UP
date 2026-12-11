
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.ts";

// Robust .env / .env.local reader (checks both cwd and repo root, strips BOM, fills empty vars)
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
      const val = trimmed
        .slice(eqIdx + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
      if (!key) continue;
      if (!(key in process.env) || !process.env[key]?.trim()) {
        process.env[key] = val;
      }
    }
  } catch {
    // ignore unreadable env file
  }
}

function loadEnv(): void {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
  const candidates = [
    path.resolve(process.cwd(), ".env.local"),
    path.resolve(process.cwd(), ".env"),
    path.resolve(repoRoot, ".env.local"),
    path.resolve(repoRoot, ".env"),
  ];
  for (const p of new Set(candidates)) {
    loadEnvFile(p);
  }
}

loadEnv();

function positiveLimit(name: string, fallback: number, max: number): number {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) ? Math.max(1, Math.min(max, Math.trunc(value))) : fallback;
}

const port = Number(process.env.PORT || 3001);
const dbPath = process.env.DATABASE_PATH || "./data/flow-up.db";
const corsOrigin = process.env.CORS_ORIGIN || "*";

const nodeEnv = process.env.NODE_ENV || "development";
const isProduction = nodeEnv === "production";

const authDevMode = process.env.AUTH_DEV_MODE;

if (
  authDevMode !== undefined &&
  authDevMode !== "true" &&
  authDevMode !== "false"
) {
  throw new Error(
    "AUTH_DEV_MODE must be either 'true' or 'false'."
  );
}

const devMode = !isProduction && authDevMode === "true";

if (isProduction && authDevMode === "true") {
  throw new Error(
    "AUTH_DEV_MODE cannot be enabled in production."
  );
}

if (isProduction && (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY)) {
  throw new Error(
    "SUPABASE_URL and SUPABASE_ANON_KEY are required in production."
  );
}

const app = createApp({
  dbPath,
  corsOrigin,
  config: {
    auth: {
      supabaseUrl: process.env.SUPABASE_URL,
      supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
      devMode
    },
    ai: {
      apiKey: process.env.AI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim(),
      model: process.env.AI_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
      timeoutMs: positiveLimit("AI_TIMEOUT_MS", 75000, 120000),
      perUserDaily: positiveLimit("AI_DAILY_USER_LIMIT", 12, 100),
      globalDaily: positiveLimit("AI_DAILY_GLOBAL_LIMIT", 90, 1000),
      enableFallback: true,
    },
  }
});

const hasAiKey = Boolean(
  process.env.AI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || process.env.GOOGLE_API_KEY?.trim()
);
const activeAiModel = process.env.AI_MODEL?.trim() || process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";

app.server.listen(port, () => {
  console.log("====================================================");
  console.log(`  FLOW-UP Backend Server running on port ${port}`);
  console.log(`  Health Check: http://localhost:${port}/health`);
  console.log(`  API Base:     http://localhost:${port}/api`);
  console.log(`  Database:     ${dbPath}`);
  console.log(`  Environment:  ${nodeEnv}`);
  console.log(`  Dev Mode:     ${devMode ? "ENABLED" : "DISABLED"}`);
  console.log(`  AI Provider:  ${process.env.AI_PROVIDER || "gemini"} (${activeAiModel}) — Key: ${hasAiKey ? "CONFIGURED" : "MISSING"}`);
  console.log("====================================================");
});

const shutdown = async () => {
  console.log("\nStopping FLOW-UP server...");

  try {
    await app.close();
    console.log("FLOW-UP server gracefully stopped.");
    process.exit(0);
  } catch (err) {
    console.error("Error during shutdown:", err);
    process.exit(1);
  }
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
