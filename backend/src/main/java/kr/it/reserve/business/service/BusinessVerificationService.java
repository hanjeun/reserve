package kr.it.reserve.business.service;

import kr.it.reserve.audit.service.AuditLogService;
import kr.it.reserve.business.dto.BusinessVerificationRequest;
import kr.it.reserve.business.dto.BusinessVerificationResponse;
import kr.it.reserve.business.entity.BusinessVerification;
import kr.it.reserve.business.entity.BusinessVerification.VerificationStatus;
import kr.it.reserve.business.repository.BusinessVerificationRepository;
import kr.it.reserve.global.error.BizVerificationException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import kr.it.reserve.email.service.EmailService;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import kr.it.reserve.file.service.FileStorageService;
import kr.it.reserve.file.service.UploadTransactions;
import kr.it.reserve.file.service.FileDeletionOutboxService;
import kr.it.reserve.file.util.ImageFileValidator;
import kr.it.reserve.file.util.ImageThumbnail;
import kr.it.reserve.file.util.JpegOrientation;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Optional;

@Slf4j
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class BusinessVerificationService {

    private static final String MEMBER_NOT_FOUND_MESSAGE = "회원을 찾을 수 없어요.";

    private final BusinessVerificationRepository verificationRepository;
    private final MemberRepository memberRepository;
    private final FileStorageService fileStorageService;
    private final FileDeletionOutboxService fileDeletionOutboxService;
    private final EmailService emailService;
    private final AuditLogService auditLogService;
    private final UploadTransactions uploads;
    private final EntityManager entityManager;

    @Transactional(propagation = Propagation.NEVER)
    public BusinessVerificationResponse submitVerification(Member member, BusinessVerificationRequest request) {
        Long memberId = member.getId();
        int version = uploads.write(() -> {
            Member applicant = uploader(memberId);
            requireNewApplication(applicant);
            validateSubmitRequest(request);
            return applicant.getAuthVersion();
        });
        String key = fileStorageService.stageBusinessLicense(request.getLicenseImage(), memberId);
        return uploads.write(() -> {
            Member applicant = uploader(memberId);
            requireUnchanged(applicant, version);
            requireNewApplication(applicant);
            uploads.attach(key);
            var verification = BusinessVerification.builder()
                    .member(applicant)
                    .licenseImageKey(key)
                    .businessName(request.getBusinessName().trim())
                    .businessNumber(request.getBusinessNumber())
                    .memo(request.getMemo())
                    .status(VerificationStatus.PENDING)
                    .build();
            log.info("Business verification submitted: memberId={}", memberId);
            return BusinessVerificationResponse.fromEntity(verificationRepository.save(verification));
        });
    }

    private Member applicant(Long id) {
        return memberRepository.findActiveByIdForUpdate(id)
                .orElseThrow(() -> new BizVerificationException(MEMBER_NOT_FOUND_MESSAGE, HttpStatus.NOT_FOUND));
    }

    private Member uploader(Long id) {
        var member = applicant(id);
        if (member.isAccountProtected() || member.isSuspended()) {
            throw new BizVerificationException(MEMBER_NOT_FOUND_MESSAGE, HttpStatus.NOT_FOUND);
        }
        return member;
    }

    private void requireNewApplication(Member member) {
        if (member.getRole() == Role.BUSINESS) {
            throw new BizVerificationException("이미 사업자로 등록되어 있어요.");
        }
        if (verificationRepository.existsByMemberIdAndStatus(member.getId(), VerificationStatus.PENDING)) {
            throw new BizVerificationException("이미 대기 중인 사업자 인증 요청이 있어요.");
        }
    }

    private Member lockForDecision(BusinessVerification verification) {
        String key = verification.getLicenseImageKey();
        Member member = applicant(verification.getMember().getId());
        // 신청자 잠금을 기다리는 동안 등록증이 교체되면 다시 확인해야 해요.
        entityManager.refresh(verification, LockModeType.PESSIMISTIC_WRITE);
        if (!java.util.Objects.equals(key, verification.getLicenseImageKey())) {
            throw new BizVerificationException("등록증이 변경됐어요. 다시 확인해주세요.", HttpStatus.CONFLICT);
        }
        return member;
    }

    private void requireUnchanged(Member member, int authVersion) {
        if (member.getAuthVersion() != authVersion) {
            throw new BizVerificationException(MEMBER_NOT_FOUND_MESSAGE, HttpStatus.NOT_FOUND);
        }
    }

    /**
     * 사업자 인증 승인 (관리자용)
     */
    @Transactional
    public BusinessVerificationResponse approveVerification(Long verificationId, Member admin) {
        BusinessVerification verification = findVerificationOrThrow(verificationId);
        Member member = lockForDecision(verification);

        if (verification.getStatus() != VerificationStatus.PENDING) {
            throw new BizVerificationException("심사 대기 상태인 요청만 승인할 수 있어요.");
        }

        // 인증 승인 처리 (엔티티 메서드 활용)
        verification.approve(admin);

        // 회원 권한을 BUSINESS로 변경
        member.setRole(Role.BUSINESS);
        memberRepository.save(member);

        // 승인 이메일 발송 (비동기)
        emailService.sendBusinessApprovedEmail(
            member.getEmail(),
            member.getName(),
            verification.getBusinessName()
        );

        log.info("Business verification approved: verificationId={}, memberId={}", verificationId, member.getId());
        auditLogService.logBusinessVerification(member.getId(), member.getEmail(), "APPROVED", verification.getBusinessName());
        return BusinessVerificationResponse.fromEntity(verification);
    }

    /**
     * 사업자 인증 거절 (관리자용)
     */
    @Transactional
    public BusinessVerificationResponse rejectVerification(Long verificationId, Member admin, String reason) {
        if (reason == null || reason.trim().isEmpty()) {
            throw new BizVerificationException("반려 사유를 입력해주세요.");
        }

        BusinessVerification verification = findVerificationOrThrow(verificationId);
        Member member = lockForDecision(verification);

        if (verification.getStatus() != VerificationStatus.PENDING) {
            throw new BizVerificationException("심사 대기 상태인 요청만 거절할 수 있어요.");
        }

        // 인증 거절 처리 (엔티티 메서드 활용)
        verification.reject(admin, reason.trim());

        // 거절 이메일 발송 (비동기)
        emailService.sendBusinessRejectedEmail(
            member.getEmail(),
            member.getName(),
            verification.getBusinessName(),
            reason.trim()
        );

        log.info("Business verification rejected: verificationId={}", verificationId);
        auditLogService.logBusinessVerification(member.getId(), member.getEmail(), "REJECTED", reason.trim());
        return BusinessVerificationResponse.fromEntity(verification);
    }

    /**
     * 사업자 자격 취소 (관리자용)
     */
    @Transactional
    public void revokeBusinessRole(Long memberId, Member admin) {
        Member targetMember = memberRepository.findActiveByIdForUpdate(memberId)
                .orElseThrow(() -> new BizVerificationException(MEMBER_NOT_FOUND_MESSAGE, HttpStatus.NOT_FOUND));

        if (targetMember.getRole() != Role.BUSINESS) {
            throw new BizVerificationException("해당 회원은 사업자 권한이 없어요.");
        }

        // 권한 회수
        targetMember.setRole(Role.USER);
        memberRepository.save(targetMember);

        // 기존 승인된 인증을 거절(취소) 상태로 변경
        verificationRepository.findTopByMemberAndStatusOrderByCreatedAtDesc(targetMember, VerificationStatus.APPROVED)
                .ifPresent(v -> v.reject(admin, "관리자에 의해 사업자 자격이 취소됐어요."));

        log.info("Business role revoked: memberId={}, adminId={}", memberId, admin.getId());
    }

    /**
     * 사업자 자격 포기 (사용자 본인)
     */
    @Transactional
    public void resignBusinessRole(Member member) {
        // thin Member 대신 DB에서 fresh 로드 후 수정 (null 덮어쓰기 방지)
        Member freshMember = memberRepository.findActiveByIdForUpdate(member.getId())
                .orElseThrow(() -> new BizVerificationException(MEMBER_NOT_FOUND_MESSAGE, HttpStatus.NOT_FOUND));

        if (freshMember.getRole() != Role.BUSINESS) {
            throw new BizVerificationException("사업자 권한을 보유하고 있지 않아요.");
        }

        freshMember.setRole(Role.USER);
        memberRepository.save(freshMember);

        log.info("Business role surrendered: memberId={}", freshMember.getId());
    }

    /**
     * 사업자 인증 신청 수정 (PENDING 상태일 때만 가능)
     */
    @Transactional(propagation = Propagation.NEVER)
    public BusinessVerificationResponse updateVerification(Member member, BusinessVerificationRequest request) {
        Long memberId = member.getId();
        if (request.getLicenseImage() == null || request.getLicenseImage().isEmpty()) {
            return uploads.write(() -> saveVerification(memberId, request, null, null));
        }
        LicensePlan plan = uploads.write(() -> {
            Member applicant = uploader(memberId);
            return LicensePlan.from(applicant, pendingApplication(memberId));
        });
        String key = fileStorageService.stageBusinessLicense(request.getLicenseImage(), memberId);
        return uploads.write(() -> saveVerification(memberId, request, plan, key));
    }

    private record LicensePlan(int version, Long id, String key) {
        static LicensePlan from(Member member, BusinessVerification application) {
            return new LicensePlan(member.getAuthVersion(), application.getId(), application.getLicenseImageKey());
        }
    }

    private BusinessVerification pendingApplication(Long memberId) {
        var verification = verificationRepository.findTopByMemberIdOrderByCreatedAtDesc(memberId)
                .orElseThrow(() -> new BizVerificationException("신청 내역이 없어요.", HttpStatus.NOT_FOUND));
        if (verification.getStatus() != VerificationStatus.PENDING) {
            throw new BizVerificationException("심사 대기 중인 신청만 수정할 수 있어요.");
        }
        return verification;
    }

    private BusinessVerificationResponse saveVerification(Long memberId, BusinessVerificationRequest request,
                                                         LicensePlan plan, String key) {
        Member activeMember = uploader(memberId);
        BusinessVerification verification = pendingApplication(memberId);
        if (plan != null) {
            requireUnchanged(activeMember, plan.version());
            if (!plan.equals(LicensePlan.from(activeMember, verification))) {
                throw new BizVerificationException("신청 내역이 변경됐어요. 다시 확인해주세요.", HttpStatus.CONFLICT);
            }
            uploads.attach(key);
            verification.setLicenseImageKey(key);
            fileDeletionOutboxService.enqueue(plan.key(), "BUSINESS_LICENSE_IMAGE", plan.id());
        }

        // 텍스트 필드 업데이트
        if (request.getBusinessName() != null && !request.getBusinessName().isBlank()) {
            verification.setBusinessName(request.getBusinessName().trim());
        }
        if (request.getBusinessNumber() != null) {
            verification.setBusinessNumber(request.getBusinessNumber());
        }
        if (request.getMemo() != null) {
            verification.setMemo(request.getMemo());
        }

        log.info("Business verification updated: memberId={}", activeMember.getId());
        return BusinessVerificationResponse.fromEntity(verificationRepository.save(verification));
    }

    /**
     * 사업자 인증 신청 취소 (사용자 본인)
     */
    @Transactional
    public void cancelVerification(Member member) {
        Member activeMember = memberRepository.findActiveByIdForUpdate(member.getId())
                .orElseThrow(() -> new BizVerificationException(MEMBER_NOT_FOUND_MESSAGE, HttpStatus.NOT_FOUND));
        BusinessVerification verification = verificationRepository.findTopByMemberIdOrderByCreatedAtDesc(activeMember.getId())
                .orElseThrow(() -> new BizVerificationException("신청 내역이 없어요.", HttpStatus.NOT_FOUND));

        if (verification.getStatus() != VerificationStatus.PENDING) {
            throw new BizVerificationException("이미 처리가 완료된 신청은 취소할 수 없어요.");
        }

        verificationRepository.delete(verification);
        fileDeletionOutboxService.enqueue(
                verification.getLicenseImageKey(), "BUSINESS_LICENSE_IMAGE", verification.getId());
        log.info("Business verification cancelled: memberId={}", activeMember.getId());
    }

    // --- 단순 조회 메서드 ---

    public Optional<BusinessVerificationResponse> getMyVerificationStatus(Member member) {
        return verificationRepository.findTopByMemberIdOrderByCreatedAtDesc(member.getId())
                .map(BusinessVerificationResponse::fromEntity);
    }

    public Page<BusinessVerificationResponse> getPendingVerifications(Pageable pageable) {
        return verificationRepository.findByStatusOrderByCreatedAtDesc(VerificationStatus.PENDING, pageable)
                .map(BusinessVerificationResponse::fromEntity);
    }

    public Page<BusinessVerificationResponse> getAllVerifications(Pageable pageable) {
        return verificationRepository.findAllByOrderByCreatedAtDesc(pageable)
                .map(BusinessVerificationResponse::fromEntity);
    }

    public Page<BusinessVerificationResponse> getVerificationsByStatus(VerificationStatus status, Pageable pageable) {
        return verificationRepository.findByStatusOrderByCreatedAtDesc(status, pageable)
                .map(BusinessVerificationResponse::fromEntity);
    }

    public Page<BusinessVerificationResponse> searchAdminVerifications(
            VerificationStatus status,
            String search,
            Pageable pageable) {
        String keyword = search == null ? "" : search.trim();
        return verificationRepository.searchForAdmin(status, keyword, pageable)
                .map(BusinessVerificationResponse::fromEntity);
    }

    public BusinessVerificationResponse getVerificationDetail(Long id) {
        BusinessVerification verification = findVerificationOrThrow(id);
        // 사업자 등록증 이미지: S3 key → 5분짜리 Pre-signed URL 발급
        String presignedUrl = fileStorageService.getPresignedUrl(verification.getLicenseImageKey(), 5);
        return BusinessVerificationResponse.fromEntityWithPresignedUrl(verification, presignedUrl);
    }

    public record LicensePhoto(byte[] bytes, String contentType) { }

    // 이미지 전송·축소 중에는 DB 연결을 점유하지 않아요.
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.NOT_SUPPORTED)
    public LicensePhoto getLicensePhoto(Long id, boolean thumbnail) {
        var verification = findVerificationOrThrow(id);
        byte[] original = fileStorageService.readBusinessLicense(verification.getLicenseImageKey(), verification.getMember().getId());
        if (thumbnail) {
            byte[] small = ImageThumbnail.createPreview(original, JpegOrientation.read(original));
            return new LicensePhoto(small, ImageFileValidator.storedContentType(small));
        }
        return new LicensePhoto(original, ImageFileValidator.storedContentType(original));
    }

    public long getPendingCount() {
        return verificationRepository.countByStatus(VerificationStatus.PENDING);
    }

    private BusinessVerification findVerificationOrThrow(Long id) {
        return verificationRepository.findById(id)
                .orElseThrow(() -> new BizVerificationException("해당 인증 요청을 찾을 수 없어요.", HttpStatus.NOT_FOUND));
    }

    private void validateSubmitRequest(BusinessVerificationRequest request) {
        if (request.getLicenseImage() == null || request.getLicenseImage().isEmpty()) {
            throw new BizVerificationException("사업자 등록증 이미지를 업로드해주세요.");
        }
        if (request.getBusinessName() == null || request.getBusinessName().isBlank()) {
            throw new BizVerificationException("상호명을 입력해주세요.");
        }
    }
}
