import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { migrate } from "./migrate-on-start.mjs";

const { connect, query, disconnect, cli, delay } = vi.hoisted(() => ({
  connect: vi.fn(),
  query: vi.fn(),
  disconnect: vi.fn(),
  cli: vi.fn(),
  delay: vi.fn(),
}));

vi.mock("@prisma/client", () => ({
  PrismaClient: class {
    $connect = connect;
    $queryRaw = query;
    $disconnect = disconnect;
  },
}));
vi.mock("node:child_process", () => ({ spawnSync: cli }));
vi.mock("node:timers/promises", () => ({ setTimeout: delay }));

const url = "postgresql://user:example@postgres:5432/drama?schema=public";

describe("production startup migrations", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    query.mockResolvedValue([{ history: false, populated: false }]);
    cli.mockReturnValue({ status: 0 });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it.each([undefined, "", "invalid", "mysql://db/drama", "postgresql://db/"])(
    "refuses missing or invalid targets before opening a connection (%s)",
    async (target) => {
      expect(await migrate(target)).toBe("CONFIG");
      expect(connect).not.toHaveBeenCalled();
      expect(cli).not.toHaveBeenCalled();
    },
  );

  it("runs only migrate deploy with the advisory lock enabled", async () => {
    vi.stubEnv("PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK", "1");
    expect(await migrate(url)).toBeNull();
    expect(cli).toHaveBeenCalledTimes(1);
    const [node, args, options] = cli.mock.calls[0];
    expect(node).toBe(process.execPath);
    expect(args).toEqual([expect.stringMatching(/prisma[\\/]build[\\/]index\.js$/), "migrate", "deploy"]);
    expect(options.env.DATABASE_URL).toBe(url);
    expect(options.env.PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK).toBeUndefined();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it.each([
    { populated: true, history: false, started: false },
    { populated: true, history: true, started: false },
    { populated: false, history: true, started: true },
  ])("blocks untracked or foreign data before deployment ($history, $started)", async (target) => {
    query.mockResolvedValueOnce([target]).mockResolvedValueOnce([{ started: target.started, ours: false }]);
    expect(await migrate(url)).toBe("P3005");
    expect(cli).not.toHaveBeenCalled();
  });

  it("allows the empty history table of a concurrent initial deployment", async () => {
    query.mockResolvedValueOnce([{ history: true, populated: false }])
      .mockResolvedValueOnce([{ started: false, ours: false }]);
    expect(await migrate(url)).toBeNull();
    expect(cli).toHaveBeenCalledOnce();
  });

  it("waits for a connection and then for the migration lock", async () => {
    connect.mockRejectedValueOnce({ errorCode: "P1001" });
    cli.mockReturnValueOnce({ status: 1, stderr: "Error: P1002" });
    expect(await migrate(url)).toBeNull();
    expect(delay).toHaveBeenCalledTimes(2);
    expect(disconnect).toHaveBeenCalledTimes(3);
    expect(cli).toHaveBeenCalledTimes(2);
  });

  it("stops retrying when Postgres remains unreachable", async () => {
    connect.mockRejectedValue({ errorCode: "P1001" });
    expect(await migrate(url)).toBe("P1001");
    expect(connect).toHaveBeenCalledTimes(6);
    expect(delay).toHaveBeenCalledTimes(5);
    expect(cli).not.toHaveBeenCalled();
  });

  it.each(["P3009", "P3018", "SQL"])("stops on %s without logging credentials", async (code) => {
    query.mockResolvedValueOnce([{ history: true, populated: true }])
      .mockResolvedValueOnce([{ started: true, ours: true }]);
    cli.mockReturnValue({
      status: 1,
      stdout: "Applying migration `20261223090000_model_price_specs`\n" + url,
      stderr: "Error: " + code + " " + url,
    });
    expect(await migrate(url)).toBe(code);
    expect(cli).toHaveBeenCalledOnce();
    expect(delay).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("20261223090000_model_price_specs"));
    expect(console.error).not.toHaveBeenCalledWith(expect.stringContaining("example"));
  });
});
