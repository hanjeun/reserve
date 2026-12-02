package kr.it.reserve.payment.service;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.PDSignature;
import org.apache.pdfbox.pdmodel.interactive.digitalsignature.SignatureOptions;
import org.bouncycastle.asn1.ASN1Encoding;
import org.bouncycastle.asn1.DERSet;
import org.bouncycastle.asn1.cms.Attribute;
import org.bouncycastle.asn1.cms.AttributeTable;
import org.bouncycastle.asn1.cms.CMSAttributes;
import org.bouncycastle.asn1.ess.ESSCertIDv2;
import org.bouncycastle.asn1.ess.SigningCertificateV2;
import org.bouncycastle.asn1.pkcs.PKCSObjectIdentifiers;
import org.bouncycastle.cert.jcajce.JcaCertStore;
import org.bouncycastle.cert.jcajce.JcaX509CertificateHolder;
import org.bouncycastle.cms.CMSProcessableByteArray;
import org.bouncycastle.cms.CMSSignedData;
import org.bouncycastle.cms.CMSSignedDataGenerator;
import org.bouncycastle.cms.DefaultSignedAttributeTableGenerator;
import org.bouncycastle.cms.SignerInformation;
import org.bouncycastle.cms.SignerInformationStore;
import org.bouncycastle.cms.jcajce.JcaSignerInfoGeneratorBuilder;
import org.bouncycastle.cms.jcajce.JcaSimpleSignerInfoVerifierBuilder;
import org.bouncycastle.jce.provider.BouncyCastleProvider;
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder;
import org.bouncycastle.operator.jcajce.JcaDigestCalculatorProviderBuilder;
import org.bouncycastle.tsp.TSPAlgorithms;
import org.bouncycastle.tsp.TimeStampRequestGenerator;
import org.bouncycastle.tsp.TimeStampResponse;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigInteger;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.SecureRandom;
import java.security.cert.CertificateEncodingException;
import java.security.cert.X509Certificate;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.GregorianCalendar;
import java.util.Date;
import java.util.List;

final class ReceiptPadesSigner {
    private static final int SIGNATURE_BYTES = 32 * 1024;
    private static final Duration TIMESTAMP_TOLERANCE = Duration.ofMinutes(5);
    private static final BouncyCastleProvider BC = new BouncyCastleProvider();

    @FunctionalInterface
    interface TimestampAuthority {
        byte[] exchange(byte[] request) throws IOException;
    }

    private final PrivateKey key;
    private final List<X509Certificate> chain;
    private final JcaX509CertificateHolder tsaCertificate;
    private final TimestampAuthority tsa;
    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    ReceiptPadesSigner(PrivateKey key, List<X509Certificate> chain, X509Certificate tsaCertificate,
                       TimestampAuthority tsa, Clock clock) throws CertificateEncodingException {
        this.key = key;
        this.chain = List.copyOf(chain);
        this.tsaCertificate = new JcaX509CertificateHolder(tsaCertificate);
        this.tsa = tsa;
        this.clock = clock;
    }

    byte[] sign(byte[] pdf) throws IOException {
        try (var document = Loader.loadPDF(pdf); var options = new SignatureOptions(); var output = new ByteArrayOutputStream()) {
            var signature = new PDSignature();
            signature.setFilter(PDSignature.FILTER_ADOBE_PPKLITE);
            signature.setSubFilter(PDSignature.SUBFILTER_ETSI_CADES_DETACHED);
            Instant signingTime = clock.instant();
            for (var certificate : chain) certificate.checkValidity(Date.from(signingTime));
            signature.setSignDate(GregorianCalendar.from(signingTime.atZone(ZoneOffset.UTC)));
            options.setPreferredSignatureSize(SIGNATURE_BYTES);
            document.addSignature(signature, options);
            var signing = document.saveIncrementalForExternalSigning(output);
            byte[] content;
            try (var input = signing.getContent()) {
                content = input.readAllBytes();
            }
            signing.setSignature(timestamp(detachedSignature(content), signingTime).getEncoded(ASN1Encoding.DER));
            return output.toByteArray();
        } catch (Exception e) {
            throw new IOException("Receipt signature could not be issued", e);
        }
    }

    private CMSSignedData detachedSignature(byte[] content) throws Exception {
        var certificate = chain.getFirst();
        var signingCertificate = new SigningCertificateV2(new ESSCertIDv2(sha256(certificate.getEncoded())));
        var attributes = new DefaultSignedAttributeTableGenerator(new AttributeTable(
                new Attribute(PKCSObjectIdentifiers.id_aa_signingCertificateV2, new DERSet(signingCertificate))));
        var signer = new JcaSignerInfoGeneratorBuilder(new JcaDigestCalculatorProviderBuilder().setProvider(BC).build())
                .setSignedAttributeGenerator(parameters -> attributes.getAttributes(parameters).remove(CMSAttributes.signingTime))
                .build(new JcaContentSignerBuilder("SHA256withRSA").setProvider(BC).build(key), certificate);

        var cms = new CMSSignedDataGenerator();
        cms.addSignerInfoGenerator(signer);
        cms.addCertificates(new JcaCertStore(chain));
        return cms.generate(new CMSProcessableByteArray(content), false);
    }

    private CMSSignedData timestamp(CMSSignedData cms, Instant signingTime) throws Exception {
        var signer = cms.getSignerInfos().getSigners().iterator().next();
        var generator = new TimeStampRequestGenerator();
        generator.setCertReq(true);
        var request = generator.generate(TSPAlgorithms.SHA256, sha256(signer.getSignature()), new BigInteger(160, random).setBit(159));
        var response = new TimeStampResponse(tsa.exchange(request.getEncoded()));
        response.validate(request);
        var token = response.getTimeStampToken();
        if (token == null || !token.getSID().match(tsaCertificate)
                || Duration.between(signingTime, token.getTimeStampInfo().getGenTime().toInstant()).abs()
                .compareTo(TIMESTAMP_TOLERANCE) > 0) {
            throw new IOException("Unexpected receipt timestamp");
        }
        token.validate(new JcaSimpleSignerInfoVerifierBuilder().setProvider(BC).build(tsaCertificate));
        var timestamp = new Attribute(PKCSObjectIdentifiers.id_aa_signatureTimeStampToken,
                new DERSet(token.toCMSSignedData().toASN1Structure()));
        var stamped = SignerInformation.replaceUnsignedAttributes(signer, new AttributeTable(timestamp));
        return CMSSignedData.replaceSigners(cms, new SignerInformationStore(stamped));
    }

    private static byte[] sha256(byte[] bytes) throws java.security.NoSuchAlgorithmException {
        return MessageDigest.getInstance("SHA-256").digest(bytes);
    }
}
