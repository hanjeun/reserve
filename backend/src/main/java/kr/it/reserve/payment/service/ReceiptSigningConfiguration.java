package kr.it.reserve.payment.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.io.Resource;

import javax.net.ssl.HttpsURLConnection;
import java.io.IOException;
import java.net.URI;
import java.security.KeyStore;
import java.security.cert.CertificateFactory;
import java.security.cert.X509Certificate;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Clock;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

@Configuration(proxyBeanMethods = false)
@ConditionalOnProperty(name = "reserve.receipt-signing.enabled", havingValue = "true")
class ReceiptSigningConfiguration {
    private static final int MAX_TIMESTAMP_BYTES = 64 * 1024;

    @Bean
    ReceiptPadesSigner receiptPadesSigner(
            @Value("${reserve.receipt-signing.key-store}") Resource keyStore,
            @Value("${reserve.receipt-signing.key-store-password}") String keyStorePassword,
            @Value("${reserve.receipt-signing.key-alias}") String alias,
            @Value("${reserve.receipt-signing.tsa-url}") URI tsaUrl,
            @Value("${reserve.receipt-signing.tsa-certificate}") Resource tsaCertificate) throws Exception {
        if (!"https".equalsIgnoreCase(tsaUrl.getScheme()) || tsaUrl.getHost() == null
                || tsaUrl.getRawUserInfo() != null || tsaUrl.getRawFragment() != null) {
            throw new IllegalArgumentException("Receipt timestamp authority requires an HTTPS URL");
        }
        var store = KeyStore.getInstance("PKCS12");
        var chain = new ArrayList<X509Certificate>();
        RSAPrivateKey key;
        char[] password = keyStorePassword.toCharArray();
        try (var input = java.nio.file.Files.newInputStream(keyStore.getFile().toPath())) {
            store.load(input, password);
            if (!(store.getKey(alias, password) instanceof RSAPrivateKey rsa) || rsa.getModulus().bitLength() < 2048) {
                throw new IllegalArgumentException("Receipt signing requires an RSA key of at least 2048 bits");
            }
            key = rsa;
            var certificates = store.getCertificateChain(alias);
            if (certificates == null || certificates.length < 2) {
                throw new IllegalArgumentException("Receipt signing requires the certificate chain");
            }
            for (var certificate : certificates) {
                var x509 = (X509Certificate) certificate;
                x509.checkValidity();
                chain.add(x509);
            }
        } finally {
            Arrays.fill(password, '\0');
        }
        var signerCertificate = chain.getFirst();
        var usage = signerCertificate.getKeyUsage();
        if (signerCertificate.getBasicConstraints() >= 0 || usage == null || !usage[0] && !usage[1]
                || !(signerCertificate.getPublicKey() instanceof RSAPublicKey publicKey)
                || !publicKey.getModulus().equals(key.getModulus())) {
            throw new IllegalArgumentException("Receipt signing certificate does not match the signing key and purpose");
        }
        for (int i = 1; i < chain.size(); i++) {
            var issuer = chain.get(i);
            var subject = chain.get(i - 1);
            if (issuer.getBasicConstraints() < 0 || !subject.getIssuerX500Principal().equals(issuer.getSubjectX500Principal())) {
                throw new IllegalArgumentException("Invalid receipt signing certificate chain");
            }
            subject.verify(issuer.getPublicKey());
        }
        try (var input = java.nio.file.Files.newInputStream(tsaCertificate.getFile().toPath())) {
            var pinned = (X509Certificate) CertificateFactory.getInstance("X.509").generateCertificate(input);
            pinned.checkValidity();
            String extendedUsage = "2.5.29.37";
            var critical = pinned.getCriticalExtensionOIDs();
            if (critical == null || !critical.contains(extendedUsage)
                    || !List.of("1.3.6.1.5.5.7.3.8").equals(pinned.getExtendedKeyUsage())) {
                throw new IllegalArgumentException("Receipt timestamp certificate requires critical timeStamping usage");
            }
            return new ReceiptPadesSigner(key, chain, pinned, request -> exchange(tsaUrl, request), Clock.systemUTC());
        }
    }

    private static byte[] exchange(URI url, byte[] request) throws IOException {
        var connection = (HttpsURLConnection) url.toURL().openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout(4000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/timestamp-query");
            connection.setRequestProperty("Accept", "application/timestamp-reply");
            connection.setFixedLengthStreamingMode(request.length);
            connection.setDoOutput(true);
            try (var output = connection.getOutputStream()) {
                output.write(request);
            }
            String type = connection.getContentType();
            if (connection.getResponseCode() != 200 || type == null
                    || !"application/timestamp-reply".equalsIgnoreCase(type.split(";", 2)[0].strip())) {
                throw new IOException("Receipt timestamp authority rejected the request");
            }
            try (var input = connection.getInputStream()) {
                byte[] response = input.readNBytes(MAX_TIMESTAMP_BYTES + 1);
                if (response.length > MAX_TIMESTAMP_BYTES) throw new IOException("Receipt timestamp response is too large");
                return response;
            }
        } finally {
            connection.disconnect();
        }
    }
}
