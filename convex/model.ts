// Shared server-side helpers. Nothing here is callable from the client.
import { ConvexError } from "convex/values";
import { MutationCtx, QueryCtx } from "./_generated/server";

const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;

// ─── Input validation ────────────────────────────────────────────────────────

const GAME_NAMES = new Set([
  "Muay Thai Game", "Muay Thai Arena",
  "Block Jump Game", "Squat Surfer",
  "Squat Game", "Rich Or Mess",
  "Walking Game", "RPG Fit Quest",
  "FitQuest",
]);
const DIFFICULTIES = new Set(["Easy", "Medium", "Hard"]);

export const MAX_TIMELINE_POINTS = 1000; // 30 min at 1 point / 5 s is 360

function invalid(field: string): never {
  throw new ConvexError({ code: "INVALID_INPUT", field });
}

export function checkNumber(field: string, value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max) invalid(field);
}

export function checkGame(gameName: string, difficulty: string) {
  if (!GAME_NAMES.has(gameName)) invalid("gameName");
  if (!DIFFICULTIES.has(difficulty)) invalid("difficulty");
}

/** Validates a profile and returns the cleaned-up name. */
export function checkProfile(name: string, age: number): string {
  const cleaned = name.trim();
  if (cleaned.length < 1 || cleaned.length > 40) invalid("name");
  if (!Number.isInteger(age)) invalid("age");
  checkNumber("age", age, 1, 120);
  return cleaned;
}

// ─── Rate limiting (fixed window) ────────────────────────────────────────────

/**
 * Counts one event against `key`; returns false once `max` is exceeded.
 * Note: if the calling mutation throws, its count is rolled back too.
 */
export async function consumeRateLimit(
  ctx: MutationCtx,
  key: string,
  max: number,
  windowMs: number,
): Promise<boolean> {
  const now = Date.now();
  const row = await ctx.db
    .query("rate_limits")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();

  if (!row) {
    await ctx.db.insert("rate_limits", { key, count: 1, windowStart: now });
    return true;
  }
  if (now - row.windowStart >= windowMs) {
    await ctx.db.patch(row._id, { count: 1, windowStart: now });
    return true;
  }
  if (row.count >= max) return false;
  await ctx.db.patch(row._id, { count: row.count + 1 });
  return true;
}

export async function enforceRateLimit(
  ctx: MutationCtx, key: string, max: number, windowMs: number,
) {
  if (!(await consumeRateLimit(ctx, key, max, windowMs))) {
    throw new ConvexError({ code: "RATE_LIMITED" });
  }
}

// ─── Admin sessions ──────────────────────────────────────────────────────────

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Only a hash of the token is stored, so a database leak exposes no usable session. */
export async function findAdminSession(ctx: QueryCtx, token: string) {
  const tokenHash = await sha256Hex(token);
  const session = await ctx.db
    .query("admin_sessions")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  return session && session.expiresAt > Date.now() ? session : null;
}

export async function requireAdmin(ctx: MutationCtx, token: string) {
  if (!(await findAdminSession(ctx, token))) {
    throw new ConvexError({ code: "UNAUTHORIZED" });
  }
}
