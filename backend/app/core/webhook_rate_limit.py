import os
import uuid

import redis

from dotenv import load_dotenv
from redis.exceptions import RedisError
from fastapi import HTTPException

load_dotenv()

REDIS_URL = os.getenv(
    "REDIS_URL",
    "redis://localhost:6379/0",
)

WINDOW_SECONDS = 60

redis_client = redis.Redis.from_url(
    REDIS_URL,
    decode_responses=True,
    socket_connect_timeout=3,
    socket_timeout=3,
    health_check_interval=30,
)

RATE_LIMIT_SCRIPT = """
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]

redis.call(
    'ZREMRANGEBYSCORE',
    key,
    '-inf',
    now - window
)

local count = redis.call('ZCARD', key)

if count >= limit then
    local oldest = redis.call(
        'ZRANGE',
        key,
        0,
        0,
        'WITHSCORES'
    )

    local retry_after = window

    if oldest[2] then
        retry_after = math.ceil(
            tonumber(oldest[2]) + window - now
        )
    end

    return {0, math.max(1, retry_after), 0}
end

redis.call('ZADD', key, now, member)
redis.call('EXPIRE', key, window + 5)

local remaining = limit - count - 1

return {1, 0, remaining}
"""


def check_rate_limit(
    tenant_id: str,
    limit: int,
) -> tuple[bool, int, int]:

    if limit <= 0:
        raise HTTPException(
            status_code=503,
            detail="Invalid tenant rate-limit configuration",
        )

    try:
        now = __import__("time").time()

        result = redis_client.eval(
            RATE_LIMIT_SCRIPT,
            1,
            f"mint:rate_limit:{tenant_id}",
            now,
            WINDOW_SECONDS,
            limit,
            str(uuid.uuid4()),
        )

        allowed = bool(result[0])
        retry_after = int(result[1])
        remaining = int(result[2])

        return allowed, retry_after, remaining

    except RedisError:
        # Fail closed: never silently bypass tenant rate limits.
        raise HTTPException(
            status_code=503,
            detail="Webhook rate-limiting service unavailable",
        )