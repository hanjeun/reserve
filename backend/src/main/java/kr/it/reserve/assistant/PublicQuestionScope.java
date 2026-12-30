package kr.it.reserve.assistant;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

final class PublicQuestionScope {
    private static final Pattern BOUNDARY = Pattern.compile("[?？!！;；。…\\r\\n]+|(?<!\\d)[.,，]|[.,，](?!\\d)|\\s*/\\s*");
    private static final Pattern END_MARKS = Pattern.compile("[?？!！.。…\\s]+$");
    private static final Pattern TRAILING_SEPARATOR = Pattern.compile("[,，/;；\\s]+$");
    private static final Pattern REQUEST = QuestionPatterns.compile("request");
    private static final Pattern LIST_REQUEST = Pattern.compile("각각|둘\\s*다|두\\s*(?:가지|질문|항목|개)");
    private static final Pattern JOIN = Pattern.compile("^(?:와|과|랑|이랑|하고|및|[,，/]|그리고)(?=\\s|[,，/]|$)");
    private static final Pattern CLAUSE_JOIN = Pattern.compile("(?:(?:와|과|하고|이?랑)\\s*)?(?:[,，]\\s*)?(?:(?:또|그리고|아울러)\\s*)?");
    private static final Pattern JOINED_QUESTION = Pattern.compile(
            "(?:어디(?:서|에|로)?|어느|어떤|누가|누구(?:에게|한테)?|언제|무엇을|뭘|어떻게|얼마(?:나)?|몇\\s*\\p{L}+)(?=\\s|$)"
                    + ".{0,80}(?:는지|인지|[가-힣](?:고|며))$");
    private static final Pattern KNOWN_CLAUSE = Pattern.compile(
            "(?:알고(?:\\s*있(?:고|으며))?|아는지|(?:들었|봤|보았|확인했|이해했|알았)(?:고|으며))$");
    private static final Pattern PREMISE = QuestionPatterns.compile("premise");
    private static final Pattern CONDITIONAL = Pattern.compile("(?:면|아도|어도|여도|라도|해도|돼도)\\s*$");
    private static final Pattern QUANTITY = Pattern.compile(
            "며칠|몇\\s*(포인트|개월|시간|단계|기가|메가|MB|GB|초|분|일|주|달|번|회|팀|명|장|줄|건|개|점|위|원)", Pattern.CASE_INSENSITIVE);
    private static final Pattern PRICE = Pattern.compile("(?:금액|가격|요금|비용|수수료|운송료|통화료).{0,20}얼마");
    private static final Pattern FREE = Pattern.compile("무료|무상|요금이 없|비용이 없|수수료가 없");
    private static final Pattern KNOWN_QUANTITY = Pattern.compile("\\s*(?:인지는?|인지를|고는)?\\s*(?:이미\\s*|잘\\s*)?(?:알고|알아요|확인했|들었|봤)");

    private PublicQuestionScope() {}

    static boolean onlyCondition(String text) {
        return !REQUEST.matcher(text).find() && (premise(text) || CONDITIONAL.matcher(END_MARKS.matcher(text).replaceFirst("")).find());
    }

    static String quotedPart(String question, String proposed) {
        String part = proposed.strip();
        if (part.isEmpty()) return null;
        if (question.contains(part)) return part;
        // 조사가 달라져도 마지막 의문 구절이 유일하게 일치하면 사용자 원문에서 인용한다.
        var ending = Pattern.compile("\\s+").matcher(part);
        while (ending.find()) {
            String suffix = part.substring(ending.end());
            if (suffix.length() < Math.max(9, part.length() / 3)) break;
            if (locate(question, suffix) != null) return END_MARKS.matcher(suffix).replaceFirst("");
        }
        return null;
    }

    static boolean requestsBoth(String question, String answered, String missing) {
        String anchored = quotedPart(question, answered);
        var first = anchored == null ? null : locate(question, anchored);
        var second = locate(question, missing);
        if (first == null || second == null) return false;
        if (first.start() > second.start()) {
            var swap = first;
            first = second;
            second = swap;
        }
        if (first.end() > second.start()) return false;
        var firstClause = questionClause(question, first);
        var secondClause = questionClause(question, second);
        boolean sameClause = firstClause.equals(secondClause);
        if (!sameClause && requestedClause(question, secondClause)
                && (requestedClause(question, firstClause) || linkedQuestion(clauseText(question, firstClause)))) return true;
        // 한 문장에 나열된 병렬 항목에도 각각의 인용 범위가 있어야 한다.
        String between = question.substring(first.end(), second.start()).strip();
        String combined = question.substring(firstClause.start(), secondClause.end());
        String firstText = question.substring(first.start(), first.end());
        boolean attachedJoin = CLAUSE_JOIN.matcher(between).matches()
                && (linkedQuestion(firstText) || REQUEST.matcher(firstText).find())
                && REQUEST.matcher(question.substring(second.start(), secondClause.end())).find();
        return (attachedJoin || JOIN.matcher(between).find() && !BOUNDARY.matcher(between).find())
                && !premise(answered) && !premise(missing)
                && (attachedJoin || LIST_REQUEST.matcher(combined).find() || sameClause)
                && REQUEST.matcher(combined).find();
    }

    static boolean supportsQuantity(String requested, String source) {
        var quantities = QUANTITY.matcher(requested);
        while (quantities.find()) {
            String unit = quantities.group(1) == null ? "일" : quantities.group(1).toLowerCase(Locale.ROOT);
            if (isRequested(requested, quantities) && !containsQuantity(source, unit)) return false;
        }
        var price = PRICE.matcher(requested);
        while (price.find()) {
            if (isRequested(requested, price) && !containsQuantity(source, "원") && !FREE.matcher(source).find()) return false;
        }
        return true;
    }

    private static boolean isRequested(String question, Matcher quantity) {
        var section = clause(question, new Span(quantity.start(), quantity.end()));
        if (KNOWN_QUANTITY.matcher(question).region(quantity.end(), section.end()).lookingAt()) return false;
        return section.start() == 0 && section.end() == question.length() || requestedClause(question, section);
    }

    private static boolean containsQuantity(String source, String unit) {
        String forms = switch (unit) {
            case "번", "회" -> "번|회|차례";
            case "개월", "달" -> "개월|달";
            case "포인트", "점" -> "포인트|점";
            case "mb", "메가" -> "MB|메가";
            case "gb", "기가" -> "GB|기가";
            case "원" -> "(?:만\\s*)?원";
            default -> unit;
        };
        return Pattern.compile("(?:\\d[\\d,.]*|한|두|세|네|여섯|열|첫)\\s*(?:" + forms + ")", Pattern.CASE_INSENSITIVE)
                .matcher(source).find();
    }

    private static Span locate(String question, String part) {
        String content = END_MARKS.matcher(part.strip()).replaceFirst("");
        if (content.isEmpty()) return null;
        int index = question.indexOf(content);
        if (index < 0 || question.indexOf(content, index + content.length()) >= 0) return null;
        return new Span(index, index + content.length());
    }

    private static boolean requestedClause(String question, Span clause) {
        String text = clauseText(question, clause);
        return !premise(text) && REQUEST.matcher(text).find();
    }

    private static String clauseText(String question, Span clause) {
        return TRAILING_SEPARATOR.matcher(question.substring(clause.start(), clause.end())).replaceFirst("").strip();
    }

    private static boolean linkedQuestion(String text) {
        return !premise(text) && !KNOWN_CLAUSE.matcher(text).find() && JOINED_QUESTION.matcher(text).find();
    }

    private static Span clause(String question, Span part) {
        var cuts = BOUNDARY.matcher(question);
        int start = 0;
        while (cuts.find()) {
            if (cuts.end() <= part.start()) start = cuts.end();
            if (cuts.start() >= part.end()) return new Span(start, cuts.end());
        }
        return new Span(start, question.length());
    }

    private static Span questionClause(String question, Span quoted) {
        var inside = BOUNDARY.matcher(question).region(quoted.start(), quoted.end());
        while (inside.find()) {
            if ("?".equals(inside.group()) || "？".equals(inside.group())) {
                var first = clause(question, new Span(quoted.start(), inside.start()));
                if (requestedClause(question, first)) return first;
            }
        }
        return clause(question, quoted);
    }

    private static boolean premise(String text) {
        return PREMISE.matcher(END_MARKS.matcher(text.strip()).replaceFirst("")).find();
    }

    private record Span(int start, int end) {}
}
