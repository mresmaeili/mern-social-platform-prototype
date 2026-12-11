# Benchmarking Guide

This guide explains how to reproduce the experimental results.

### 1. Setup & Seeding

i. **Install Dependencies:**
npm install

ii. **Seed Database:**
This command automatically starts the database and populates it with test data:
docker-compose run --rm app node server.js --seed

### 2. Choose a Mode & Start Server

Option A: Baseline (Event Loop Only)
docker-compose run --service-ports -e CACHE=0 -e HYBRID=0 --rm app

Option B: Hybrid (Worker Threads Enabled)
docker-compose run --service-ports -e CACHE=0 -e HYBRID=1 --rm app

Option C: Caching (Redis Enabled)
docker-compose run --service-ports -e CACHE=1 -e HYBRID=0 --rm app

### 3. Run Benchmarks

Open a new terminal window to run the load tests.

Scenario 1: Read-Heavy Workload Run this to test feed retrieval performance:
npx autocannon -c 100 -d 30 http://localhost:3000/feed

Scenario 2: Mixed Workload (Stress Test) Run these two commands simultaneously in separate terminals:

Terminal 1 (Generate CPU Load):
npx autocannon -c 30 -d 40 "http://localhost:3000/compute?iters=5000"

Terminal 2 (Measure Feed Latency):
npx autocannon -c 70 -d 30 http://localhost:3000/feed
