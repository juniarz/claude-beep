require("dotenv").config();
const http = require("http");
const https = require("https");
const { spawn } = require("child_process");
const fs = require("fs");

const PORT = process.env.PORT || 8765;
const SECRET = process.env.CLAUDE_ALERT_SECRET;
const SOUND =
  process.env.CLAUDE_ALERT_SOUND || "/System/Library/Sounds/Glass.aiff";
const DONE_SOUND =
  process.env.CLAUDE_ALERT_DONE_SOUND || "/System/Library/Sounds/Hero.aiff";
const PIDFILE = "/tmp/claude_permission_alarm.pid";
const TELEGRAM_TOKEN = process.env.TELEGRAM_TOKEN;
const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
const TELEGRAM_DELAY =
  parseInt(process.env.CLAUDE_ALERT_TELEGRAM_DELAY, 10) || 60000;

let loopProc = null;
let startTelegramTimer = null;
let startCount = 0;

function isRunning(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function readPid() {
  try {
    return parseInt(fs.readFileSync(PIDFILE, "utf8").trim(), 10);
  } catch {
    return null;
  }
}

function writePid(pid) {
  fs.writeFileSync(PIDFILE, String(pid));
}

function clearPid() {
  try {
    fs.unlinkSync(PIDFILE);
  } catch {}
}

let telegramMsgId = null;
const startMessageIds = [];

function deleteTelegramMessage(messageId) {
  if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) return false;
  const url = new URL(
    `https://api.telegram.org/bot${TELEGRAM_TOKEN}/deleteMessage`,
  );
  const body = JSON.stringify({
    chat_id: TELEGRAM_CHAT_ID,
    message_id: messageId,
  });
  const opts = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    },
  };
  return new Promise((resolve) => {
    const req = https.request(url, opts, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          console.error(`Telegram delete failed (${res.statusCode}): ${data}`);
          resolve(false);
        } else {
          console.log("Telegram message deleted:", messageId);
          resolve(true);
        }
      });
    });
    req.on("error", (err) => {
      console.error("Telegram delete error:", err.message);
      resolve(false);
    });
    req.write(body);
    req.end();
  });
}

function sendTelegramMessage(text) {
  if (!TELEGRAM_TOKEN || !TELEGRAM_CHAT_ID) return null;
  const url = new URL(
    `https://api.telegram.org/bot${TELEGRAM_TOKEN}/sendMessage`,
  );
  const body = JSON.stringify({
    chat_id: TELEGRAM_CHAT_ID,
    text: text,
    parse_mode: "Markdown",
  });
  const opts = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Content-Length": Buffer.byteLength(body),
    },
  };
  return new Promise((resolve) => {
    const req = https.request(url, opts, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        if (res.statusCode !== 200) {
          console.error(`Telegram send failed (${res.statusCode}): ${data}`);
          resolve(null);
        } else {
          const json = JSON.parse(data);
          console.log("Telegram nudge sent:", text);
          telegramMsgId = json.result?.message_id ?? null;
          resolve(telegramMsgId);
        }
      });
    });
    req.on("error", (err) => {
      console.error("Telegram request error:", err.message);
      resolve(null);
    });
    req.write(body);
    req.end();
  });
}

function startAlarm() {
  const existingPid = readPid();
  if (existingPid && isRunning(existingPid)) return false;

  loopProc = spawn(
    "bash",
    ["-lc", `while true; do afplay "${SOUND}"; sleep 1; done`],
    {
      detached: true,
      stdio: "ignore",
    },
  );

  loopProc.unref();
  writePid(loopProc.pid);
  return true;
}

function stopAlarm() {
  const pid = readPid();
  if (pid && isRunning(pid)) {
    try {
      process.kill(-pid, "SIGTERM");
    } catch {
      try {
        process.kill(pid, "SIGTERM");
      } catch {}
    }
  }
  loopProc = null;
  clearPid();
  return true;
}

function isAlarmRunning() {
  const pid = readPid();
  return pid && isRunning(pid);
}

function playDoneSound() {
  spawn("bash", ["-lc", `afplay "${DONE_SOUND}"`], { stdio: "ignore" });
}

const server = http.createServer(async (req, res) => {
  if (req.method === "POST" && req.url === "/claude-alert/start") {
    if (startAlarm()) {
      startCount++;
      if (startTelegramTimer) clearTimeout(startTelegramTimer);
      startTelegramTimer = setTimeout(async () => {
        startTelegramTimer = null;
        const msgId = await sendTelegramMessage(
          `🔔 *Claude Permission Request Alert*`,
        );
        if (msgId) startMessageIds.push(msgId);
      }, TELEGRAM_DELAY);
    }
    res.writeHead(200);
    return res.end("started");
  }

  if (req.method === "POST" && req.url === "/claude-alert/stop") {
    if (startCount > 0) {
      const msgId = startMessageIds.pop();
      if (msgId) await deleteTelegramMessage(msgId);
    }
    startCount = Math.max(0, startCount - 1);
    if (startCount === 0 && isAlarmRunning()) {
      stopAlarm();
    }
    res.writeHead(200);
    return res.end("stopped");
  }

  if (req.method === "POST" && req.url === "/claude-alert/done") {
    if (isAlarmRunning()) {
      stopAlarm();
    }
    startCount = 0;
    if (startTelegramTimer) {
      clearTimeout(startTelegramTimer);
      startTelegramTimer = null;
    }
    playDoneSound();
    await sendTelegramMessage(`🏁 *All done. No more waiting.*`);
    res.writeHead(200);
    return res.end("done");
  }

  if (req.method === "GET" && req.url === "/health") {
    res.writeHead(200);
    return res.end("ok");
  }

  res.writeHead(404);
  res.end("not found");
});

function killPort() {
  return new Promise((resolve) => {
    const proc = spawn("lsof", ["-ti", `:${PORT}`, "-sTCP:LISTEN"]);
    let pids = "";
    proc.stdout.on("data", (data) => (pids += data));
    proc.on("close", () => {
      const pidsList = pids
        .trim()
        .split("\n")
        .map((p) => parseInt(p, 10))
        .filter((p) => p && p !== process.pid);
      for (const p of pidsList) {
        try {
          process.kill(p, "SIGKILL");
          console.log(`Killed process ${p} on port ${PORT}`);
        } catch {}
      }
      resolve();
    });
  });
}

killPort().then(() => {
  server.listen(PORT, "0.0.0.0", () => {
    stopAlarm();
    console.log(`Claude alert server listening on http://0.0.0.0:${PORT}`);
  });
});
