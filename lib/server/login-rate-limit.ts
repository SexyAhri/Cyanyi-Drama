import { clientIp } from "./public-api-policy";
import { getLimiterConnection, limiterDigest } from "./request-rate-limit";

const WINDOW_SECONDS = 15 * 60;
const EMAIL_LIMIT = 10;
const IP_LIMIT = 60;

const consumeAttemptScript = `
local emailCount = tonumber(redis.call('GET', KEYS[1]) or '0')
local ipCount = tonumber(redis.call('GET', KEYS[2]) or '0')
if emailCount >= tonumber(ARGV[1]) or ipCount >= tonumber(ARGV[2]) then
  local emailTtl = redis.call('TTL', KEYS[1])
  local ipTtl = redis.call('TTL', KEYS[2])
  return {0, math.max(emailTtl, ipTtl, 1)}
end
ipCount = redis.call('INCR', KEYS[2])
if ipCount == 1 then redis.call('EXPIRE', KEYS[2], ARGV[3]) end
return {1, 0}
`;

const recordFailureScript = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return count
`;

export class LoginRateLimitUnavailableError extends Error {
  constructor() {
    super("LOGIN_RATE_LIMIT_UNAVAILABLE");
  }
}

export async function consumeLoginAttempt(email: string, headers: Headers) {
  try {
    const connection = await getLimiterConnection();
    const emailKey = emailFailureKey(email);
    const ip = clientIp(headers);
    const ipKey = `auth:login:ip:${limiterDigest(ip)}`;
    const result = (await connection.eval(
      consumeAttemptScript,
      2,
      emailKey,
      ipKey,
      EMAIL_LIMIT,
      IP_LIMIT,
      WINDOW_SECONDS,
    )) as [number, number];
    return {
      allowed: Number(result[0]) === 1,
      retryAfterSeconds: Number(result[1]) || WINDOW_SECONDS,
    };
  } catch {
    throw new LoginRateLimitUnavailableError();
  }
}

export async function recordFailedLogin(email: string) {
  try {
    const connection = await getLimiterConnection();
    await connection.eval(
      recordFailureScript,
      1,
      emailFailureKey(email),
      WINDOW_SECONDS,
    );
  } catch {
    throw new LoginRateLimitUnavailableError();
  }
}

export async function clearLoginFailures(email: string) {
  try {
    const connection = await getLimiterConnection();
    await connection.del(emailFailureKey(email));
  } catch {
    throw new LoginRateLimitUnavailableError();
  }
}

function emailFailureKey(email: string) {
  return `auth:login:email:${limiterDigest(email.trim().toLowerCase())}`;
}
