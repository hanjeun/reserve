package kr.it.reserve.assistant;

import io.modelcontextprotocol.spec.McpSchema;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.math.RoundingMode;
import java.text.DecimalFormat;
import java.text.DecimalFormatSymbols;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static kr.it.reserve.assistant.LocalAiAssistantController.TurnResult;

final class LocalAiCalculator {
    static final String NAME = "calculate";
    private static final int MAX_EXPRESSION = 200;
    private static final int DEFAULT_PLACES = 10;
    private static final Pattern DECIMAL = Pattern.compile("[0-9]{1,18}(?:\\.[0-9]{1,12})?");
    // 시각을 묻는 경우에는 자정부터 센 분을 그대로 반환하지 않아요.
    private static final Pattern CLOCK_OFFSET = Pattern.compile(
            "(?:(?<day>오늘|내일|모레)\\h*)?" + LocalAiBooking.CLOCK_TIME
            + "\\h*(?:부터|에서|에\\h*시작해서|기준으로)?\\h*"
            + "(?:(?<hours>\\d{1,2})\\h*시간\\h*(?:(?<extra>\\d{1,2})\\h*분|(?<extraHalf>반))?|(?<minutes>\\d{1,4})\\h*분)"
            + "\\h*(?<direction>전|뒤|후)(?:에|는|면|이면)?\\h*(?:끝나면\\h*)?몇\\h*시(?:야|지|인가요|예요|일까|일까요)?[?？!.]*");

    static TurnResult clockOffset(String question) {
        var match = CLOCK_OFFSET.matcher(LocalAiBookingTerms.normalized(question));
        if (!match.matches()) return null;
        String clock = LocalAiBooking.timeOf(match);
        if (clock == null) return TurnResult.note("시작 시각을 다시 알려주세요.");
        int hour = Integer.parseInt(match.group("hour"));
        if (hour >= 1 && hour <= 12 && match.group("period") == null && match.group("colonMinute") == null) {
            return TurnResult.note("시작 시각은 오전인가요, 오후인가요?");
        }
        int minutes = match.group("minutes") != null ? Integer.parseInt(match.group("minutes"))
                : Integer.parseInt(match.group("hours")) * 60 + (match.group("extra") != null
                ? Integer.parseInt(match.group("extra")) : match.group("extraHalf") != null ? 30 : 0);
        int total = LocalTime.parse(clock).toSecondOfDay() / 60 + ("전".equals(match.group("direction")) ? -minutes : minutes);
        int days = Math.floorDiv(total, 1440);
        String day = days == 0 ? "" : days == 1 ? "다음 날 " : days == -1 ? "전날 "
                : Math.abs(days) + (days > 0 ? "일 뒤 " : "일 전 ");
        return new TurnResult(false, List.of(), List.of(), day + LocalTime.MIDNIGHT.plusMinutes(total) + "예요.");
    }
    private static final Pattern UNIT = Pattern.compile("[\\p{L}%°²³/]{0,12}");
    private static final Pattern REQUESTED_MEASURE = QuestionPatterns.compile("requested-measure");
    private static final Pattern ROUND_AT = Pattern.compile("(?<![\\d,])(1(0{0,6}))\\s*[\\p{L}%]{1,5}\\s*단위(?:로|까지|에서)?\\s*(반올림|내림|올림|버림)");
    private static final Pattern PERIOD_RATE = Pattern.compile(
            "(하루|매일|일주일|한\\s*주|매주|주당|한\\s*달|매달|한\\s*시간)\\s*(?:에|당)?\\s*"
                    + "([0-9]{1,3}(?:,[0-9]{3}){1,5}|[0-9]{1,18})\\s*(?:회|번|차례)");
    private static final Pattern REQUESTED_COUNT = Pattern.compile("며칠|몇\\s*(일|주|달|개월|시간|회|번|차례|상자|개)");
    private static final Map<String, Measure> MEASURES = Map.ofEntries(
            Map.entry("km", new Measure("length", 1_000_000, "km")),
            Map.entry("킬로미터", new Measure("length", 1_000_000, "km")),
            Map.entry("m", new Measure("length", 1_000, "m")),
            Map.entry("미터", new Measure("length", 1_000, "m")),
            Map.entry("cm", new Measure("length", 10, "cm")),
            Map.entry("센티미터", new Measure("length", 10, "cm")),
            Map.entry("mm", new Measure("length", 1, "mm")),
            Map.entry("밀리미터", new Measure("length", 1, "mm")),
            Map.entry("L", new Measure("volume", 1_000, "L")),
            Map.entry("리터", new Measure("volume", 1_000, "L")),
            Map.entry("mL", new Measure("volume", 1, "mL")),
            Map.entry("밀리리터", new Measure("volume", 1, "mL")),
            Map.entry("kg", new Measure("mass", 1_000_000, "kg")),
            Map.entry("킬로그램", new Measure("mass", 1_000_000, "kg")),
            Map.entry("g", new Measure("mass", 1_000, "g")),
            Map.entry("그램", new Measure("mass", 1_000, "g")),
            Map.entry("mg", new Measure("mass", 1, "mg")),
            Map.entry("밀리그램", new Measure("mass", 1, "mg")),
            Map.entry("시간", new Measure("time", 3600, "시간")),
            Map.entry("분", new Measure("time", 60, "분")),
            Map.entry("초", new Measure("time", 1, "초")));
    private static final String INVALID = "계산에 필요한 식이나 조건을 정확히 확인하지 못했어요. 숫자와 계산할 대상을 확인해주세요.";
    static final McpSchema.Tool TOOL = McpSchema.Tool.builder(NAME, object(Map.of(
            "calculation", Map.of("anyOf", List.of(
                    object(Map.of("kind", choice("expression"), "expression", Map.of("type", "string", "maxLength", MAX_EXPRESSION))),
                    object(Map.of("kind", choice("capacity"), "quantity", Map.of("type", "string", "maxLength", MAX_EXPRESSION), "capacity", Map.of("type", "string"),
                            "repetitions", Map.of("type", List.of("string", "null")))),
                    object(Map.of("kind", choice("remainder"), "quantity", Map.of("type", "string", "maxLength", MAX_EXPRESSION),
                            "capacity", Map.of("type", "string"))),
                    object(Map.of("kind", choice("shares"), "total", Map.of("type", "string"),
                            "weights", Map.of("type", "array", "minItems", 2, "maxItems", 20, "items", Map.of("type", "string")),
                            "select", choice("smallest", "largest", "difference", "all", "position", "sum"),
                            "position", Map.of("type", List.of("integer", "null")),
                            "positions", Map.of("type", List.of("array", "null"), "minItems", 2, "maxItems", 20,
                                    "items", Map.of("type", "integer", "minimum", 1, "maximum", 20)))))),
            "unit", Map.of("type", "string", "maxLength", 12),
            "places", Map.of("type", List.of("integer", "null"), "minimum", -6, "maximum", DEFAULT_PLACES),
            "rounding", choice("nearest", "floor", "ceiling", "toward_zero"),
            "showWork", Map.of("type", "boolean"))))
            .description("""
                    수치 결과가 필요한 산수에 사용해요. 서버가 계산해서 답하므로 계산 전 숫자 답안을 쓰지 마세요.
                    expression은 괄호, + - * /, 소수, 뒤에 붙는 %, 두 수 사이의 나머지 연산 %, floor(), ceil(), round()를 허용해요. 쉼표·단위 없이 식을 작성해요.
                    측정 결과를 다른 단위로 묻는 경우 식에 실제로 사용한 단위를 unit으로 보내요. 예를 들어 L로 계산한 식이면 unit=L이에요.
                    비례로 나누는 질문은 shares에 원래 총량과 순서대로 모든 비중을 넣고, 최소·최대·차이·전부·특정 순서를 선택해요.
                    여러 몫의 합을 묻는 경우 select=sum과 positions에 그 몫들의 순서를 넣어요. 순서는 1부터 세고 해당하지 않는 position·positions는 null이에요.
                    weights와 total은 쉼표 없이 십진수 문자열로 보내요.
                    전부 담거나 운반하는 데 필요한 최소 횟수는 capacity를 써요. 가득 찬 묶음을 빼고 남는 수량은 remainder를 써요.
                    quantity에는 전체 수량 또는 그 수량을 계산하는 식, capacity에는 한 묶음의 양을 보내요. 예를 들어 31개에서 5개를 쓰고 4개씩 담을 때 quantity='31-5', capacity='4'예요.
                    며칠·몇 주처럼 필요한 기간 수를 묻고 하루·한 주에 정해진 횟수가 있으면 repetitions에 기간당 횟수를 써요. 한 번에 담는 양에 미리 곱하지 마세요. 기간 제한이 없거나 횟수만 묻는 경우 null이에요.
                    원, mL, %처럼 답에 표시할 단위를 보내요. 기간 수를 묻는 경우 최종 기간 단위를 써요. 단위가 없으면 빈 문자열이에요.
                    places는 최종 소수 자리수예요. 10원 단위는 -1, 정수는 0, 명시하지 않으면 null이에요. 몫을 10원 단위로 내릴 때는 원 단위 몫 식을 보내고 places=-1로 지정해요.
                    두 비율 간 퍼센트포인트 변화는 예를 들어 81%와 74%라면 81-74로 보내고 unit=%p로 표시해요.
                    반올림은 nearest, 내림은 floor, 올림은 ceiling, 소수점을 버림은 toward_zero예요.
                    showWork는 숫자만 요청하면 false, 풀이를 요청하거나 결과를 설명할 때는 true예요.
                    """)
            .build();

    private LocalAiCalculator() {}

    static TurnResult answer(String question, Map<String, ?> args) {
        try {
            if (!(args.get("calculation") instanceof Map<?, ?> calculation) || !(args.get("unit") instanceof String unit)
                    || !UNIT.matcher(unit).matches() || !(args.get("showWork") instanceof Boolean showWork)
                    || !(args.get("rounding") instanceof String round)) return TurnResult.note(INVALID);
            Object scale = args.get("places");
            if (scale != null && (!(scale instanceof Integer places) || places < -6 || places > DEFAULT_PLACES)) {
                return TurnResult.note(INVALID);
            }
            var rounding = switch (round) {
                case "nearest" -> RoundingMode.HALF_UP;
                case "floor" -> RoundingMode.FLOOR;
                case "ceiling" -> RoundingMode.CEILING;
                case "toward_zero" -> RoundingMode.DOWN;
                default -> throw new IllegalArgumentException();
            };
            String countUnit = "capacity".equals(calculation.get("kind")) ? requestedCountUnit(question) : "";
            var period = periodIn(question, countUnit);
            if (!countUnit.isEmpty()) unit = countUnit;
            boolean countsLoads = List.of("회", "상자", "개").contains(countUnit);
            var result = evaluate(calculation, period, countsLoads);
            Integer places = (Integer) scale;
            var at = ROUND_AT.matcher(question);
            while (at.find()) {
                places = -at.group(2).length();
                rounding = switch (at.group(3)) {
                    case "반올림" -> RoundingMode.HALF_UP;
                    case "내림" -> RoundingMode.FLOOR;
                    case "올림" -> RoundingMode.CEILING;
                    default -> RoundingMode.DOWN;
                };
            }
            var requested = REQUESTED_MEASURE.matcher(question);
            var from = MEASURES.get(unit);
            if (from != null && requested.find()) {
                var to = MEASURES.get(requested.group(1) != null ? requested.group(1) : requested.group(2));
                if (to != null && !from.dimension().equals(to.dimension())) return TurnResult.note(INVALID);
                if (to != null && !from.equals(to)) {
                    var factor = new Fraction(BigInteger.valueOf(from.factor()), BigInteger.valueOf(to.factor()));
                    result = new Calculation(result.values().stream().map(n -> n.multiply(factor)).toList(),
                            result.work() + " 결과를 " + from.label() + "에서 " + to.label() + "로 바꿨어요.");
                    unit = to.label();
                }
            }
            var displayUnit = unit;
            var roundingRule = rounding;
            var decimalPlaces = places;
            String message = result.values().stream().map(n -> format(n, displayUnit, decimalPlaces, roundingRule))
                    .collect(Collectors.joining(" · "));
            if (showWork) message += "\n" + result.work();
            return TurnResult.note(message);
        } catch (IllegalArgumentException | ArithmeticException invalid) {
            return TurnResult.note(INVALID);
        }
    }

    private static String requestedCountUnit(String question) {
        String requested = "";
        var ask = REQUESTED_COUNT.matcher(question);
        while (ask.find()) requested = ask.group(1) == null ? "일" : ask.group(1);
        return switch (requested) {
            case "달" -> "개월";
            case "번", "차례" -> "회";
            default -> requested;
        };
    }

    private static PeriodCapacity periodIn(String question, String requestedUnit) {
        if (!List.of("일", "주", "개월", "시간").contains(requestedUnit)) return null;
        var match = PERIOD_RATE.matcher(question);
        if (!match.find()) return null;
        String count = match.group(2).replace(",", "");
        String unit = switch (match.group(1).replaceAll("\\s+", "")) {
            case "하루", "매일" -> "일";
            case "일주일", "한주", "매주", "주당" -> "주";
            case "한달", "매달" -> "개월";
            default -> "시간";
        };
        return !match.find() && unit.equals(requestedUnit) ? new PeriodCapacity(count) : null;
    }

    private static Calculation evaluate(Map<?, ?> calc, PeriodCapacity period, boolean countsLoads) {
        if ("expression".equals(calc.get("kind")) && calc.get("expression") instanceof String expression) {
            return new Calculation(List.of(parseExpression(expression)), "계산식은 " + expression.strip() + "예요.");
        }
        if ("capacity".equals(calc.get("kind")) && calc.get("quantity") instanceof String quantity
                && calc.get("capacity") instanceof String capacity) {
            var perTurn = Fraction.decimal(capacity);
            String repetitions = null;
            if (period != null) repetitions = period.repetitions();
            else if (!countsLoads && calc.get("repetitions") instanceof String count) repetitions = count;
            var limit = repetitions == null ? perTurn : perTurn.multiply(Fraction.decimal(repetitions));
            var required = quantity(quantity).divide(limit).round(RoundingMode.CEILING);
            String work = repetitions == null
                    ? "전체 양을 한 번에 담는 양으로 나누고 올림했어요."
                    : "한 번에 가능한 양에 기간당 횟수를 곱했어요. 전체 양을 그 값으로 나누고 올림했어요.";
            return new Calculation(List.of(required), work);
        }
        if ("remainder".equals(calc.get("kind")) && calc.get("quantity") instanceof String quantity
                && calc.get("capacity") instanceof String capacity) {
            var available = quantity(quantity);
            var perGroup = Fraction.decimal(capacity);
            return new Calculation(List.of(available.remainder(perGroup)),
                    "전체 수량에서 가득 찬 묶음에 담은 수량을 뺐어요.");
        }
        if (!"shares".equals(calc.get("kind")) || !(calc.get("total") instanceof String total)
                || !(calc.get("weights") instanceof List<?> weights) || weights.size() < 2 || weights.size() > 20
                || !(calc.get("select") instanceof String select)) throw new IllegalArgumentException();
        var ratios = new ArrayList<Fraction>();
        for (var weight : weights) {
            if (!(weight instanceof String value)) throw new IllegalArgumentException();
            var ratio = Fraction.decimal(value);
            if (ratio.numerator().signum() <= 0) throw new IllegalArgumentException();
            ratios.add(ratio);
        }
        var amount = total.startsWith("-") ? Fraction.decimal(total.substring(1)).negate() : Fraction.decimal(total);
        var sum = ratios.stream().reduce(Fraction::add).orElseThrow();
        var shares = ratios.stream().map(weight -> amount.multiply(weight).divide(sum)).toList();
        List<Fraction> values = switch (select) {
            case "smallest" -> List.of(shares.stream().min(Fraction::compareTo).orElseThrow());
            case "largest" -> List.of(shares.stream().max(Fraction::compareTo).orElseThrow());
            case "difference" -> List.of(shares.stream().max(Fraction::compareTo).orElseThrow()
                    .subtract(shares.stream().min(Fraction::compareTo).orElseThrow()));
            case "all" -> shares;
            case "position" -> {
                yield List.of(shareAt(shares, calc.get("position")));
            }
            case "sum" -> List.of(sumShares(shares, calc.get("positions")));
            default -> throw new IllegalArgumentException();
        };
        String work = "총량에 각 비중을 곱하고 전체 비중의 합으로 나눴어요.";
        if ("sum".equals(select)) work += " 요청한 몫을 더했어요.";
        return new Calculation(values, work);
    }

    private static Fraction parseExpression(String expression) {
        if (expression.length() > MAX_EXPRESSION) throw new IllegalArgumentException();
        return new Expression(expression.replace('×', '*').replace('÷', '/').replace('−', '-')).parse();
    }

    private static Fraction quantity(String expression) {
        var value = parseExpression(expression);
        if (value.numerator().signum() < 0) throw new IllegalArgumentException();
        return value;
    }

    private static Fraction shareAt(List<Fraction> shares, Object position) {
        if (!(position instanceof Integer index) || index < 1 || index > shares.size()) throw new IllegalArgumentException();
        return shares.get(index - 1);
    }

    private static Fraction sumShares(List<Fraction> shares, Object selection) {
        if (!(selection instanceof List<?> positions) || positions.size() < 2 || positions.size() > shares.size()
                || positions.stream().distinct().count() != positions.size()) throw new IllegalArgumentException();
        return positions.stream().map(position -> shareAt(shares, position)).reduce(Fraction::add).orElseThrow();
    }

    private static String format(Fraction value, String unit, Integer places, RoundingMode rounding) {
        var decimal = new BigDecimal(value.numerator());
        var divisor = new BigDecimal(value.denominator());
        boolean approximate = false;
        BigDecimal rendered;
        if (places != null) {
            rendered = decimal.divide(divisor, places, rounding);
        } else {
            try {
                rendered = decimal.divide(divisor, DEFAULT_PLACES, RoundingMode.UNNECESSARY);
            } catch (ArithmeticException repeating) {
                rendered = decimal.divide(divisor, DEFAULT_PLACES, RoundingMode.HALF_UP);
                approximate = true;
            }
        }
        var formatter = new DecimalFormat("#,##0.##########", DecimalFormatSymbols.getInstance(Locale.US));
        if (places != null) formatter.setMinimumFractionDigits(Math.max(0, places));
        String gap = !unit.isEmpty() && unit.charAt(0) < 128 && Character.isLetter(unit.charAt(0)) ? " " : "";
        return (approximate ? "약 " : "") + formatter.format(rendered) + gap + unit;
    }

    private static Map<String, Object> object(Map<String, ?> properties) {
        return Map.of("type", "object", "additionalProperties", false, "properties", properties,
                "required", properties.keySet().stream().sorted().toList());
    }

    private static Map<String, Object> choice(String... values) {
        return Map.of("type", "string", "enum", List.of(values));
    }

    private record Calculation(List<Fraction> values, String work) {}
    private record Measure(String dimension, int factor, String label) {}
    private record PeriodCapacity(String repetitions) {}

    private record Fraction(BigInteger numerator, BigInteger denominator) implements Comparable<Fraction> {
        Fraction {
            if (denominator.signum() == 0) throw new ArithmeticException();
            var factor = numerator.gcd(denominator);
            if (denominator.signum() < 0) factor = factor.negate();
            numerator = numerator.divide(factor);
            denominator = denominator.divide(factor);
            if (numerator.bitLength() > 512 || denominator.bitLength() > 512) throw new ArithmeticException();
        }

        static Fraction decimal(String value) {
            if (value.length() > 31 || !DECIMAL.matcher(value).matches()) throw new IllegalArgumentException();
            var decimal = new BigDecimal(value);
            return new Fraction(decimal.unscaledValue(), BigInteger.TEN.pow(decimal.scale()));
        }

        Fraction add(Fraction rhs) {
            return new Fraction(numerator.multiply(rhs.denominator).add(rhs.numerator.multiply(denominator)), denominator.multiply(rhs.denominator));
        }

        Fraction subtract(Fraction rhs) { return add(rhs.negate()); }
        Fraction negate() { return new Fraction(numerator.negate(), denominator); }
        Fraction multiply(Fraction rhs) { return new Fraction(numerator.multiply(rhs.numerator), denominator.multiply(rhs.denominator)); }
        Fraction divide(Fraction rhs) { return new Fraction(numerator.multiply(rhs.denominator), denominator.multiply(rhs.numerator)); }
        Fraction remainder(Fraction rhs) { return subtract(rhs.multiply(divide(rhs).round(RoundingMode.DOWN))); }
        Fraction round(RoundingMode rounding) {
            var value = new BigDecimal(numerator).divide(new BigDecimal(denominator), 0, rounding).toBigIntegerExact();
            return new Fraction(value, BigInteger.ONE);
        }

        @Override public int compareTo(Fraction rhs) {
            return numerator.multiply(rhs.denominator).compareTo(rhs.numerator.multiply(denominator));
        }
    }

    private static final class Expression {
        private static final Fraction HUNDRED = Fraction.decimal("100");
        private final String text;
        private int cursor;

        Expression(String text) { this.text = text; }

        Fraction parse() {
            var value = sum();
            if (peek() != '\0') throw new IllegalArgumentException();
            return value;
        }

        private Fraction sum() {
            var value = product();
            for (char op; (op = peek()) == '+' || op == '-';) {
                cursor++;
                var rhs = product();
                value = op == '+' ? value.add(rhs) : value.subtract(rhs);
            }
            return value;
        }

        private Fraction product() {
            var value = term();
            for (char op; (op = peek()) == '*' || op == '/' || op == '%';) {
                cursor++;
                var rhs = term();
                value = switch (op) {
                    case '*' -> value.multiply(rhs);
                    case '/' -> value.divide(rhs);
                    default -> value.remainder(rhs);
                };
            }
            return value;
        }

        private Fraction term() {
            boolean negative = take('-');
            if (!negative) take('+');
            Fraction value;
            var rounding = takeRounding();
            if (rounding != null || take('(')) {
                value = sum();
                if (!take(')')) throw new IllegalArgumentException();
                if (rounding != null) value = value.round(rounding);
            } else {
                var number = DECIMAL.matcher(text).region(cursor, text.length());
                if (!number.lookingAt()) throw new IllegalArgumentException();
                value = Fraction.decimal(number.group());
                cursor = number.end();
            }
            if (peek() == '%') {
                int percent = cursor++;
                char next = peek();
                if (next == '(' || next >= '0' && next <= '9' || Character.isLetter(next)) cursor = percent;
                else value = value.divide(HUNDRED);
            }
            return negative ? value.negate() : value;
        }

        private RoundingMode takeRounding() {
            if (text.startsWith("floor(", cursor)) {
                cursor += 6;
                return RoundingMode.FLOOR;
            }
            if (text.startsWith("ceil(", cursor)) {
                cursor += 5;
                return RoundingMode.CEILING;
            }
            if (text.startsWith("round(", cursor)) {
                cursor += 6;
                return RoundingMode.HALF_UP;
            }
            return null;
        }

        private boolean take(char token) {
            if (peek() != token) return false;
            cursor++;
            return true;
        }

        private char peek() {
            while (cursor < text.length() && Character.isWhitespace(text.charAt(cursor))) cursor++;
            if (cursor == text.length()) return '\0';
            if (text.charAt(cursor) == '\0') throw new IllegalArgumentException();
            return text.charAt(cursor);
        }
    }
}
