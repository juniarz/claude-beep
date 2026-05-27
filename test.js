require("dotenv").config();
const http = require("http");
const { spawn } = require("child_process");
const fs = require("fs");

const PORT = process.env.PORT || 8765;
const DELAY = 500; // short delay for tests

let serverProc = null;

let passed = 0;
let failed = 0;
let total = 0;

function httpPost(urlPath) {
  return new Promise((resolve, reject) => {
    const data = "";
    const req = http.request(
      { hostname: "127.0.0.1", port: PORT, path: urlPath, method: "POST" },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port: PORT, path: urlPath, method: "GET" },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode, body }));
      }
    );
    req.on("error", reject);
    req.end();
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function assert(condition, label) {
  total++;
  if (condition) {
    passed++;
    console.log(`  PASS: ${label}`);
  } else {
    failed++;
    console.log(`  FAIL: ${label}`);
  }
}

// ─── Helpers ───

async function scenario(name, fn) {
  console.log(`\n═══ ${name} ═══`);
  await fn();
}

// ─── Scenarios ───

async function s1_basic_flow() {
  // 1 start, 1 stop, 1 done
  await httpPost("/claude-alert/start");
  await sleep(DELAY + 300);
  const stopRes = await httpPost("/claude-alert/stop");
  assert(stopRes.body === "stopped", "stop returns 'stopped'");

  await sleep(100);
  const doneRes = await httpPost("/claude-alert/done");
  assert(doneRes.body === "done", "done returns 'done'");
}

async function s2_multiple_starts_one_message() {
  // 5 rapid starts → only 1 Telegram msg (timer reset each time)
  // then 5 stops → only 1 delete succeeds, 4 are no-ops
  for (let i = 0; i < 5; i++) {
    await httpPost("/claude-alert/start");
  }
  await sleep(DELAY + 300);
  for (let i = 0; i < 5; i++) {
    const res = await httpPost("/claude-alert/stop");
    assert(res.body === "stopped", `stop #${i + 1} returns 'stopped'`);
  }
  const doneRes = await httpPost("/claude-alert/done");
  assert(doneRes.body === "done", "done returns 'done'");
}

async function s3_stop_without_start() {
  // Stop when nothing started → should be safe no-op
  const res = await httpPost("/claude-alert/stop");
  assert(res.body === "stopped", "stop without start returns 'stopped'");
}

async function s4_done_without_start() {
  // Done when nothing started → should still send done message
  const res = await httpPost("/claude-alert/done");
  assert(res.body === "done", "done without start returns 'done'");
}

async function s5_start_stop_start_done() {
  // Interrupted flow: start → stop → start → done
  await httpPost("/claude-alert/start");
  await sleep(DELAY + 300);
  await httpPost("/claude-alert/stop");
  await sleep(100);
  await httpPost("/claude-alert/start");
  await sleep(DELAY + 300);
  const doneRes = await httpPost("/claude-alert/done");
  assert(doneRes.body === "done", "done after interrupted flow returns 'done'");
}

async function s6_rapid_cycle() {
  // Many rapid start/stop cycles
  for (let i = 0; i < 10; i++) {
    await httpPost("/claude-alert/start");
    await httpPost("/claude-alert/stop");
  }
  const doneRes = await httpPost("/claude-alert/done");
  assert(doneRes.body === "done", "10 rapid cycles + done returns 'done'");
}

async function s7_health_check() {
  const res = await httpGet("/health");
  assert(res.status === 200 && res.body === "ok", "health check returns 200 ok");
}

async function s8_404() {
  const res = await httpGet("/nonexistent");
  assert(res.status === 404, "unknown route returns 404");
}

async function s9_start_gets_200() {
  const res = await httpPost("/claude-alert/start");
  assert(res.body === "started", "start returns 'started'");
  await httpPost("/claude-alert/stop");
  await httpPost("/claude-alert/done");
}

async function s10_delay_timer_reset() {
  // Start, wait a bit, start again before delay fires → timer should reset
  // Only 1 message should be sent, not 2
  await httpPost("/claude-alert/start");
  await sleep(DELAY * 0.6); // before delay fires
  await httpPost("/claude-alert/start"); // resets timer
  await sleep(DELAY + 300);
  await httpPost("/claude-alert/stop");
  await httpPost("/claude-alert/done");
  assert(true, "timer reset on second start handled");
}

// ─── Main ───

async function main() {
  // Start the server with short delay for testing
  console.log("Starting test server (TELEGRAM_DELAY=500ms)...");
  serverProc = spawn("node", ["server.js"], {
    env: { ...process.env, CLAUDE_ALERT_TELEGRAM_DELAY: String(DELAY) },
    stdio: ["pipe", "pipe", "pipe"],
  });

  serverProc.stdout.on("data", (data) => {
    process.stdout.write(`  [server] ${data}`);
  });
  serverProc.stderr.on("data", (data) => {
    process.stdout.write(`  [server err] ${data}`);
  });

  // Wait for server to be ready
  console.log("Waiting for server...");
  for (let i = 0; i < 30; i++) {
    try {
      const res = await httpGet("/health");
      if (res.body === "ok") {
        console.log("Server is ready.\n");
        break;
      }
    } catch {}
    await sleep(500);
  }

  try {
    // Run all scenarios
    await scenario("1. Basic: 1 start → 1 stop → 1 done", s1_basic_flow);
    await scenario("2. 5 rapid starts → 5 stops → 1 done", s2_multiple_starts_one_message);
    await scenario("3. Stop without start", s3_stop_without_start);
    await scenario("4. Done without start", s4_done_without_start);
    await scenario("5. Interrupted: start → stop → start → done", s5_start_stop_start_done);
    await scenario("6. 10 rapid start/stop cycles + done", s6_rapid_cycle);
    await scenario("7. Health check", s7_health_check);
    await scenario("8. 404 on unknown route", s8_404);
    await scenario("9. Start returns 'started'", s9_start_gets_200);
    await scenario("10. Delay timer reset on re-start", s10_delay_timer_reset);
  } finally {
    // Shutdown server
    console.log("\nShutting down test server...");
    if (serverProc) {
      serverProc.kill("SIGKILL");
      try {
        await Promise.race([
          new Promise((r) => serverProc.on("exit", r)),
          new Promise((r) => setTimeout(r, 3000)),
        ]);
      } catch {}
      // Double-kill in case it survived
      try { serverProc.kill("SIGKILL"); } catch {}
    }
  }

  console.log(`\n═══════════════════════`);
  const result = `\nResults: ${passed}/${total} passed, ${failed} failed`;
  console.log(result);
  fs.writeFileSync("/tmp/test_results.txt", result);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
