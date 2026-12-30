"use strict";

const { Writable } = require("node:stream");
const mysql = require("mysql2/promise");

const KNOWN_KEYS = new Set([
  "time",
  "level",
  "levelLabelName",
  "pid",
  "hostname",
  "category",
  "msg",
  "callId",
  "inboundMethod",
  "inboundPath",
  "inboundRequestLogRef",
  "apiUserId",
  "apiUserKind",
  "operation",
  "durationMs",
  "responseTime",
  "req",
  "res",
  "outboundRequest",
  "outboundResponse",
  "data",
  "err",
]);

function toPositiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function mysqlPoolConfig(databaseUrl) {
  const parsed = new URL(databaseUrl);
  const sslAccept = (parsed.searchParams.get("sslaccept") || "").toLowerCase();
  const sslMode = (parsed.searchParams.get("sslmode") || parsed.searchParams.get("ssl") || "").toLowerCase();
  const host = parsed.hostname;
  const needsSsl =
    Boolean(sslAccept) ||
    sslMode === "require" ||
    sslMode === "true" ||
    sslMode === "1" ||
    host.includes("tidbcloud.com") ||
    parsed.port === "4000";

  const config = {
    host,
    port: parsed.port ? Number(parsed.port) : 3306,
    user: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    database: decodeURIComponent(parsed.pathname.replace(/^\//, "")),
    timezone: "Z",
    waitForConnections: true,
    connectionLimit: 4,
    queueLimit: 0,
  };

  if (needsSsl) {
    config.ssl = {
      minVersion: "TLSv1.2",
      rejectUnauthorized: sslAccept !== "accept_invalid_certs",
    };
  }

  return config;
}

function toJsonString(value) {
  if (value === undefined || value === null) return null;
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify("[unserializable]");
  }
}

function toUtcDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return value;
  if (typeof value === "number" || typeof value === "string") {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

const LEVEL_LABELS = {
  10: "TRACE",
  20: "DEBUG",
  30: "INFO",
  40: "WARN",
  50: "ERROR",
  60: "FATAL",
};

function toLevelLabelName(level) {
  if (LEVEL_LABELS[level]) return LEVEL_LABELS[level];
  if (level >= 60) return "FATAL";
  if (level >= 50) return "ERROR";
  if (level >= 40) return "WARN";
  if (level >= 30) return "INFO";
  if (level >= 20) return "DEBUG";
  return "TRACE";
}

function toRow(obj) {
  const extras = {};
  for (const [key, val] of Object.entries(obj)) {
    if (!KNOWN_KEYS.has(key) && val !== undefined) extras[key] = val;
  }

  const level = typeof obj.level === "number" && Number.isFinite(obj.level) ? obj.level : 30;
  const levelLabelName =
    typeof obj.levelLabelName === "string" && obj.levelLabelName
      ? obj.levelLabelName.slice(0, 16)
      : toLevelLabelName(level);
  const category = typeof obj.category === "string" && obj.category ? obj.category.slice(0, 64) : "GENERAL";
  const msg = typeof obj.msg === "string" ? obj.msg : obj.msg != null ? String(obj.msg) : "";

  return [
    toUtcDate(obj.time),
    level,
    levelLabelName,
    category,
    msg,
    typeof obj.callId === "string" ? obj.callId.slice(0, 128) : null,
    typeof obj.inboundMethod === "string" ? obj.inboundMethod.slice(0, 16) : null,
    typeof obj.inboundPath === "string" ? obj.inboundPath.slice(0, 512) : null,
    typeof obj.inboundRequestLogRef === "string" ? obj.inboundRequestLogRef.slice(0, 64) : null,
    typeof obj.apiUserId === "string" ? obj.apiUserId.slice(0, 64) : null,
    typeof obj.apiUserKind === "string" ? obj.apiUserKind.slice(0, 32) : null,
    typeof obj.operation === "string" ? obj.operation.slice(0, 128) : null,
    typeof obj.durationMs === "number" && Number.isFinite(obj.durationMs) ? Math.round(obj.durationMs) : null,
    typeof obj.responseTime === "number" && Number.isFinite(obj.responseTime) ? obj.responseTime : null,
    toJsonString(obj.req),
    toJsonString(obj.res),
    toJsonString(obj.outboundRequest),
    toJsonString(obj.outboundResponse),
    toJsonString(obj.data),
    toJsonString(obj.err),
    Object.keys(extras).length > 0 ? toJsonString(extras) : null,
  ];
}

const INSERT_SQL = `
  INSERT INTO app_logs (
    time, level, levelLabelName, category, msg, callId,
    inboundMethod, inboundPath, inboundRequestLogRef,
    apiUserId, apiUserKind, operation, durationMs, responseTime,
    req, res, outboundRequest, outboundResponse, data, err, extras
  ) VALUES ?
`;

const CREATE_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS \`app_logs\` (
  \`id\` INT NOT NULL AUTO_INCREMENT,
  \`time\` DATETIME(3) NOT NULL,
  \`level\` INT NOT NULL,
  \`levelLabelName\` VARCHAR(16) NULL,
  \`category\` VARCHAR(64) NOT NULL,
  \`msg\` TEXT NOT NULL,
  \`callId\` VARCHAR(128) NULL,
  \`inboundMethod\` VARCHAR(16) NULL,
  \`inboundPath\` VARCHAR(512) NULL,
  \`inboundRequestLogRef\` VARCHAR(64) NULL,
  \`apiUserId\` VARCHAR(64) NULL,
  \`apiUserKind\` VARCHAR(32) NULL,
  \`operation\` VARCHAR(128) NULL,
  \`durationMs\` INT NULL,
  \`responseTime\` DOUBLE NULL,
  \`req\` JSON NULL,
  \`res\` JSON NULL,
  \`outboundRequest\` JSON NULL,
  \`outboundResponse\` JSON NULL,
  \`data\` JSON NULL,
  \`err\` JSON NULL,
  \`extras\` JSON NULL,
  PRIMARY KEY (\`id\`, \`time\`),
  INDEX \`app_logs_time_id_idx\` (\`time\`, \`id\`),
  INDEX \`app_logs_category_time_id_idx\` (\`category\`, \`time\`, \`id\`),
  INDEX \`app_logs_callId_time_idx\` (\`callId\`, \`time\`),
  INDEX \`app_logs_inboundRequestLogRef_category_time_idx\` (\`inboundRequestLogRef\`, \`category\`, \`time\`),
  INDEX \`app_logs_apiUserId_time_idx\` (\`apiUserId\`, \`time\`)
)
`;

module.exports = function pinoMysqlTransport(opts = {}) {
  const databaseUrl = opts.databaseUrl || process.env.DATABASE_URL;
  const batchSize = toPositiveInt(opts.batchSize ?? process.env.LOG_BATCH_SIZE, 1_000);
  const flushIntervalMs = toPositiveInt(opts.flushIntervalMs ?? process.env.LOG_BATCH_FLUSH_MS, 250);
  const maxQueueSize = toPositiveInt(opts.maxQueueSize ?? process.env.LOG_MAX_QUEUE_SIZE, 50_000);
  const metricsIntervalMs = toPositiveInt(opts.metricsIntervalMs ?? process.env.LOG_METRICS_INTERVAL_MS, 60_000);

  const pool = databaseUrl ? mysql.createPool(mysqlPoolConfig(databaseUrl)) : null;

  let queue = [];
  let flushing = false;
  let droppedCount = 0;
  let insertedCount = 0;
  let failedCount = 0;
  const tableReady = pool
    ? pool.query(CREATE_TABLE_SQL).catch((err) => {
        process.stderr.write(`[pinoMysqlTransport] failed to ensure app_logs table: ${err?.message || err}\n`);
      })
    : Promise.resolve();

  async function flush() {
    if (flushing || !pool || queue.length === 0) return;
    flushing = true;
    try {
      await tableReady;
      while (queue.length > 0) {
        const batch = queue.splice(0, batchSize);
        try {
          await pool.query(INSERT_SQL, [batch]);
          insertedCount += batch.length;
        } catch (err) {
          failedCount += batch.length;
          queue.unshift(...batch);
          process.stderr.write(`[pinoMysqlTransport] bulk insert failed: ${err?.message || err}\n`);
          break;
        }
      }
    } finally {
      flushing = false;
    }
  }

  const flushTimer = setInterval(() => {
    void flush();
  }, flushIntervalMs);
  flushTimer.unref?.();

  const metricsTimer = setInterval(() => {
    if (droppedCount > 0 || failedCount > 0) {
      process.stderr.write(
        `[pinoMysqlTransport] metrics inserted=${insertedCount} dropped=${droppedCount} failed=${failedCount} queued=${queue.length}\n`,
      );
      droppedCount = 0;
      failedCount = 0;
      insertedCount = 0;
    }
  }, metricsIntervalMs);
  metricsTimer.unref?.();

  let buffer = "";
  return new Writable({
    write(chunk, _encoding, callback) {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let parsed;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (queue.length >= maxQueueSize) {
          droppedCount += 1;
          continue;
        }
        queue.push(toRow(parsed));
      }
      if (queue.length >= batchSize) void flush();
      callback();
    },
    final(callback) {
      clearInterval(flushTimer);
      clearInterval(metricsTimer);
      flush()
        .then(() => (pool ? pool.end() : undefined))
        .then(() => callback())
        .catch(() => callback());
    },
  });
};
