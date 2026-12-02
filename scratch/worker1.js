// Worker threads: 4 password hashes (cost 12, like register) done three different ways
const { Worker, isMainThread, parentPort } = require("worker_threads");
const { monitorEventLoopDelay } = require("perf_hooks");
const bcrypt = require("bcryptjs");

const COST = 12;
const HASHES = 4;

// --- Code that runs INSIDE a worker thread (the back-room cashier) ---
if (!isMainThread) {
  parentPort.on("message", (password) => {
    parentPort.postMessage(bcrypt.hashSync(password, COST));
  });
  return;
}

// --- Code that runs on the main thread (the front counter) ---

// Send one password to a new worker, wait for the hash to come back
function hashInWorker(password) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename);
    worker.once("message", (hash) => {
      resolve(hash);
      worker.terminate();
    });
    worker.once("error", reject);
    worker.postMessage(password);
  });
}

// Run a job and report: total time, and the longest moment the event loop was frozen
async function measure(label, job) {
  const freezes = monitorEventLoopDelay({ resolution: 10 });
  freezes.enable();
  await new Promise((resolve) => setTimeout(resolve, 20)); // let the monitor start ticking
  const start = performance.now();

  await job();

  const total = performance.now() - start;
  await new Promise((resolve) => setTimeout(resolve, 20)); // let the monitor record the last freeze
  freezes.disable();

  console.log(
    label.padEnd(30),
    `total: ${total.toFixed(0)} ms`.padEnd(18),
    `longest freeze: ${(freezes.max / 1e6).toFixed(0)} ms`
  );
}

const many = (fn) => Promise.all(Array.from({ length: HASHES }, fn));

(async () => {
  await measure("A. hashSync, main thread", async () => {
    for (let i = 0; i < HASHES; i++) bcrypt.hashSync("password", COST);
  });

  await measure("B. async hash, main thread", () => many(() => bcrypt.hash("password", COST)));

  await measure("C. hashSync, worker threads", () => many(() => hashInWorker("password")));
})();
