local key = KEYS[1]
local operation, token, delay = ARGV[1], ARGV[2], tonumber(ARGV[3])
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local state = redis.call('HMGET', key, 'until', 'probe', 'delay')
if (state[1] or redis.call('HLEN', key) > 0)
        and (not tonumber(state[1]) or tonumber(state[1]) < 1 or not state[2] or not tonumber(state[3])) then
    return -1
end
local untilMs, probe = tonumber(state[1]) or 0, state[2] or ''

if operation == 'acquire' then
    if untilMs == 0 then return 1 end
    if untilMs > now then return 0 end
    redis.call('HSET', key, 'until', now + delay, 'probe', token)
    return 2
end
if operation == 'recover' then
    if token == '' or probe ~= token or untilMs <= now then return 0 end
    redis.call('DEL', key)
    return 1
end
if operation ~= 'pause' then return -1 end
if token ~= '' and probe ~= token then return 0 end
local previous = probe == '' and untilMs or 0
local previousDelay = tonumber(state[3]) or 0
if token ~= '' then previousDelay = math.min(tonumber(ARGV[4]), previousDelay * 2) end
local nextDelay = math.max(previousDelay, delay)
redis.call('HSET', key, 'until', math.max(previous, now + nextDelay), 'probe', '', 'delay', nextDelay)
if untilMs == 0 then return 1 end
return 0
