import { createHmac } from "node:crypto";
import IORedis from "ioredis";
import { getAppSecret } from "./app-secret";
import { clientIp, requestBucket } from "./public-api-policy";

let redis: Promise<IORedis> | null = null;

export function getLimiterConnection() {
  if (redis) return redis;
  const url = process.env.REDIS_URL;
  if (!url) throw new Error("RATE_LIMIT_UNAVAILABLE");
  const connection = new IORedis(url, {
    connectTimeout: 1_500,
    enableOfflineQueue: false,
    lazyConnect: true,
    maxRetriesPerRequest: 1,
  });
  connection.on?.("error", () => { /* Fail the request without printing Redis configuration. */ });
  // With offline queuing disabled, even the first command must wait for ready.
  redis = connection.connect().then(
    () => connection,
    (error) => {
      redis = null;
      connection.disconnect();
      throw error;
    },
  );
  return redis;
}

export function limiterDigest(value: string) {
  return createHmac("sha256", getAppSecret()).update(value).digest("hex");
}

const requestWindow = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], 60) end
return {count, redis.call('TTL', KEYS[1])}
`;

export async function checkRequestRate(request: Request) {
  const bucket = requestBucket(new URL(request.url).pathname, request.method);
  if (!bucket) return null;
  try {
    const connection = await getLimiterConnection();
    const key = "api:" + bucket.name + ":" + limiterDigest(clientIp(request.headers));
    const [count, ttl] = await connection.eval(requestWindow, 1, key) as [number, number];
    if (count <= bucket.limit) return null;
    return { status: 429, retryAfter: Math.max(1, ttl), message: "请求过于频繁，请稍后重试" };
  } catch {
    return { status: 503, retryAfter: 5, message: "请求保护服务暂不可用，请稍后重试" };
  }
}
