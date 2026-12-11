import express from "express";
import { MongoClient } from "mongodb";
import { createClient as createRedisClient } from "redis";
import os from "os";

import { WorkerPool } from "./workerPool.js";

const app = express();
app.use(express.json({ limit: "1mb" }));
/**
 * -----------------------
 * Configuration (toggles)
 * -----------------------
 * Toggle these via environment variables:
 *   CACHE=1 enables Redis cache-aside for /feed
 *   HYBRID=1 offloads /compute to worker thread
 */

const PORT = Number(process.env.PORT ?? 3000);
const MONGO_URL = process.env.MONGO_URL ?? "mongodb://127.0.0.1:27017";
const DB_NAME = process.env.DB_NAME ?? "socialsphere";
const REDIS_URL = process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

const CACHE_ENABLED = (process.env.CACHE ?? "0") === "1";
const HYBRID_ENABLED = (process.env.HYBRID ?? "0") === "1";

// CPU workload
const COMPUTE_ITERATIONS = Number(process.env.COMPUTE_ITERATIONS ?? 5000);

// Feed behavior
const FEED_LIMIT = Number(process.env.FEED_LIMIT ?? 50);
const CACHE_TTL_SECONDS = Number(process.env.CACHE_TTL_SECONDS ?? 10);

// Mongo
const mongoClient = new MongoClient(MONGO_URL);
let postsCollection;

// Redis (cache layer)
let redisClient = null;

// Worker pool (hybrid mode)
let workerPool = null;

function nowMs() {
  return Number(process.hrtime.bigint() / 1_000_000n);
}

/**
 * -----------------------
 * Initialization
 * -----------------------
 */
async function init() {
  await mongoClient.connect();
  const db = mongoClient.db(DB_NAME);
  postsCollection = db.collection("posts");
  await postsCollection.createIndex({ createdAt: -1 });

  if (CACHE_ENABLED) {
    redisClient = createRedisClient({ url: REDIS_URL });
    redisClient.on("error", (err) => console.error("Redis error:", err));
    await redisClient.connect();
  }

  if (HYBRID_ENABLED) {
    workerPool = new WorkerPool(
      new URL("./worker.js", import.meta.url),
      Math.max(1, os.cpus().length - 1),
    );
  }

  console.log("--------------------------------------------------");
  console.log("SocialSphere-min running with:");
  console.log(`PORT=${PORT}`);
  console.log(`MONGO_URL=${MONGO_URL} DB_NAME=${DB_NAME}`);
  console.log(
    `CACHE=${CACHE_ENABLED ? "1 (Redis enabled)" : "0 (Redis disabled)"}`,
  );
  console.log(
    `HYBRID=${HYBRID_ENABLED ? "1 (worker pool)" : "0 (event loop only)"}`,
  );
  console.log(`CPU cores detected: ${os.cpus().length}`);
  console.log("--------------------------------------------------");

  app.listen(PORT, () => console.log(`Listening on http://localhost:${PORT}`));
}

/**
 * -----------------------
 * Utility: seed dataset
 * -----------------------
 */
async function seed(count = 5000) {
  const existing = await postsCollection.estimatedDocumentCount();
  if (existing >= count) {
    console.log(`Seed skipped: posts already ~${existing}`);
    return;
  }

  console.log(`Seeding ${count} posts...`);
  const bulk = [];
  const base = Date.now();

  for (let i = 0; i < count; i++) {
    bulk.push({
      userId: `user_${(i % 1000) + 1}`,
      text: `Post #${i + 1}`,
      createdAt: new Date(base - i * 1000),
      likes: 0,
    });
  }

  await postsCollection.insertMany(bulk, { ordered: false });
  console.log("Seeding done.");
}

/**
 * -----------------------
 * Endpoints
 * -----------------------
 */

// Health
app.get("/health", (req, res) => {
  res.json({
    ok: true,
    cache: CACHE_ENABLED,
    hybrid: HYBRID_ENABLED,
    time: new Date().toISOString(),
  });
});

/**
 * READ-heavy endpoint: GET /feed
 * Cache-aside if CACHE=1
 */
app.get("/feed", async (req, res) => {
  const userId = String(req.query.userId ?? "user_1");

  // Strategy: Global Shared Cache
  // Since the database query (.find({})) retrieves a global timeline,
  // the cache key must be shared across all users to maximize hit rates.
  const cacheKey = `feed:global:limit:${FEED_LIMIT}`;

  // Strategy: Per-User Cache (Disabled)
  // Enable this if the DB query is filtered by userId (e.g., .find({ userId }))
  // const cacheKey = `feed:${userId}:limit:${FEED_LIMIT}`;
  // EXPERIMENTAL CONTROL: Time Management
  // We measure wall-clock time (latency) for this specific request.
  const t0 = nowMs();

  try {
    if (CACHE_ENABLED && redisClient) {
      // CACHE-ASIDE PATTERN (READ)
      // Check Cache -> Return if Hit -> Else Query DB
      // Complexity: O(1) regarding DB size (network bound)
      const cached = await redisClient.get(cacheKey);
      if (cached) {
        return res.json({
          ok: true,
          source: "cache",
          userId, // Metadata only
          items: JSON.parse(cached),
          elapsedMs: nowMs() - t0,
        });
      }
    }

    // Simplified global timeline
    const items = await postsCollection
      .find({}, { projection: { _id: 0 } })
      .sort({ createdAt: -1 })
      .limit(FEED_LIMIT)
      .toArray();

    if (CACHE_ENABLED && redisClient) {
      // CACHE-ASIDE PATTERN (WRITE)
      // Update cache with fresh data (Lazy Loading).
      // TTL (Time-To-Live) ensures eventual consistency.
      await redisClient.setEx(
        cacheKey,
        CACHE_TTL_SECONDS,
        JSON.stringify(items),
      );
    }

    res.json({
      ok: true,
      source: "db",
      userId,
      items,
      elapsedMs: nowMs() - t0,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

/**
 * WRITE endpoint: POST /post
 */
app.post("/post", async (req, res) => {
  const userId = String(req.body?.userId ?? "user_1");
  const text = String(req.body?.text ?? "hello");

  try {
    // Write to Persistent Storage
    await postsCollection.insertOne({
      userId,
      text,
      createdAt: new Date(),
      likes: 0,
    });

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

/**
 * CPU-heavy endpoint: GET /compute
 * Baseline vs Hybrid (worker pool)
 */
app.get("/compute", async (req, res) => {
  // CONTROL VARIABLE: Task Complexity ($T_{task}$)
  // Governed by number of SHA-256 iterations.
  const iters = Number(req.query.iters ?? COMPUTE_ITERATIONS);

  try {
    if (!HYBRID_ENABLED) {
      // BASELINE: Event-Loop Blocking
      // This explicitly violates the "Don't Block the Event Loop" rule.
      // It simulates CPU-intensive tasks on the main thread, degrading
      // throughput for all concurrent clients.
      const crypto = await import("crypto");
      let x = Buffer.from("socialsphere");
      for (let i = 0; i < iters; i++) {
        x = crypto.createHash("sha256").update(x).digest();
      }

      return res.json({
        ok: true,
        mode: "event-loop",
        iters,
        outLen: x.length,
      });
    }

    // EXPERIMENTAL CONDITION: Offloading
    // Delegates CPU work to a separate thread, freeing the Event Loop
    // to handle I/O (like /feed requests) in parallel.
    const result = await workerPool.exec({ iterations: iters });

    res.json({
      ok: true,
      mode: "worker-pool",
      iters,
      worker: result,
    });
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err) });
  }
});

/**
 * -----------------------
 * Startup
 * -----------------------
 */
const seedFlag = process.argv.includes("--seed");

init()
  .then(async () => {
    if (seedFlag) await seed(5000);
  })
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
