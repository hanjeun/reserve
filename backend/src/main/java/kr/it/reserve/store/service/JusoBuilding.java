package kr.it.reserve.store.service;

import com.fasterxml.jackson.databind.JsonNode;

/** 주소 검색과 좌표 응답이 같은 건물을 가리키는지 확인하는 서버 내부 식별자. */
record JusoBuilding(String admCd, String rnMgtSn, String udrtYn, String buldMnnm, String buldSlno, String bdMgtSn) {
    static JusoBuilding from(JsonNode row) {
        return new JusoBuilding(row.path("admCd").asText(""), row.path("rnMgtSn").asText(""),
                row.path("udrtYn").asText(""), row.path("buldMnnm").asText(""),
                row.path("buldSlno").asText(""), row.path("bdMgtSn").asText(""));
    }

    boolean valid() {
        return admCd.matches("[0-9]{10}") && rnMgtSn.matches("[0-9]{12}") && udrtYn.matches("[01]")
                && buldMnnm.matches("[1-9][0-9]{0,4}") && buldSlno.matches("[0-9]{1,5}")
                && bdMgtSn.matches("[0-9]{25}");
    }

    @Override public String toString() { return "JusoBuilding[redacted]"; }
}
