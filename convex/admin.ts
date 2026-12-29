// Everything here except `login` requires a valid admin session token.
// Queries return null (rather than throwing) when the session is invalid, so
// an expired session sends the UI back to the login form instead of crashing it.
import { v } from "convex/values";
import { action, internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  HOUR, checkProfile, consumeRateLimit, findAdminSession, requireAdmin, sha256Hex,
} from "./model";

const SESSION_MS = 8 * HOUR;
const MIN_PASSWORD_LENGTH = 12;
const MAX_FAILED_LOGINS = 10;
const LOGIN_WINDOW_MS = HOUR / 4;

type LoginResult =
  | { status: "ok"; token: string; expiresAt: number }
  | { status: "wrong_password" | "locked" | "not_configured" };

// ─── Login ───────────────────────────────────────────────────────────────────

/** An action, because tokens need the cryptographically secure RNG. */
export const login = action({
  args: { password: v.string() },
  handler: async (ctx, args): Promise<LoginResult> => {
    const expected = process.env.ADMIN_PASSWORD;
    if (!expected || expected.length < MIN_PASSWORD_LENGTH) {
      return { status: "not_configured" };
    }
    // Comparing digests avoids leaking the password through response timing.
    const passwordOk =
      args.password.length <= 200 &&
      (await sha256Hex(args.password)) === (await sha256Hex(expected));

    const token = Array.from(
      crypto.getRandomValues(new Uint8Array(32)),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");
    const expiresAt = Date.now() + SESSION_MS;

    const status = await ctx.runMutation(internal.admin.recordLogin, {
      passwordOk,
      tokenHash: await sha256Hex(token),
      expiresAt,
    });
    return status === "ok" ? { status, token, expiresAt } : { status };
  },
});

export const recordLogin = internalMutation({
  args: { passwordOk: v.boolean(), tokenHash: v.string(), expiresAt: v.number() },
  handler: async (ctx, args): Promise<"ok" | "wrong_password" | "locked"> => {
    const attempts = await ctx.db
      .query("rate_limits")
      .withIndex("by_key", (q) => q.eq("key", "adminLogin"))
      .unique();
    // While locked, even the right password is refused: otherwise guessing could go on.
    if (
      attempts &&
      attempts.count >= MAX_FAILED_LOGINS &&
      Date.now() - attempts.windowStart < LOGIN_WINDOW_MS
    ) {
      return "locked";
    }
    if (!args.passwordOk) {
      await consumeRateLimit(ctx, "adminLogin", MAX_FAILED_LOGINS, LOGIN_WINDOW_MS);
      return "wrong_password";
    }

    if (attempts) await ctx.db.delete(attempts._id);
    const expired = await ctx.db
      .query("admin_sessions")
      .withIndex("by_expiry", (q) => q.lt("expiresAt", Date.now()))
      .take(50);
    for (const session of expired) await ctx.db.delete(session._id);
    await ctx.db.insert("admin_sessions", {
      tokenHash: args.tokenHash,
      expiresAt: args.expiresAt,
    });
    return "ok";
  },
});

export const logout = mutation({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    const session = await findAdminSession(ctx, args.token);
    if (session) await ctx.db.delete(session._id);
  },
});

export const checkSession = query({
  args: { token: v.string() },
  handler: async (ctx, args) => (await findAdminSession(ctx, args.token)) !== null,
});

// ─── Users ───────────────────────────────────────────────────────────────────

export const listUsers = query({
  args: { token: v.string() },
  handler: async (ctx, args) => {
    if (!(await findAdminSession(ctx, args.token))) return null;
    return await ctx.db.query("users").order("desc").collect();
  },
});

export const updateUser = mutation({
  args: {
    token: v.string(),
    userId: v.id("users"),
    name: v.string(),
    age: v.number(),
    profile: v.union(v.literal("General"), v.literal("Patient")),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.token);
    const name = checkProfile(args.name, args.age);
    await ctx.db.patch(args.userId, { name, age: args.age, profile: args.profile });
  },
});

/** Deletes a user and all their associated data. */
export const deleteUser = mutation({
  args: { token: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    await requireAdmin(ctx, args.token);

    const scores = await ctx.db
      .query("scores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    for (const score of scores) await ctx.db.delete(score._id);

    const sessions = await ctx.db
      .query("training_sessions")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    for (const session of sessions) {
      const timelines = await ctx.db
        .query("hr_timelines")
        .withIndex("by_session", (q) => q.eq("sessionId", session._id))
        .collect();
      for (const timeline of timelines) await ctx.db.delete(timeline._id);
      await ctx.db.delete(session._id);
    }

    const limits = await ctx.db
      .query("rate_limits")
      .withIndex("by_key", (q) => q.eq("key", `save:${args.userId}`))
      .collect();
    for (const limit of limits) await ctx.db.delete(limit._id);

    await ctx.db.delete(args.userId);
  },
});

// ─── Health data (the /data dashboard) ───────────────────────────────────────

/** List view: metadata only, without the heavy heart-rate series. */
export const getTrainingSessionsSummary = query({
  args: { token: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    if (!(await findAdminSession(ctx, args.token))) return null;
    const sessions = await ctx.db
      .query("training_sessions")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(20);
    return sessions.map((session) => {
      const summary = { ...session };
      delete summary.hrTimeline;
      return summary;
    });
  },
});

export const getSessionFullDetails = query({
  args: { token: v.string(), sessionId: v.id("training_sessions") },
  handler: async (ctx, args) => {
    if (!(await findAdminSession(ctx, args.token))) return null;
    const session = await ctx.db.get(args.sessionId);
    if (!session) return null;
    // Older sessions still carry their series inline.
    if (session.hrTimeline) return { ...session, hrTimeline: session.hrTimeline };
    const timeline = await ctx.db
      .query("hr_timelines")
      .withIndex("by_session", (q) => q.eq("sessionId", args.sessionId))
      .unique();
    return { ...session, hrTimeline: timeline?.hrTimeline ?? [] };
  },
});

export const getNormalSessions = query({
  args: { token: v.string(), userId: v.id("users") },
  handler: async (ctx, args) => {
    if (!(await findAdminSession(ctx, args.token))) return null;
    return await ctx.db
      .query("scores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(50);
  },
});
