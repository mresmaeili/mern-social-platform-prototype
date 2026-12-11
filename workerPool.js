import { Worker } from "worker_threads";
import os from "os";

/**
 * PATTERN: Worker Pool (Thread Pool)
 * GOAL: Parallelism
 *
 * Node.js is single-threaded (Event Loop). To utilize multi-core systems,
 * we must explicitly spawn Worker Threads. Creating a thread is expensive ($C_{spawn}$),
 * so we reuse a fixed set of workers (Pooling).
 */
export class WorkerPool {
  constructor(workerUrl, size = Math.max(1, os.cpus().length - 1)) {
    this.workerUrl = workerUrl;
    this.size = size;
    this.workers = [];
    this.queue = [];

    for (let i = 0; i < size; i++) {
      this._createWorker();
    }
  }

  _createWorker() {
    const worker = new Worker(this.workerUrl);
    worker.busy = false;
    worker.currentResolve = null;
    worker.currentReject = null;

    worker.on("message", (result) => {
      worker.busy = false;
      if (worker.currentResolve) {
        worker.currentResolve(result);
      }
      worker.currentResolve = null;
      worker.currentReject = null;

      if (this.queue.length > 0) {
        const next = this.queue.shift();
        this._run(worker, next);
      }
    });

    worker.on("error", (err) => {
      if (worker.currentReject) {
        worker.currentReject(err);
      }
      this._replaceWorker(worker);
    });

    worker.on("exit", (code) => {
      if (code !== 0) {
        this._replaceWorker(worker);
      }
    });

    this.workers.push(worker);
  }

  _replaceWorker(deadWorker) {
    this.workers = this.workers.filter((w) => w !== deadWorker);
    this._createWorker();
  }

  _run(worker, job) {
    worker.busy = true;
    worker.currentResolve = job.resolve;
    worker.currentReject = job.reject;
    worker.postMessage(job.data);
  }

  exec(data) {
    return new Promise((resolve, reject) => {
      const job = { data, resolve, reject };
      const idle = this.workers.find((w) => !w.busy);

      if (idle) {
        this._run(idle, job);
      } else {
        // QUEUEING THEORY: M/M/c Queue
        // If all workers (servers) are busy, requests wait in a FIFO queue.
        // This prevents system overload but increases Latency ($L$).
        this.queue.push(job);
      }
    });
  }

  destroy() {
    for (const w of this.workers) {
      w.terminate();
    }
  }
}
