package kr.it.reserve.store.service;

import com.fasterxml.jackson.databind.JsonNode;

/** 좌표 원본은 보관하지 않고 국내 서버에서 정렬에 쓸 1m 격자만 유지한다. */
final class JusoDistanceCell {
    private final int east;
    private final int north;

    private JusoDistanceCell(double eastMetres, double northMetres) {
        east = (int) Math.round(eastMetres);
        north = (int) Math.round(northMetres);
    }

    static JusoDistanceCell fromResponse(JsonNode result, JusoBuilding expected) {
        JsonNode common = result.path("common");
        JsonNode rows = result.path("juso");
        if (!"0".equals(common.path("errorCode").asText()) || !"1".equals(common.path("totalCount").asText())
                || !rows.isArray() || rows.size() != 1) return null;
        JsonNode row = rows.get(0);
        if (!expected.valid() || !expected.equals(JusoBuilding.from(row))) return null;
        String x = row.path("entX").asText("");
        String y = row.path("entY").asText("");
        if (!x.matches("[0-9]{6,7}(\\.[0-9]{1,12})?") || !y.matches("[0-9]{7}(\\.[0-9]{1,12})?")) return null;
        double easting = Double.parseDouble(x);
        double northing = Double.parseDouble(y);
        // 위경도나 축이 뒤바뀐 응답을 사용하지 않는다.
        if (easting < 600_000 || easting > 1_400_000 || northing < 1_300_000 || northing > 2_100_000) return null;
        return new JusoDistanceCell(easting, northing);
    }

    double kilometresFrom(Visitor visitor) {
        // 방문자까지 격자에 맞추면 경계에서 한 칸씩 순서가 튄다. 가게만 중심점으로 근사한다.
        double dx = east - visitor.eastMetres;
        double dy = north - visitor.northMetres;
        return Math.hypot(dx, dy) / 1_000;
    }

    static final class Visitor {
        private final double eastMetres;
        private final double northMetres;

        private Visitor(double eastMetres, double northMetres) {
            this.eastMetres = eastMetres;
            this.northMetres = northMetres;
        }
    }

    // EPSG:5179 (GRS80), Krüger 정방향 3차식. 방문자 위치는 요청 안에서만 사용한다.
    private static final double F = 1 / 298.257222101;
    private static final double E = Math.sqrt(F * (2 - F));
    private static final double N = F / (2 - F);
    private static final double SCALE = 0.9996 * 6378137 / (1 + N) * (1 + N * N / 4);
    private static final double[] ALPHA = {
            N * (0.5 - N * (2.0 / 3 - N * 5.0 / 16)),
            N * N * (13.0 / 48 - N * 3.0 / 5),
            N * N * N * 61.0 / 240
    };
    private static final double ORIGIN = northing(Math.atan(conformalTangent(38)), 0);

    static Visitor visitor(double latitude, double longitude) {
        if (!(latitude >= 32 && latitude <= 39 && longitude >= 123 && longitude <= 133)) return null;
        double lambda = Math.toRadians(longitude - 127.5);
        double t = conformalTangent(latitude);
        double xi = Math.atan2(t, Math.cos(lambda));
        double eta = atanh(Math.sin(lambda) / Math.hypot(1, t));
        double x = eta;
        for (int j = 1; j <= ALPHA.length; j++) {
            x += ALPHA[j - 1] * Math.cos(2 * j * xi) * Math.sinh(2 * j * eta);
        }
        return new Visitor(1_000_000 + SCALE * x, 2_000_000 + SCALE * (northing(xi, eta) - ORIGIN));
    }

    private static double northing(double xi, double eta) {
        double y = xi;
        for (int j = 1; j <= ALPHA.length; j++) {
            y += ALPHA[j - 1] * Math.sin(2 * j * xi) * Math.cosh(2 * j * eta);
        }
        return y;
    }

    private static double conformalTangent(double latitude) {
        double sin = Math.sin(Math.toRadians(latitude));
        return Math.sinh(atanh(sin) - E * atanh(E * sin));
    }

    private static double atanh(double value) {
        return 0.5 * Math.log((1 + value) / (1 - value));
    }
}
