import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const redis = vi.hoisted(() => ({
  connect: vi.fn<() => Promise<void>>(),
  disconnect: vi.fn(),
  eval: vi.fn(),
  del: vi.fn(),
}));

vi.mock("ioredis", () => ({
  default: class {
    connect = redis.connect;
    disconnect = redis.disconnect;
    eval = redis.eval;
    del = redis.del;
  },
}));

const email = "studio@example.test";

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("REDIS_URL", "redis://localhost");
  redis.connect.mockResolvedValue(undefined);
  redis.eval.mockResolvedValue([1, 0]);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("login limiter startup", () => {
  it("shares one pending connection and sends no commands until ready", async () => {
    const limiter = await import("./login-rate-limit");
    const ready = Promise.withResolvers<void>();
    redis.connect.mockReturnValueOnce(ready.promise);
    const requests = Promise.all([
      limiter.consumeLoginAttempt(email, new Headers()),
      limiter.recordFailedLogin(email),
      limiter.clearLoginFailures(email),
    ]);
    expect(redis.connect).toHaveBeenCalledTimes(1);
    expect(redis.eval).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
    ready.resolve();
    const [result] = await requests;
    expect(result.allowed).toBe(true);
    expect(redis.eval).toHaveBeenCalledTimes(2);
    expect(redis.del).toHaveBeenCalledOnce();
  });

  it("fails closed on connect error and rechecks the limit on the next login", async () => {
    const { consumeLoginAttempt, LoginRateLimitUnavailableError } = await import("./login-rate-limit");
    redis.connect.mockRejectedValueOnce(new Error("unavailable"));
    redis.eval.mockResolvedValueOnce([0, 30]);
    await expect(consumeLoginAttempt(email, new Headers())).rejects.toBeInstanceOf(LoginRateLimitUnavailableError);
    expect(redis.disconnect).toHaveBeenCalledOnce();
    expect(redis.eval).not.toHaveBeenCalled();
    await expect(consumeLoginAttempt(email, new Headers())).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 30,
    });
    expect(redis.connect).toHaveBeenCalledTimes(2);
  });
});
