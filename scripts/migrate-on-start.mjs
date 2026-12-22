import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

import { PrismaClient } from "@prisma/client";

const baseline = "20260829174500_postgresql_baseline";
const maxAttempts = 6;
const hints = {
  CONFIG: "请显式设置指向本应用专用 PostgreSQL 数据库的 DATABASE_URL，包含主机与库名。",
  P1000: "请核对数据库账号和密码。",
  P1001: "无法连接 PostgreSQL，请检查数据库就绪状态、网络和端口。",
  P1002: "连接或迁移锁等待超时，请检查数据库和其他迁移进程。",
  P1003: "目标数据库不存在，请核对库名并先建库。",
  P1010: "请检查账号对目标数据库和 schema 的权限。",
  P3005: "目标非空且缺少本项目迁移基线。请核对目标库、备份和表结构，人工确认迁移历史。",
  P3009: "存在未解决的失败迁移，请检查迁移记录并修复后再启动。",
  P3018: "迁移执行失败，请检查迁移记录、数据库权限和实际表结构。",
  SQL: "迁移执行失败，请检查迁移记录、数据库权限和实际表结构。",
};

function validDatabaseUrl(value) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return ["postgres:", "postgresql:"].includes(url.protocol)
    && !!url.hostname && /^\/[^/]+$/.test(url.pathname);
}

// Connect before running the CLI: never inherit a development fallback or create a missing DB.
// Take one snapshot of both checks so a concurrent first deployment is safe.
async function checkTarget(datasourceUrl) {
  const db = new PrismaClient({ datasourceUrl });
  try {
    // Lazy query initialization drops Prisma connection error codes needed for retries.
    await db.$connect();
    const [target] = await db.$queryRaw`
      SELECT to_regclass('_prisma_migrations') IS NOT NULL AS history,
             EXISTS (
               SELECT 1 FROM pg_catalog.pg_tables
               WHERE schemaname = current_schema() AND tablename <> '_prisma_migrations'
             ) AS populated
    `;
    if (!target.history) return target.populated ? "P3005" : null;

    // An empty history table is valid while the first process starts the baseline.
    const [history] = await db.$queryRaw`
      SELECT EXISTS (SELECT 1 FROM "_prisma_migrations") AS started,
             EXISTS (SELECT 1 FROM "_prisma_migrations" WHERE migration_name = ${baseline}) AS ours
    `;
    return (history.started || target.populated) && !history.ours ? "P3005" : null;
  } finally {
    await db.$disconnect();
  }
}

async function deploy(databaseUrl) {
  const issue = await checkTarget(databaseUrl);
  if (issue) return issue;

  // Prisma holds the PostgreSQL advisory lock for the entire deployment.
  const env = { ...process.env, DATABASE_URL: databaseUrl };
  delete env.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK;
  const cli = createRequire(import.meta.url).resolve("prisma/build/index.js");
  const result = spawnSync(process.execPath, [cli, "migrate", "deploy"], { env, encoding: "utf8" });
  // Never forward connection details or raw SQL from CLI diagnostics.
  const applied = [...(result.stdout ?? "").matchAll(/^Applying migration `(\d{14}_[a-z0-9_]+)`/gm)];
  if (result.status === 0) {
    if (applied.length) console.log(`[migrate] 已应用 ${applied.length} 条迁移。`);
    return null;
  }

  // A failed transaction can leave only a PostgreSQL error without a Prisma code.
  const last = applied.at(-1)?.[1];
  if (last) console.error(`[migrate] 最后尝试的迁移为 ${last}。`);
  return result.stderr?.match(/\bP\d{4}\b/)?.[0] ?? (last ? "SQL" : "CLI");
}

export async function migrate(databaseUrl) {
  if (!validDatabaseUrl(databaseUrl)) return "CONFIG";
  for (let n = 1; ; n++) {
    let code;
    try {
      code = await deploy(databaseUrl);
    } catch (error) {
      const id = error?.errorCode ?? error?.code;
      code = /^P\d{4}$/.test(id) ? id : "CHECK";
    }
    if (n >= maxAttempts || !["P1001", "P1002"].includes(code)) return code;
    console.warn(`[migrate] ${code}，等待 PostgreSQL 或迁移锁，2 秒后重试（${n}/${maxAttempts}）。`);
    await delay(2000);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log("[migrate] 检查数据库并应用待执行迁移。");
  const code = await migrate(process.env.DATABASE_URL);
  if (code) {
    console.error(`[migrate] 启动已阻止（${code}）。${hints[code] ?? "请核对连接、权限和 prisma migrate status。"}`);
    process.exitCode = 1;
  } else {
    console.log("[migrate] 数据库迁移已就绪。");
  }
}
