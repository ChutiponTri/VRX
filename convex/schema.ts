import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  users: defineTable({
    name: v.string(),
    age: v.number(),
    profile: v.union(v.literal("General"), v.literal("Patient")),
  }),
  
  // Normal Arcade Mode Scores
  scores: defineTable({
    userId: v.id("users"),
    gameName: v.string(),
    mode: v.string(),
    score: v.number(),
    preGameHR: v.number(),
    postGameHR: v.number(), 
    playedAt: v.number(),
  }).index("by_user", ["userId"]),

  // NEW: Pro Training Mode Sessions
  training_sessions: defineTable({
    userId: v.id("users"),
    gameName: v.string(),
    difficulty: v.string(),
    totalScore: v.number(),
    roundsCompleted: v.number(), // E.g., 10
    
    // Analytics for easy dashboard reading
    hrTargetMin: v.number(),
    hrTargetMax: v.number(),
    hrAverage: v.number(),
    hrPeak: v.number(),
    
    // Only on older sessions; new ones store the series in hr_timelines
    hrTimeline: v.optional(v.array(v.number())),

    playedAt: v.number(),
  }).index("by_user", ["userId"]),

  // Heart-rate series (1 point / 5 s), split out so listing sessions stays cheap
  hr_timelines: defineTable({
    sessionId: v.id("training_sessions"),
    hrTimeline: v.array(v.number()),
  }).index("by_session", ["sessionId"]),

  admin_sessions: defineTable({
    tokenHash: v.string(),
    expiresAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_expiry", ["expiresAt"]),

  rate_limits: defineTable({
    key: v.string(),
    count: v.number(),
    windowStart: v.number(),
  }).index("by_key", ["key"]),
});
