// Public functions: anyone with the site URL can call these. Never return
// heart-rate data from here; that lives behind the admin session in admin.ts.
import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  HOUR, MAX_TIMELINE_POINTS, checkGame, checkNumber, checkProfile, enforceRateLimit,
} from "./model";

const MAX_SCORE = 10_000_000;
const SAVES_PER_USER_PER_HOUR = 60;
const NEW_USERS_PER_HOUR = 60;

/** Player picker on the home page. */
export const getAllUsers = query({
  args: {},
  handler: async (ctx) => {
    const users = await ctx.db.query("users").order("desc").take(100);
    return users.map(({ _id, name, age }) => ({ _id, name, age }));
  },
});

/** What a game needs to work out the target zone. Reads a single document. */
export const getPlayer = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    return { user: user && { age: user.age, profile: user.profile } };
  },
});

/** Home page dashboard: profile and recent scores. */
export const getUserStats = query({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    const scores = await ctx.db
      .query("scores")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .order("desc")
      .take(5);
    return {
      user: user && { _id: user._id, name: user.name, age: user.age, profile: user.profile },
      scores: scores.map(({ _id, gameName, mode, score }) => ({ _id, gameName, mode, score })),
    };
  },
});

export const createUser = mutation({
  args: {
    name: v.string(),
    age: v.number(),
    profile: v.union(v.literal("General"), v.literal("Patient")),
  },
  handler: async (ctx, args) => {
    const name = checkProfile(args.name, args.age);
    await enforceRateLimit(ctx, "createUser", NEW_USERS_PER_HOUR, HOUR);
    return await ctx.db.insert("users", { name, age: args.age, profile: args.profile });
  },
});

export const saveScore = mutation({
  args: {
    userId: v.id("users"),
    gameName: v.string(),
    mode: v.string(),
    score: v.number(),
    preGameHR: v.number(),
    postGameHR: v.number(),
  },
  handler: async (ctx, args) => {
    checkGame(args.gameName, args.mode);
    checkNumber("score", args.score, 0, MAX_SCORE);
    checkNumber("preGameHR", args.preGameHR, 0, 300);
    checkNumber("postGameHR", args.postGameHR, 0, 300);
    if (!(await ctx.db.get(args.userId))) throw new ConvexError({ code: "NOT_FOUND" });
    await enforceRateLimit(ctx, `save:${args.userId}`, SAVES_PER_USER_PER_HOUR, HOUR);

    await ctx.db.insert("scores", { ...args, playedAt: Date.now() });
  },
});

export const saveTrainingSession = mutation({
  args: {
    userId: v.id("users"),
    gameName: v.string(),
    difficulty: v.string(),
    totalScore: v.number(),
    roundsCompleted: v.number(),
    hrTargetMin: v.number(),
    hrTargetMax: v.number(),
    hrTimeline: v.array(v.number()),
  },
  handler: async (ctx, args) => {
    const { hrTimeline, ...session } = args;
    checkGame(args.gameName, args.difficulty);
    checkNumber("totalScore", args.totalScore, 0, MAX_SCORE);
    checkNumber("roundsCompleted", args.roundsCompleted, 0, 100);
    checkNumber("hrTargetMin", args.hrTargetMin, 0, 300);
    checkNumber("hrTargetMax", args.hrTargetMax, 0, 300);
    checkNumber("hrTimeline", hrTimeline.length, 0, MAX_TIMELINE_POINTS);
    for (const hr of hrTimeline) checkNumber("hrTimeline", hr, 0, 300);
    if (!(await ctx.db.get(args.userId))) throw new ConvexError({ code: "NOT_FOUND" });
    await enforceRateLimit(ctx, `save:${args.userId}`, SAVES_PER_USER_PER_HOUR, HOUR);

    // Ignore 0s, where the sensor dropped out
    const validHRs = hrTimeline.filter((hr) => hr > 0);
    const hrPeak = validHRs.length > 0 ? Math.max(...validHRs) : 0;
    const hrAverage = validHRs.length > 0
      ? Math.round(validHRs.reduce((a, b) => a + b, 0) / validHRs.length)
      : 0;

    const sessionId = await ctx.db.insert("training_sessions", {
      ...session, hrAverage, hrPeak, playedAt: Date.now(),
    });
    // Convex bills whole documents read, so the series gets its own table:
    // listing sessions then never has to load it.
    await ctx.db.insert("hr_timelines", { sessionId, hrTimeline });
  },
});
