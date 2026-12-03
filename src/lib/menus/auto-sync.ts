/**
 * In-process menu refresh for self-hosted / local servers.
 *
 * Started from src/instrumentation.ts when the Node.js server boots. Shortly
 * after startup, and then every CHECK_MINUTES, it looks at the newest finished
 * sync run; if none succeeded within MENU_AUTO_SYNC_HOURS (default 6) it runs
 * the same job as /api/cron/sync. This keeps upcoming menus filled in without
 * anyone running `npm run menus:sync` by hand.
 *
 * Running inside the server process matters for the embedded PGlite database,
 * which only one process may open at a time (a separate OS scheduled task would
 * collide with a running dev server).
 *
 * Off on Vercel (serverless; vercel.json cron handles it there) and when
 * MENU_AUTO_SYNC=false.
 */
import { and, desc, inArray, ne } from "drizzle-orm";
import { ensureBootstrapped } from "@/db/bootstrap";
import { getDb } from "@/db/client";
import { syncRuns } from "@/db/schema";
import { reestimateOutdated, syncAllScheduled } from "./sync";

const CHECK_MINUTES = 30;
const STARTUP_DELAY_MS = 10_000;

const state = globalThis as unknown as { __cnoAutoSync?: { timer: NodeJS.Timeout; running: boolean } };

function intervalHours(): number {
  const n = Number(process.env.MENU_AUTO_SYNC_HOURS);
  return Number.isFinite(n) && n >= 1 ? n : 6;
}

export function autoSyncEnabled(): boolean {
  if (process.env.MENU_AUTO_SYNC === "false") return false;
  if (process.env.VERCEL) return false;
  return true;
}

async function lastSuccessfulSync(): Promise<Date | null> {
  const db = await getDb();
  const [row] = await db
    .select({ startedAt: syncRuns.startedAt })
    .from(syncRuns)
    .where(and(inArray(syncRuns.status, ["success", "partial"]), ne(syncRuns.provider, "demo"), ne(syncRuns.trigger, "import")))
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);
  return row?.startedAt ?? null;
}

async function tick(): Promise<void> {
  const s = state.__cnoAutoSync;
  if (!s || s.running) return;
  s.running = true;
  try {
    await ensureBootstrapped();
    const last = await lastSuccessfulSync();
    const ageHours = last ? (Date.now() - last.getTime()) / 3_600_000 : Infinity;
    if (ageHours < intervalHours()) return;
    const results = await syncAllScheduled();
    const re = await reestimateOutdated(200);
    for (const r of results) {
      console.log(`[menu auto-sync] ${r.university}: ${r.result.status}${r.result.error ? ` (${r.result.error})` : ""}`);
    }
    if (re.updated) console.log(`[menu auto-sync] re-estimated ${re.updated} foods`);
  } catch (e) {
    console.error("[menu auto-sync] failed:", e);
  } finally {
    s.running = false;
  }
}

export function startMenuAutoSync(): void {
  if (!autoSyncEnabled() || state.__cnoAutoSync) return;
  const timer = setInterval(() => void tick(), CHECK_MINUTES * 60_000);
  timer.unref();
  state.__cnoAutoSync = { timer, running: false };
  console.log(`[menu auto-sync] on: checks every ${CHECK_MINUTES} min, refreshes menus older than ${intervalHours()} h`);
  setTimeout(() => void tick(), STARTUP_DELAY_MS).unref();
}
