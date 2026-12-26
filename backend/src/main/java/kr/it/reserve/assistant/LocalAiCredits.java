package kr.it.reserve.assistant;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.DefaultRedisScript;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import static kr.it.reserve.assistant.LocalAiFailure.Reason.*;

// 로컬 프로 한도예요. 외부 제공자 호출 예산과 무료 사용 기간은 기존 제한에서 따로 확인해요.
final class LocalAiCredits {
    static final long UNIT = 1_000_000;
    static final long FIVE_HOURS = 60 * UNIT;
    static final long WEEK = 300 * UNIT;
    private final StringRedisTemplate redis;
    private final String prefix;

    LocalAiCredits(StringRedisTemplate redis, String prefix) {
        this.redis = redis;
        this.prefix = prefix;
    }

    record Balance(BigDecimal fiveHoursUsed, BigDecimal fiveHoursLimit, BigDecimal weekUsed, BigDecimal weekLimit) {}

    // Redis 시각을 사용해 두 이동 구간과 같은 요청의 중복 차감을 한 번에 확인해요.
    private static final DefaultRedisScript<String> WINDOW = new DefaultRedisScript<>("""
            local t = redis.call('TIME')
            local now = tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
            local week, recent = 604800000, 18000000
            local total, short, existing = 0, 0, nil
            redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - week)
            local rows = redis.call('ZRANGE', KEYS[1], 0, -1, 'WITHSCORES')
            for i=1,#rows,2 do
                local id, units = string.match(rows[i], '^([%x%-]+):(%d+)$')
                if not id then return 'invalid' end
                local amount = tonumber(units)
                if id == ARGV[1] then existing = amount end
                if tonumber(rows[i+1]) > now - recent then short = short + amount end
                total = total + amount
            end
            if ARGV[1] ~= '' then
                local amount = tonumber(ARGV[2])
                if existing then
                    if existing ~= amount then return 'invalid' end
                else
                    if total + amount > tonumber(ARGV[4]) then return 'week' end
                    if short + amount > tonumber(ARGV[3]) then return 'recent' end
                    if amount > 0 then
                        redis.call('ZADD', KEYS[1], now, ARGV[1] .. ':' .. ARGV[2])
                        redis.call('PEXPIRE', KEYS[1], week)
                    end
                    short, total = short + amount, total + amount
                end
            end
            return tostring(short) .. ':' .. tostring(total)
            """, String.class);

    Balance balance(long memberId) {
        return apply(memberId, "", 0);
    }

    void requireAvailable(long memberId) {
        var view = balance(memberId);
        if (view.weekUsed().compareTo(view.weekLimit()) >= 0) throw new LocalAiFailure(CREDIT_WEEK);
        if (view.fiveHoursUsed().compareTo(view.fiveHoursLimit()) >= 0) throw new LocalAiFailure(CREDIT_FIVE_HOURS);
    }

    Balance record(long memberId, UUID requestId, long units) {
        if (units < 0) throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
        return apply(memberId, requestId.toString(), units);
    }

    private Balance apply(long memberId, String id, long units) {
        try {
            String result = redis.execute(WINDOW, List.of(prefix + "member:" + memberId + ":pro-credits:v1"),
                    id, String.valueOf(units), String.valueOf(FIVE_HOURS), String.valueOf(WEEK));
            if ("week".equals(result)) throw new LocalAiFailure(CREDIT_WEEK);
            if ("recent".equals(result)) throw new LocalAiFailure(CREDIT_FIVE_HOURS);
            if (result == null || !result.matches("[0-9]+:[0-9]+")) throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
            var used = result.split(":");
            return new Balance(BigDecimal.valueOf(Long.parseLong(used[0]), 6), BigDecimal.valueOf(FIVE_HOURS / UNIT),
                    BigDecimal.valueOf(Long.parseLong(used[1]), 6), BigDecimal.valueOf(WEEK / UNIT));
        } catch (LocalAiFailure failure) {
            throw failure;
        } catch (RuntimeException failure) {
            throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
        }
    }

    // 표준 단문 요청 기준이에요. 캐시 토큰은 입력에, 추론 토큰은 출력에 이미 포함돼요.
    static long units(String model, JsonNode usage) {
        var detail = usage.path("input_tokens_details");
        long input = count(usage.path("input_tokens"));
        long output = count(usage.path("output_tokens"));
        long read = count(detail.path("cached_tokens"));
        long write = count(detail.path("cache_write_tokens"));
        long regular = input - read - write;
        if (regular < 0) throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
        return switch (model) {
            case OpenAiStoreSearch.TERRA_MODEL -> regular * 1000 + read * 50 + write * 1250 + output * 5000;
            case OpenAiStoreSearch.MODEL -> regular * 100 + read * 10 + write * 125 + output * 500;
            default -> throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
        };
    }

    private static long count(JsonNode value) {
        if (!value.isIntegralNumber() || !value.canConvertToInt() || value.intValue() < 0) {
            throw new LocalAiFailure(CREDIT_GRANT_UNAVAILABLE);
        }
        return value.longValue();
    }
}
