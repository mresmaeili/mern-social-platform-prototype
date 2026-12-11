import { parentPort } from "worker_threads";
import crypto from "crypto";

/**
 * ALGORITHM: SHA-256 Hashing Loop
 * SIMULATION: CPU-Bound Task ($T_{cpu}$)
 *
 * This function artificially consumes CPU cycles to simulate heavy computation
 * (e.g., image processing, recommendation engine inference).
 *
 * EXPERIMENTAL CONTROL: Memory Stability
 * We use a fixed-size Buffer to prevent Garbage Collection (GC) pauses from
 * confounding the CPU latency measurements.
 */
function cpuWork(iterations) {
  let x = Buffer.from("socialsphere");
  for (let i = 0; i < iterations; i++) {
    x = crypto.createHash("sha256").update(x).digest();
  }
  return x.length;
}

parentPort.on("message", (msg = {}) => {
  const iterations = Number(msg.iterations);
  const iters = Number.isFinite(iterations) ? iterations : 5000;

  const outLen = cpuWork(iters);
  parentPort.postMessage({ ok: true, iterations: iters, outLen });
});
