/**
 * Runs once when a Next.js server instance starts.
 * Starts the background menu refresh (see src/lib/menus/auto-sync.ts).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const { startMenuAutoSync } = await import("@/lib/menus/auto-sync");
  startMenuAutoSync();
}
