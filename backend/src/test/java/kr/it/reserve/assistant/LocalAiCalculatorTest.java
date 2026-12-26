package kr.it.reserve.assistant;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class LocalAiCalculatorTest {
    @Test
    void clockQuestionsReturnTheLocalTimeAndDayRollover() {
        assertThat(LocalAiCalculator.clockOffset("내일 오후 5시 반에 시작해서 90분 뒤에 끝나면 몇 시지?").message()).isEqualTo("19:00예요.");
        assertThat(LocalAiCalculator.clockOffset("23:40부터 1시간 반 뒤는 몇 시야?").message()).isEqualTo("다음 날 01:10예요.");
        assertThat(LocalAiCalculator.clockOffset("00:20에서 30분 전이면 몇 시야?").message()).isEqualTo("전날 23:50예요.");
        assertThat(LocalAiCalculator.clockOffset("오전 12시 15분부터 2시간 10분 뒤면 몇 시야?").message()).isEqualTo("02:25예요.");
        assertThat(LocalAiCalculator.clockOffset("5시 30분부터 90분 후는 몇 시일까요?").message()).contains("오전", "오후");
        assertThat(LocalAiCalculator.clockOffset("내일 12시부터 90분 예약해 줘")).isNull();
        assertThat(LocalAiCalculator.clockOffset("90분은 몇 시간이야?")).isNull();
    }

    @Test
    void addsOnlyTheSelectedSharesAndRejectsDuplicatePositions() {
        var recipe = new HashMap<String, Object>(Map.of("kind", "shares", "total", "85000",
                "weights", List.of("2", "5", "3"), "select", "sum", "positions", List.of(1, 3)));
        assertThat(calculate(recipe, 0, "nearest", "원")).isEqualTo("42,500원");
        recipe.put("positions", List.of(1, 1));
        assertThat(calculate(recipe, 0, "nearest", "원")).contains("정확히 확인하지 못했어요");
        recipe.put("positions", List.of(1, 4));
        assertThat(calculate(recipe, 0, "nearest", "원")).contains("정확히 확인하지 못했어요");
    }

    @Test
    void computesTheRemainderAfterFillingWholeGroups() {
        var recipe = Map.<String, Object>of("kind", "remainder", "quantity", "47", "capacity", "9");
        assertThat(calculate(recipe, 0, "nearest", "개")).isEqualTo("2개");
        assertThat(calculate(Map.of("kind", "remainder", "quantity", "52 - 5", "capacity", "9"), 0, "nearest", "개"))
                .isEqualTo("2개");
        assertThat(expression("(52 - 5) % 9", 0, "nearest", "개")).isEqualTo("2개");
    }

    @Test
    void computesExactArithmeticBeforeRoundingAndPreservesUnits() {
        assertThat(expression("(19 / 37) * 37", 0, "toward_zero", "")).isEqualTo("19");
        assertThat(expression("24000 * (1 - 12.5%) + 150", 0, "nearest", "원")).isEqualTo("21,150원");
        assertThat(expression("4287 / 7", -1, "floor", "원")).isEqualTo("610원");
        assertThat(expression("41 / 6", 0, "ceiling", "회")).isEqualTo("7회");
        assertThat(expression("-3 / 2", 0, "nearest", "점")).isEqualTo("-2점");
        assertThat(expression("7 / 4", 3, "nearest", "L")).isEqualTo("1.750 L");
    }

    @Test
    void selectsTheRequestedProportionalShareFromTheCalculatedAmounts() {
        var recipe = new HashMap<String, Object>(Map.of("kind", "shares", "total", "54000",
                "weights", List.of("5", "3", "1"), "select", "smallest"));
        assertThat(calculate(recipe, 0, "nearest", "원")).isEqualTo("6,000원");
        recipe.put("select", "difference");
        assertThat(calculate(recipe, 0, "nearest", "원")).isEqualTo("24,000원");
        recipe.put("select", "position");
        recipe.put("position", 2);
        assertThat(calculate(recipe, 0, "nearest", "원")).isEqualTo("18,000원");
    }

    @Test
    void countsPartialLoadsAsAnotherTrip() {
        assertThat(calculate(Map.of("kind", "capacity", "quantity", "134", "capacity", "12"), 0, "nearest", "회"))
                .isEqualTo("12회");
        assertThat(calculate(Map.of("kind", "capacity", "quantity", "132", "capacity", "12"), 0, "nearest", "회"))
                .isEqualTo("11회");
    }

    @Test
    void appliesBothThePerLoadCapacityAndThePeriodsLimit() {
        var counts = Map.of("kind", "capacity", "quantity", "820", "capacity", "18", "repetitions", "7");
        var request = Map.of("calculation", counts, "unit", "회", "places", 0, "rounding", "ceiling", "showWork", false);
        assertThat(LocalAiCalculator.answer("운반 한 번에 18kg이고 하루 7번까지예요. 최소 며칠이 필요해요?", request).message())
                .isEqualTo("7일");
        assertThat(LocalAiCalculator.answer("하루 7번까지예요. 기간과 상관없이 그냥 총 몇 번 실어야 해요?", request).message())
                .isEqualTo("46회");
        assertThat(calculate(Map.of("kind", "capacity", "quantity", "820", "capacity", "18", "repetitions", "7"), 0, "nearest", "일"))
                .isEqualTo("7일");
    }

    @Test
    void convertsTheDeclaredUnitAndUsesTheRequestedRounding() {
        var volume = LocalAiCalculator.answer("전부 몇 mL?", Map.of("calculation", Map.of("kind", "expression", "expression", "4*32+3*21"),
                "unit", "L", "places", 0, "rounding", "nearest", "showWork", false));
        assertThat(volume.message()).isEqualTo("191,000 mL");
        var rounded = LocalAiCalculator.answer("한 명에 줄 금액을 10원 단위로 내림해줘.", Map.of("calculation", Map.of("kind", "expression", "expression", "14539/6"),
                "unit", "원", "places", 0, "rounding", "nearest", "showWork", false));
        assertThat(rounded.message()).isEqualTo("2,420원");
        assertThat(expression("floor((14539/6)/10)*10", 0, "nearest", "원")).isEqualTo("2,420원");
    }

    @ParameterizedTest
    @ValueSource(strings = {"1/0", "100 ++ 2;", "sqrt(3)", "1e6", "(2+3", "1 ** 5", "2%%"})
    void rejectsUnsupportedOrUndefinedExpressions(String expr) {
        assertThat(expression(expr, 0, "nearest", "")).contains("정확히 확인하지 못했어요");
    }

    private String expression(String expr, int places, String rounding, String unit) {
        return calculate(Map.of("kind", "expression", "expression", expr), places, rounding, unit);
    }

    private String calculate(Map<String, Object> recipe, int places, String rounding, String unit) {
        var answer = LocalAiCalculator.answer("", Map.of("calculation", recipe, "unit", unit, "places", places,
                "rounding", rounding, "showWork", false));
        assertThat(answer.sources()).isEmpty();
        return answer.message();
    }
}
