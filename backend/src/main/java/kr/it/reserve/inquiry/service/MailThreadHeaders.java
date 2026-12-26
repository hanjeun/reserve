package kr.it.reserve.inquiry.service;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

final class MailThreadHeaders {
    static final int MAX_IDS = 16;
    private static final Pattern MESSAGE_ID = Pattern.compile("<[\\p{Graph}&&[^<>@]]{1,251}@[\\p{Graph}&&[^<>@]]{1,251}>");

    private MailThreadHeaders() {}

    static String validId(String value) {
        if (value == null) return null;
        String id = value.strip();
        return id.length() <= 255 && MESSAGE_ID.matcher(id).matches() ? id : null;
    }

    static List<String> parents(JsonNode headers) {
        List<String> ids = new ArrayList<>();
        append(ids, header(headers, "References"));
        append(ids, header(headers, "In-Reply-To"));
        return ids;
    }

    static String header(JsonNode headers, String name) {
        for (var entry : headers.properties()) {
            if (name.equalsIgnoreCase(entry.getKey())) return entry.getValue().asText("");
        }
        return "";
    }

    static String references(String prior, String parentId) {
        List<String> ids = new ArrayList<>();
        if (prior != null) append(ids, prior);
        if (validId(parentId) != null) append(ids, parentId);
        while (String.join(" ", ids).length() > 900) ids.remove(1);
        return ids.isEmpty() ? null : String.join(" ", ids);
    }

    // 루트와 가장 가까운 부모를 보존하고 헤더의 일반 텍스트는 발송하지 않는다.
    private static void append(List<String> ids, String value) {
        if (value.length() > 16_384) return;
        var matcher = MESSAGE_ID.matcher(value);
        while (matcher.find()) {
            String id = matcher.group();
            if (id.length() > 255) continue;
            ids.remove(id);
            ids.add(id);
            if (ids.size() > MAX_IDS) ids.remove(1);
        }
    }
}
