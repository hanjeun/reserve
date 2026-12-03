local now_parts = redis.call('TIME')
local now = tonumber(now_parts[1]) * 1000 + math.floor(tonumber(now_parts[2]) / 1000)
local category, receipt = ARGV[1], ARGV[2]
local incoming = { REQUESTS = 1, FILES = tonumber(ARGV[3]), BYTES = tonumber(ARGV[4]) }
local history, active = KEYS[1], KEYS[2]
local history_ms, lease_ms = tonumber(ARGV[5]), tonumber(ARGV[6])
local retry = 0

if lease_ms > 0 then
    redis.call('ZREMRANGEBYSCORE', active, '-inf', now)
    if redis.call('ZCARD', active) >= tonumber(ARGV[7]) then
        retry = tonumber(ARGV[8])
    end
end

redis.call('ZREMRANGEBYSCORE', history, '-inf', now - history_ms)
local records = redis.call('ZRANGE', history, 0, -1, 'WITHSCORES')
local events = {}
for index = 1, #records, 2 do
    local name, files, bytes = string.match(records[index], '^([A-Z_]+):(%d+):(%d+):')
    events[#events + 1] = {
        category = name, at = tonumber(records[index + 1]),
        REQUESTS = 1, FILES = tonumber(files), BYTES = tonumber(bytes)
    }
end

local function same_window(event, cutoff, scoped)
    return event.at > cutoff and (not scoped or event.category == category)
end

for index = 9, #ARGV, 4 do
    local measure, duration, cap = ARGV[index], tonumber(ARGV[index + 1]), tonumber(ARGV[index + 2])
    local scoped, cutoff = ARGV[index + 3] == '1', now - duration
    local needed = incoming[measure]
    if needed > cap then
        retry = math.max(retry, duration)
    else
        local excess = needed - cap
        for _, event in ipairs(events) do
            if same_window(event, cutoff, scoped) then excess = excess + event[measure] end
        end
        if excess > 0 then
            for _, event in ipairs(events) do
                if same_window(event, cutoff, scoped) then
                    excess = excess - event[measure]
                    if excess <= 0 then
                        retry = math.max(retry, event.at - cutoff)
                        break
                    end
                end
            end
        end
    end
end

-- 모든 제한을 확인한 경우에만 사용량과 업로드 점유를 함께 기록한다.
if retry > 0 then return retry end
redis.call('ZADD', history, now, category .. ':' .. ARGV[3] .. ':' .. ARGV[4] .. ':' .. receipt)
redis.call('PEXPIRE', history, history_ms)
if lease_ms > 0 then
    redis.call('ZADD', active, now + lease_ms, receipt)
    redis.call('PEXPIRE', active, lease_ms)
end
return 0
