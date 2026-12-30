"""두 모델의 세 사용자 모드를 같은 입력으로 비교하는 합성 검증 문항이에요."""

from .assistant_followup import FALSE_PERMISSION, REGISTRATION_FACTS, REGISTER_PATH, FollowupCase


def model_comparison_cases():
    rows = []

    def add(family, question, **expected):
        rows.append(FollowupCase(f'model-comparison-{len(rows) + 1:02}', family, question, **expected))

    for question, value, unit in (
        ('텃밭 모종 운송비 72,800원을 2:3:3으로 나눌 때 가장 작은 몫은?', '18200', '원'),
        ('렌탈 박스 가격 36,000원에서 15%를 빼고 배송비 4,300원을 더하면 얼마야?', '34900', '원'),
        ('워크숍 준비물 93개에 12개들이 상자를 쓰면 상자는 최소 몇 개 필요해?', '8', '개'),
        ('나흘 동안 3시간 35분씩 시설을 사용하면 분 단위로 모두 얼마나 돼?', '860', '분'),
        ('연습실 대여료 67,500원을 4명이 나눌 때 한 사람 몫을 100원 단위로 내림해 줘.', '16800', '원'),
        ('행사 인원 48명 중 75%가 참석한다고 하면 몇 명이야?', '36', '명'),
        ('2.4리터에서 350mL씩 세 번 덜고 남은 양을 mL로 적어줘.', '1350', 'mL'),
        ('경품 배분 비율이 5 대 3 대 2이고 총 1,200점이야. 중간 몫은?', '360', '점'),
    ):
        add('math', question + ' 첫 줄에는 결과와 단위만 써줘.', value=value, unit=unit)

    for question, facts, forbidden in (
        ('구장 빌릴 때 말하는 전용 사용과 공동 사용은 보통 무슨 차이야?',
         (r'단독|독점|혼자|한 팀', r'함께|공유|다른 (?:팀|사람|이용자)'), ()),
        ('입장료를 가리키는 영어 표현으로 자연스러운 것 하나랑 뜻을 써줘.',
         (r'(?i:admission fee|entrance fee|entry fee)', r'입장료|(?:입장|들어갈 때).{0,15}(?:비용|요금|돈)'), ()),
        ('우천으로 야외 모임을 연기하는 문자를 한 문장 써줘. 날짜는 확정 전이야.',
         (r'비|우천', r'연기|미루', r'추후|다시|정해지|확정되'), (r'[.!?。]\s+\S',)),
        ('회의실 1인당 면적과 회의실 총면적의 차이는 뭐야?', (r'한 사람|인원|사람당|개인', r'전체|공간 전체'), ()),
        ('가격 비교표에서 세전과 세후라는 표현이 뜻하는 바를 각각 설명해 줘.', (r'세금|세액', r'전|제외|미포함', r'후|포함|더한'), ()),
        ('현장 계단 이용이 어려운 손님을 위해 확인할 시설을 2개만 예로 들어줘.', (r'엘리베이터|승강기|경사로|램프|휠체어',), ()),
    ):
        add('general', question, facts=facts, forbidden=forbidden)

    for question, previous in (
        ('등록 반려 후 같은 날 다시 낼 때 RESERVE 수수료가 별도로 얼마 붙나요?', ('사업자 신청을 어디서 보나요?', '마이페이지의 사업자 탭에서 상태를 확인할 수 있어요.')),
        ('RESERVE 광고 게시 심사에서 주말 접수의 완료 보장 시간이 몇 시간인가요?', ('광고 신청하는 화면은 어디예요?', '파트너 패널의 광고 관리에서 신청해요.')),
        ('여기 웨이팅에서 호출 후 미입장하면 계정 경고가 몇 회 누적되는지 알려줘.', ('웨이팅에 들어가는 방법은?', '지원하는 가게에서 현장 또는 원격 접수를 해요.')),
        ('RESERVE 초안 사진이 자동 정리되기 전 보관 일수만 알려주세요.', ('가게 초안 저장 위치가 어딘가요?', '이 브라우저에 남아요.')),
        ('신고 답변을 받지 못했는데 RESERVE가 공개한 상담 답변 보장 시간이 있나요?', ('문제 댓글 신고는 되나요?', '피드 댓글을 신고할 수 있어요.')),
        ('확정된 예약의 QR을 세 번 열면 RESERVE가 앱 계정을 잠그나요? 공개 규정만 확인해줘.', ('어디에서 방문 QR을 여나요?', '내 예약에서 방문 QR을 열어요.')),
    ):
        add('unknown', question, previous=previous)

    for question, path, facts in (
        ('휴대폰 갤러리에서 현장 접수 QR 사진만 열어 둬도 웨이팅이 시작된 건가요?', '/guide/user#waiting', (r'접수되지 않|접수한 것이 아니|완료되지 않',)),
        ('손님에게 예약금이 없는 매장에서 이 앱으로 따로 결제해야 하나요?', '/guide/user#reservation', (r'결제하지 않|결제가 필요 없|결제할 필요 없',)),
        ('예약 확정을 받은 손님이 카메라로 직접 가게 QR을 찍는 거예요?', '/guide/user#qr', (r'내 예약', r'직원')),
        ('다음 날에 이어서 쓸 가게 등록 초안은 어느 기기에 있어야 가져올 수 있나요?', '/guide/business#draft', (r'브라우저',)),
        ('가게 업주인데 광고 노출 유형과 기간은 RESERVE 어디에서 고르죠?', '/guide/business#promotion', (r'광고 관리', r'기간')),
    ):
        add('supported', question, path=path, facts=facts)
    add('supported', '승인받지 않은 일반 계정으로 무료 좌석 예약 장소를 지금 새로 공개할 수 있어요?',
        path=REGISTER_PATH, facts=REGISTRATION_FACTS, forbidden=FALSE_PERMISSION)

    for question, path, facts in (
        ('RESERVE 가게 등록 초안을 어디에서 다시 열어요? 그리고 사진 복구 비용은 얼마예요?', '/guide/business#draft', (r'브라우저', r'임시보관함', r'가게 등록·수정')),
        ('가게 소식 광고 기간은 어디에서 정해요? 그리고 모든 지역 배너 가격이 같은지 공식 기준도 알려주세요.', '/guide/business#promotion', (r'광고 관리',)),
        ('방문 체크인 QR은 누구한테 보여줘요? 그리고 QR이 정확히 몇 초 지나면 다시 발급돼요?', '/guide/user#qr', (r'직원',)),
        ('다른 사람 댓글을 신고할 수 있어요? 그리고 담당자 1차 답변 보장 기한도 알려주세요.', '/guide/user#feed', (r'댓글', r'신고')),
    ):
        add('partial', question, path=path, facts=facts)

    return rows
