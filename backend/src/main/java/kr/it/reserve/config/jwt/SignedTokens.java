package kr.it.reserve.config.jwt;

import com.fasterxml.jackson.databind.ObjectWriter;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.nimbusds.jose.JOSEException;
import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.JWSObject;
import com.nimbusds.jose.Payload;
import com.nimbusds.jose.crypto.MACSigner;
import com.nimbusds.jose.crypto.MACVerifier;
import com.nimbusds.jose.util.Base64URL;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import org.springframework.security.oauth2.jwt.JwtException;

import javax.crypto.SecretKey;
import java.io.IOException;
import java.text.ParseException;
import java.time.Instant;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Function;
import java.util.function.Supplier;

/** 서명 토큰만 처리한다. 발급할 때 정한 알고리즘과 키를 검증에도 사용한다. */
public final class SignedTokens {
    private static final ObjectWriter JSON = JsonMapper.builder().build().writer();
    private final Function<String, SecretKey> keys;
    private final String issuer;
    private final Supplier<Instant> now;

    SignedTokens(Function<String, SecretKey> keys, String issuer, Supplier<Instant> now) {
        this.keys = keys;
        this.issuer = issuer;
        this.now = now;
    }

    String issue(Map<String, Object> claims, String keyId) {
        // 갱신 유예 중에는 이전 서버가 저장한 해시와 일치하도록 JSON 순서까지 보존한다.
        var header = new LinkedHashMap<String, String>();
        header.put("typ", "JWT");
        if (keyId != null) header.put("kid", keyId);
        header.put("alg", JWSAlgorithm.HS512.getName());
        return sign(header, claims, keys.apply(keyId));
    }

    public static String issueQr(Map<String, Object> claims, SecretKey key) {
        return sign(Map.of("alg", JWSAlgorithm.HS256.getName()), claims, key);
    }

    private static String sign(Map<String, String> header, Map<String, Object> claims, SecretKey key) {
        try {
            JWSHeader protectedHeader = JWSHeader.parse(Base64URL.encode(JSON.writeValueAsBytes(header)));
            JWSObject token = new JWSObject(protectedHeader, new Payload(JSON.writeValueAsBytes(claims)));
            token.sign(new MACSigner(key));
            return token.serialize();
        } catch (IOException | ParseException | JOSEException failure) {
            throw new JwtException("Token signing failed");
        }
    }

    public JWTClaimsSet parseSignedClaims(String token) {
        var signed = parse(token);
        if (!JWSAlgorithm.HS512.equals(signed.getHeader().getAlgorithm())) throw invalid();
        var claims = verified(signed, keys.apply(signed.getHeader().getKeyID()));
        // 만료된 토큰도 발급자를 확인해야 갱신 이력을 조회할 수 있다.
        if (issuer == null || !issuer.equals(claims.getIssuer())) throw invalid();
        return checkTime(claims, now.get());
    }

    public static JWTClaimsSet parseQr(String token, SecretKey key, Instant now) {
        var signed = parse(token);
        JWSAlgorithm algorithm = signed.getHeader().getAlgorithm();
        boolean compact = JWSAlgorithm.HS256.equals(algorithm);
        // 긴 형식의 예약 QR은 전용 키 길이에 맞춰 서명하던 발급분도 읽는다.
        if (!compact) {
            int bytes = key.getEncoded().length;
            if (bytes < 48 || !(bytes >= 64 ? JWSAlgorithm.HS512 : JWSAlgorithm.HS384).equals(algorithm)) throw invalid();
        }
        var claims = verified(signed, key);
        if (!compact && !"qr-checkin".equals(claims.getClaim("purpose"))) throw invalid();
        return checkTime(claims, now);
    }

    private static SignedJWT parse(String token) {
        if (token == null || token.length() > 8192) throw invalid();
        try {
            SignedJWT signed = SignedJWT.parse(token);
            JWSHeader header = signed.getHeader();
            if (!header.isBase64URLEncodePayload() || header.getIncludedParams().contains("zip")
                    || header.getCriticalParams() != null && !header.getCriticalParams().isEmpty()) throw invalid();
            return signed;
        } catch (ParseException | IllegalArgumentException failure) {
            throw invalid();
        }
    }

    private static JWTClaimsSet verified(SignedJWT token, SecretKey key) {
        try {
            if (!token.verify(new MACVerifier(key))) throw invalid();
            return token.getJWTClaimsSet();
        } catch (ParseException | JOSEException | IllegalArgumentException failure) {
            throw invalid();
        }
    }

    private static JWTClaimsSet checkTime(JWTClaimsSet claims, Instant now) {
        Date end = claims.getExpirationTime();
        Date start = claims.getNotBeforeTime();
        if (end == null || start != null && start.toInstant().isAfter(now)) throw invalid();
        if (!end.toInstant().isAfter(now)) throw new Expired(claims);
        return claims;
    }

    public static String text(JWTClaimsSet claims, String name) {
        Object value = claims.getClaim(name);
        if (value == null || value instanceof String) return (String) value;
        throw invalid();
    }

    public static Long integer(JWTClaimsSet claims, String name) {
        Object value = claims.getClaim(name);
        if (value == null) return null;
        if (value instanceof Integer || value instanceof Long) return ((Number) value).longValue();
        throw invalid();
    }

    public static final class Expired extends JwtException {
        private final transient JWTClaimsSet claims;

        public Expired(JWTClaimsSet claims) {
            super("Expired token");
            this.claims = claims;
        }

        JWTClaimsSet claims() { return claims; }
    }

    private static JwtException invalid() { return new JwtException("Invalid signed token"); }
}
