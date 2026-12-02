package kr.it.reserve.payment.service;

import com.google.zxing.BinaryBitmap;
import com.google.zxing.RGBLuminanceSource;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import kr.it.reserve.config.SiteUrls;
import kr.it.reserve.payment.dto.ReservationPaymentReceipt;
import kr.it.reserve.payment.entity.Payment.PaymentStatus;
import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.graphics.image.PDImageXObject;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.bouncycastle.asn1.ASN1InputStream;
import org.bouncycastle.asn1.ASN1ObjectIdentifier;
import org.bouncycastle.asn1.cms.CMSAttributes;
import org.bouncycastle.asn1.cms.ContentInfo;
import org.bouncycastle.asn1.nist.NISTObjectIdentifiers;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.asn1.x500.X500Name;
import org.bouncycastle.asn1.x509.AlgorithmIdentifier;
import org.bouncycastle.asn1.x509.BasicConstraints;
import org.bouncycastle.asn1.x509.ExtendedKeyUsage;
import org.bouncycastle.asn1.x509.Extension;
import org.bouncycastle.asn1.x509.KeyPurposeId;
import org.bouncycastle.asn1.x509.KeyUsage;
import org.bouncycastle.cert.jcajce.JcaCertStore;
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter;
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder;
import org.bouncycastle.cms.CMSException;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.jcajce.JcaSignerInfoGeneratorBuilder;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;
import org.bouncycastle.tsp.TSPAlgorithms;
import org.bouncycastle.tsp.TimeStampRequest;
import org.bouncycastle.tsp.TimeStampResponseGenerator;
import org.bouncycastle.tsp.TimeStampToken;
import org.bouncycastle.tsp.TimeStampTokenGenerator;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.MockMvc;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.net.URI;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Date;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {
        "reserve.receipt-verification.enabled=true",
        "spring.datasource.url=jdbc:h2:mem:receipt-verification;MODE=MySQL",
        "spring.sql.init.schema-locations=classpath:db/manual/reservation-receipt-issue.sql"
})
@AutoConfigureMockMvc
@Import(ReservationReceiptSigningTest.SigningFixture.class)
class ReservationReceiptSigningTest {
    private static final Instant NOW = Instant.parse("2026-11-28T01:00:00Z");
    private static final Clock CLOCK = Clock.fixed(NOW, ZoneOffset.UTC);
    private static final String VERIFY = "/api/v1/payment/receipt/verify/";
    private static final ReservationPaymentReceipt RECEIPT = new ReservationPaymentReceipt(
            "ORD-SIGNING-FIXTURE", "R-20261128-DEMO", "합성 가게", NOW.atOffset(ZoneOffset.UTC).toLocalDate(),
            java.time.LocalTime.of(17, 30), LocalDateTime.ofInstant(NOW, ZoneOffset.UTC),
            PaymentStatus.PARTIAL_REFUNDED, 10_000, 3_000, "PaymentMethodCard", "TEST");

    @Autowired ReservationReceiptDocuments documents;
    @Autowired Certificates certificates;
    @Autowired MockMvc mvc;

    @Test void receiptQrUsesTheLocalPreviewOrTheConfiguredProductionApp() {
        var local = new SiteUrls("local", "", "https://app.reserve.it.kr", "https://reserve.it.kr");
        var production = new SiteUrls("prod", "https://reserve.it.kr", "https://app.reserve.it.kr", "https://reserve.it.kr");
        assertThat(local.getReceiptVerificationOrigin()).isEqualTo("http://localhost:5173");
        assertThat(production.getReceiptVerificationOrigin()).isEqualTo("https://app.reserve.it.kr");
    }

    @Test
    void signsTheEntirePdfWithATimestampAndLinksThePrintedQrToThePublicIssuanceSnapshot() throws Exception {
        byte[] pdf = documents.download(RECEIPT);
        String publicPath;
        try (var document = Loader.loadPDF(pdf)) {
            assertThat(document.getNumberOfPages()).isEqualTo(1);
            var signature = document.getLastSignatureDictionary();
            assertThat(signature.getSubFilter()).isEqualTo(PDSignature.SUBFILTER_ETSI_CADES_DETACHED.getName());
            int[] range = signature.getByteRange();
            assertThat(range[0]).isZero();
            assertThat(range[2] + range[3]).isEqualTo(pdf.length);

            var signer = cms(signature, pdf).getSignerInfos().getSigners().iterator().next();
            assertThat(signer.verify(new JcaSimpleSignerInfoVerifierBuilder().build(certificates.signer()))).isTrue();
            assertThat(signer.getSignedAttributes().get(PKCSObjectIdentifiers.id_aa_signingCertificateV2)).isNotNull();
            assertThat(signer.getSignedAttributes().get(CMSAttributes.signingTime)).isNull();
            var timestamp = signer.getUnsignedAttributes().get(PKCSObjectIdentifiers.id_aa_signatureTimeStampToken);
            var token = new TimeStampToken(ContentInfo.getInstance(timestamp.getAttrValues().getObjectAt(0)));
            token.validate(new JcaSimpleSignerInfoVerifierBuilder().build(certificates.tsa()));
            assertThat(token.getTimeStampInfo().getMessageImprintDigest())
                    .isEqualTo(MessageDigest.getInstance("SHA-256").digest(signer.getSignature()));
            assertThat(token.getTimeStampInfo().getGenTime()).isEqualTo(Date.from(NOW));

            byte[] altered = pdf.clone();
            altered[7] ^= 1;
            assertThatThrownBy(() -> cms(signature, altered).getSignerInfos().getSigners().iterator().next()
                    .verify(new JcaSimpleSignerInfoVerifierBuilder().build(certificates.signer())))
                    .isInstanceOf(CMSException.class);

            var images = document.getPage(0).getResources();
            String decoded = null;
            for (var name : images.getXObjectNames()) {
                if (images.getXObject(name) instanceof PDImageXObject xObject && xObject.getWidth() == 256) {
                    var image = xObject.getImage();
                    int size = image.getWidth();
                    var luminance = new RGBLuminanceSource(size, size, image.getRGB(0, 0, size, size, null, 0, size));
                    decoded = new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(luminance))).getText();
                }
            }
            assertThat(decoded).startsWith("https://reserve.it.kr" + VERIFY);
            publicPath = URI.create(decoded).getPath();
            assertThat(new org.apache.pdfbox.text.PDFTextStripper().getText(document))
                    .contains(publicPath.substring(VERIFY.length()), "발급 내역 확인", "테스트 결제");
        }
        mvc.perform(get(publicPath)).andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("text/html"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Robots-Tag", "noindex, nofollow"))
                .andExpect(content().string(containsString("부분 환불 완료")))
                .andExpect(content().string(containsString("3,000원")))
                .andExpect(content().string(containsString("테스트 결제")))
                .andExpect(content().string(not(containsString(RECEIPT.reservationCode()))))
                .andExpect(content().string(not(containsString(RECEIPT.merchantUid()))));
        mvc.perform(get(VERIFY + UUID.randomUUID())).andExpect(status().isNotFound());
        mvc.perform(post(publicPath)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/payment/receipt/pdf").param("merchantUid", RECEIPT.merchantUid()))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void refusesATimestampSignedByAnUnapprovedCertificate() throws Exception {
        var signer = new ReceiptPadesSigner(certificates.memberKey().getPrivate(),
                List.of(certificates.signer(), certificates.root()), certificates.signer(), certificates::timestamp, CLOCK);
        byte[] pdf = ReservationReceiptPdf.render(RECEIPT);
        assertThatThrownBy(() -> signer.sign(pdf)).isInstanceOf(IOException.class);
    }

    private static CMSSignedData cms(PDSignature signature, byte[] pdf) throws Exception {
        var contents = new ByteArrayInputStream(signature.getContents(pdf));
        try (var input = new ASN1InputStream(contents)) {
            var cms = ContentInfo.getInstance(input.readObject());
            // PDFBox는 Contents의 남은 예약 공간을 0으로 채운다.
            assertThat(contents.readAllBytes()).containsOnly((byte) 0);
            return new CMSSignedData(new CMSProcessableByteArray(signature.getSignedContent(pdf)), cms);
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class SigningFixture {
        @Bean
        Certificates receiptTestCertificates() throws Exception {
            var keys = KeyPairGenerator.getInstance("RSA");
            keys.initialize(2048);
            var rootKey = keys.generateKeyPair();
            var memberKey = keys.generateKeyPair();
            var tsaKey = keys.generateKeyPair();
            var root = certificate(rootKey, rootKey, "Test CA", "Test CA", 1, false);
            var signer = certificate(memberKey, rootKey, "Test receipt issuer", "Test CA", 2, false);
            var tsa = certificate(tsaKey, rootKey, "Test timestamp", "Test CA", 3, true);
            return new Certificates(memberKey, tsaKey, root, signer, tsa);
        }

        @Bean
        ReceiptPadesSigner testReceiptSigner(Certificates certificates) throws Exception {
            return new ReceiptPadesSigner(certificates.memberKey().getPrivate(), List.of(certificates.signer(), certificates.root()),
                    certificates.tsa(), certificates::timestamp, CLOCK);
        }

        private static X509Certificate certificate(KeyPair key, KeyPair issuerKey, String name, String issuer,
                                                   int serial, boolean timestamp) throws Exception {
            boolean root = name.equals(issuer);
            var builder = new JcaX509v3CertificateBuilder(new X500Name("CN=" + issuer), BigInteger.valueOf(serial),
                    Date.from(NOW.minusSeconds(86400)), Date.from(NOW.plusSeconds(86400)), new X500Name("CN=" + name), key.getPublic());
            builder.addExtension(Extension.basicConstraints, true, new BasicConstraints(root));
            builder.addExtension(Extension.keyUsage, true, new KeyUsage(root ? KeyUsage.keyCertSign : KeyUsage.digitalSignature));
            if (timestamp) builder.addExtension(Extension.extendedKeyUsage, true, new ExtendedKeyUsage(KeyPurposeId.id_kp_timeStamping));
            return new JcaX509CertificateConverter().getCertificate(
                    builder.build(new JcaContentSignerBuilder("SHA256withRSA").build(issuerKey.getPrivate())));
        }
    }

    record Certificates(KeyPair memberKey, KeyPair tsaKey, X509Certificate root, X509Certificate signer, X509Certificate tsa) {
        byte[] timestamp(byte[] encodedRequest) throws IOException {
            try {
                var digests = new JcaDigestCalculatorProviderBuilder().build();
                var tsaInfo = new JcaSignerInfoGeneratorBuilder(digests)
                        .build(new JcaContentSignerBuilder("SHA256withRSA").build(tsaKey.getPrivate()), tsa);
                var generator = new TimeStampTokenGenerator(tsaInfo, digests.get(new AlgorithmIdentifier(NISTObjectIdentifiers.id_sha256)),
                        new ASN1ObjectIdentifier("1.2.3.4.5.6"));
                generator.addCertificates(new JcaCertStore(List.of(tsa, root)));
                return new TimeStampResponseGenerator(generator, TSPAlgorithms.ALLOWED)
                        .generateGrantedResponse(new TimeStampRequest(encodedRequest), BigInteger.ONE, Date.from(NOW)).getEncoded();
            } catch (Exception e) {
                throw new IOException(e);
            }
        }
    }
}
