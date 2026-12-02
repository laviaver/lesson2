// Clustering: run several copies of a small API and test it
// Usage: WORKERS=1 node scratch/cluster1.js   vs   WORKERS=4 node scratch/cluster1.js
const cluster = require("cluster");
const http = require("http");
const express = require("express");
const { rateLimit } = require("express-rate-limit");

const WORKERS = Number(process.env.WORKERS || 4);
const PORT = Number(process.env.PORT || 4000);

// --- Each copy of the API (a "worker" process) ---
if (cluster.isWorker) {
  const app = express();

  // A CPU-heavy request: ~200 ms of work, like one password hash
  app.get("/work", (req, res) => {
    const start = Date.now();
    while (Date.now() - start < 200) {}
    res.json({ pid: process.pid });
  });

  // Rate limited to 5 requests per minute, the same in-memory limiter your API uses
  app.get("/limited", rateLimit({ windowMs: 60_000, max: 5 }), (req, res) => {
    res.json({ pid: process.pid });
  });

  app.listen(PORT);
  return;
}

// --- The primary process: starts the copies, then tests them ---

// GET with a fresh connection each time, so requests are spread across copies
function get(path) {
  return new Promise((resolve, reject) => {
    http
      .get({ port: PORT, path, agent: false }, (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      })
      .on("error", reject);
  });
}

async function runTests() {
  // Test 1: 8 heavy requests at the same time
  const start = performance.now();
  const results = await Promise.all(Array.from({ length: 8 }, () => get("/work")));
  const total = performance.now() - start;
  const pids = new Set(results.map((r) => JSON.parse(r.body).pid));
  console.log(`8 heavy requests at once: ${total.toFixed(0)} ms, served by ${pids.size} process(es)`);

  // Test 2: 20 requests to an endpoint limited to 5 per minute
  let allowed = 0;
  for (let i = 0; i < 20; i++) {
    if ((await get("/limited")).status === 200) allowed++;
  }
  console.log(`rate limit is 5 per minute: ${allowed} of 20 requests were allowed`);
}

console.log(`Starting ${WORKERS} copies of the API...`);
let listening = 0;
cluster.on("listening", async () => {
  listening++;
  if (listening < WORKERS) return;
  await runTests();
  for (const worker of Object.values(cluster.workers)) worker.kill();
});

for (let i = 0; i < WORKERS; i++) cluster.fork();
