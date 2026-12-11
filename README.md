# SocialSphere-min

This repository is a functional backend engineering prototype for a social-media platform, with Redis read-through caching and Node.js Worker Threads for CPU-bound work. It supports reproducible comparisons of baseline, caching, and hybrid configurations using Docker Compose.

**Author:** Mostafa Esmaeili (M.Sc. Computer Engineering, Beykoz University, Feb 2026)  
**Academic reference:** Functional backend engineering prototype for the M.Sc. final project "Design and Evaluation of a Scalable Social Media Platform Using the MERN Stack."

## Empirical benchmark summary

| Experiment | Reported result |
| --- | --- |
| Redis read-through caching on read-heavy workloads | 71% lower read latency |
| Worker Threads pool under mixed CPU/I/O workloads | 10x throughput improvement |

## Architecture overview

```text
                         +--------------------+
                         |    Node.js API     |
                         | /health /feed      |
                         | /post /compute     |
                         +--+-------+------+--+
                            |       |      |
                         MongoDB   Redis  WorkerPool
                            |       |      |
                            |       |   Worker Threads
                            +-------+------+
```

- Express exposes the HTTP endpoints; MongoDB stores posts in the `socialsphere` database.
- `GET /feed` reads the global timeline from MongoDB and optionally uses a Redis cache-aside pattern when `CACHE=1`.
- `GET /compute` runs SHA-256 iterations on the event loop by default; `HYBRID=1` sends work to a pool sized to `max(1, CPU cores - 1)`.
- `POST /post` inserts a post. `GET /health` reports whether caching and hybrid mode are enabled.

## Repository structure

```text
.
├── server.js          # Express API, MongoDB/Redis setup, endpoint behavior
├── worker.js          # SHA-256 CPU workload for a worker thread
├── workerPool.js      # Worker Threads pool and FIFO job queue
├── Dockerfile         # Node 18 Alpine application image
├── docker-compose.yml # App, MongoDB 6.0, Redis 7
├── package.json       # Scripts and dependencies
└── BENCHMARKING.md    # Full load-test instructions
```

## Quick start and reproduction

Install dependencies and seed the database:

```sh
npm install
docker-compose run --rm app node server.js --seed
```

Start one documented experiment mode:

```sh
# Baseline (event loop only)
docker-compose run --service-ports -e CACHE=0 -e HYBRID=0 --rm app

# Hybrid (Worker Threads enabled)
docker-compose run --service-ports -e CACHE=0 -e HYBRID=1 --rm app

# Caching (Redis enabled)
docker-compose run --service-ports -e CACHE=1 -e HYBRID=0 --rm app
```

Run the guide's read-heavy benchmark:

```sh
npx autocannon -c 100 -d 30 http://localhost:3000/feed
```

For the mixed-workload commands and full load-test instructions, see [BENCHMARKING.md](./BENCHMARKING.md).

## Known prototype boundaries

- `/feed` returns a global timeline; `userId` is response metadata, not a database filter. The cache key is shared across users.
- Feed writes do not invalidate cached results; Redis entries expire after the configured `CACHE_TTL_SECONDS` (default `10`).
- `/compute` is a synthetic SHA-256 loop, not an application-specific workload. Its default iteration count is `5000`.
- Seeding creates 5,000 synthetic posts when the estimated collection count is below 5,000; otherwise it skips seeding.
