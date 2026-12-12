package kr.it.reserve.store.service;

import kr.it.reserve.global.error.StoreException;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.store.entity.ServiceDomain;
import kr.it.reserve.store.entity.Store;
import kr.it.reserve.store.entity.WaitingIntakeMode;
import org.springframework.http.HttpStatus;

final class PersonalStorePolicy {
    private PersonalStorePolicy() {}

    // 사업자 자격을 반납해도 기존 영업장의 수정 권한을 돌려주지 않는다.
    static boolean canManage(Store store, Member member) {
        if (member == null || member.isDeleted() || member.isSuspended() || member.isAccountProtected()) return false;
        return member.isBusiness() || member.isAdmin()
                || member.isUser() && member.isTermsAgreed() && store.isPersonalRegistration();
    }

    // 생성과 부분 수정 모두 이미지 업로드 전에 최종 저장값을 확인한다.
    static void validate(Store store) {
        if (!store.isPersonalRegistration()) return;
        if (store.getServiceDomain() != ServiceDomain.POPUP || !"공간".equals(store.getCategory())
                || !store.isReservationEnabled() || store.getWaitingIntakeMode() != WaitingIntakeMode.OFF
                || !Integer.valueOf(0).equals(store.getNoShowDeposit()) || Boolean.TRUE.equals(store.getAllowLatePayment())
                || !Boolean.TRUE.equals(store.getAutoApprovalEnabled()) || !Boolean.TRUE.equals(store.getAutoCompletionEnabled())
                || !Boolean.FALSE.equals(store.getEmailNotificationEnabled())) {
            throw new StoreException("무료 공간은 예약금 없이 자동 승인되는 예약만 받을 수 있어요.", HttpStatus.BAD_REQUEST);
        }
    }
}
