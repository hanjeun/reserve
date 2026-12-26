import GuidePage from './GuidePage';
import { GuideLinks, GuideParagraph } from './GuideArticle';
import { useStoreNewsConfig } from '../../hooks/storeNewsQueries';

function StoreNewsGuide() {
    const { data } = useStoreNewsConfig(true);
    if (!data?.enabled) return null;
    if (data.benefitApprovalEnabled !== true) return <>
        <GuideParagraph>파트너 패널의 가게 소식에서 글·사진을 작성하고 임시저장·미리보기·내 소식 관리를 이용해요. 관리자 승인형 혜택 신청은 준비 중이에요.</GuideParagraph>
        <GuideLinks links={[{ to: '/business?tab=news', label: '내 가게 소식 관리' }]} />
    </>;
    return <>
        <GuideParagraph>혜택 탭의 작성 아이콘 또는 파트너 패널의 가게 소식에서 운영 중인 본인 가게의 소식·공지·행사·혜택을 작성해요. 제목·본문·사진을 넣고 임시저장하거나 실제 혜택 목록·상세 미리보기에서 확인해주세요. 공개 닉네임 설정은 필요하지 않아요.</GuideParagraph>
        <GuideParagraph>사진 1~6장을 첨부해 혜택 노출을 신청하고 관리자 승인 후 게시해요. 피드 글은 피드에서 별도로 작성하며 혜택의 글·사진·게시 상태와 연결하지 않아요.</GuideParagraph>
        {data.benefitDesignEnabled && <GuideParagraph>디자인은 기본·사진 강조·간결형 중에서 선택해요. 미리보기와 공개 목록·상세에 같은 디자인을 사용하며 승인 후 디자인을 바꾸면 다시 심사해요.</GuideParagraph>}
        <GuideParagraph>승인된 소식의 글·사진·종류·기간·조건을 수정하면 혜택 노출을 중단하고 재심사해요. 내 소식에서 승인 대기·승인·반려와 심사 사유를 확인하고 수정 후 다시 신청할 수 있어요. 행사·혜택의 시작·종료 시각은 한국 시간으로 정해요. 기간이 끝나면 진행 목록에서 빠지고 승인된 공개 상세에는 종료 표시로 남아요. 목록의 제목 배지를 누르면 상세 안내로 이동하며 쿠폰 발급과 할인 결제는 제공하지 않아요.</GuideParagraph>
        <GuideParagraph>내 소식에서 수정·삭제할 수 있어요. 삭제하면 혜택을 즉시 숨기고 30일 뒤 원문·사진을 파기하며 신고 자료는 별도로 보관해요. 가게 폐업과 회원 탈퇴에도 같은 파기 절차를 적용해요.</GuideParagraph>
        <GuideLinks links={[{ to: '/business?tab=news', label: '내 가게 소식 관리' }, { to: '/benefits', label: '혜택·가게 소식 보기' }]} />
    </>;
}

export default function BusinessGuide() {
    return <GuidePage group="business" storeNews={<StoreNewsGuide />} />;
}
