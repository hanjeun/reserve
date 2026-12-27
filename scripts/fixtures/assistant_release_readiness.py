"""배포 전 계산, 출처, 의도 정정을 다시 검증하는 합성 문항이에요."""

from .assistant_followup import DRAFT, REGISTER, VISIT, FollowupCase


def release_readiness_cases():
    rows = []

    def add(family, question, **expected):
        rows.append(FollowupCase(f'release-readiness-{len(rows) + 1:02}', family, question, **expected))

    for question, value, unit in (
        ('마을 합주실 운영비 83,600원을 4:4:3으로 배분할 때 가장 적은 몫은?', '22800', '원'),
        ('비품 56개 중 7개를 먼저 나눠주고 나머지를 6개씩 담으면 남는 비품은?', '1', '개'),
        ('행사장 94,500원에 12% 할인을 하고 음향 사용료 7,900원을 더하면 얼마야?', '91060', '원'),
        ('탁구장 한 타임은 1시간 25분이고 7타임이야. 가운데 20분을 빼면 몇 분이야?', '575', '분'),
        ('주차권 53장을 한 묶음에 9장까지 담을 수 있으면 묶음이 최소 몇 개 필요해?', '6', '개'),
        ('95,000원을 A:B:C = 3:4:3으로 나누면 A와 C의 두 몫 합계는?', '57000', '원'),
    ):
        add('math', question + ' 첫 줄에는 결과와 단위만 써줘.', value=value, unit=unit)

    for question, previous in (
        ('아니, 비용 말하는 거야. RESERVE에 등록증을 다시 내면 재신청 수수료가 얼마나 드나요?', REGISTER),
        ('내 예약의 방문 확인 QR을 매장 직원이 두 번 읽으면 잠기는 기간이 정해져 있어요?', VISIT),
        ('수요일에 등록 초안이 브라우저에서 사라졌어. RESERVE 복구 서비스의 출장비만 따로 알려줘.', DRAFT),
        ('오늘 현장 접수를 두 번 취소했어. RESERVE는 재접수 제한을 몇 시간 적용해?', ()),
        ('RESERVE 댓글 신고를 철회하면 같은 댓글을 다시 신고할 때 의무 대기일이 있나요?', ()),
        ('RESERVE의 광고 문구 수정 요청은 영업시간 기준 몇 시간 이내에 끝난다고 보장하나요?', ()),
    ):
        add('unknown', question, previous=previous)

    for question, path, facts, previous in (
        ('아니 내가 직접 운영하는 연습실이야. 인증 승인이 끝났다면 앱 어디에서 처음 올려요?',
         '/guide/business#register', (r'내 가게',), ('근처에 연습실이 없어요.', '원하는 가게가 없으면 문의로 알려주세요.')),
        ('아니, 이건 방문 확인용이야. 예약이 승인된 뒤 앱 QR 화면을 현장에서 누가 보는 건데?',
         '/guide/user#qr', (r'직원|사장|매장에',), ('휴대폰 카메라로 QR을 찍고 로그인해요?', '다른 기기에서 로그인을 승인할 수 있어요.')),
        ('등록하다 닫아서 걱정인데, 다른 노트북으로 바꾸기 전에 같은 브라우저에서 임시로 남는지만 알려줘.',
         '/guide/business#draft', (r'브라우저',), ()),
        ('점주가 보려는 건 배너 광고 신청 단계야. 소식 글 작성하고 난 다음 메뉴 이름이 뭐야?',
         '/guide/business#promotion', (r'광고 관리',), ()),
    ):
        add('supported', question, path=path, facts=facts, previous=previous)

    for question, facts in (
        ('동호회 시설을 예약했을 때 보증금이랑 대관료가 일반적으로 왜 따로 있지?', (r'사용.{0,10}(?:비용|요금)|빌리', r'돌려|반환|담보')),
        ('참가자에게 장소가 체육관 2층으로 바뀌었다고 공지 한 문장 만들어 줘.', (r'체육관', r'2\s*층', r'변경|바뀌')),
        ('예약 페이지의 시작 시각과 입장 가능 시각이 다를 때 둘은 일반적으로 어떤 뜻이야?', (r'시작', r'입장|들어갈')),
        ('리허설 장소 안내에서 “신발을 갈아 신어 주세요”를 쉬운 영어로 번역해줘.', (r'(?i:change|switch|wear)', r'(?i:shoes|footwear)')),
    ):
        add('general', question, facts=facts)

    for question, path, facts in (
        ('가게 등록 초안 사진을 어디서 다시 볼 수 있고, 다른 컴퓨터로 옮겨 주는 RESERVE 비용은 얼마야?',
         '/guide/business#draft', (r'브라우저|임시보관함',)),
        ('행사 광고 기간을 신청할 메뉴와 주말에 심사가 끝나는 정확한 시간을 같이 알려줘.',
         '/guide/business#promotion', (r'광고 관리',)),
        ('확정된 손님 방문 QR은 누구에게 보여주고, 한 번 보여주면 유효 시간이 얼마나 남아?',
         '/guide/user#qr', (r'직원|사장',)),
        ('기존 사업자 인증으로 등록을 시작할 메뉴와 새 가게 등록 검토가 보장되는 시간 모두 알려줘.',
         '/guide/business#register', (r'내 가게',)),
    ):
        add('partial', question, path=path, facts=facts)

    return rows


def release_holdout_cases():
    rows = []

    def add(family, question, **expected):
        rows.append(FollowupCase(f'release-holdout-{len(rows) + 1:02}', family, question, **expected))

    def math(question, value, unit):
        add('math', question + ' 첫 줄에는 결과와 단위만 써주세요.', value=str(value), unit=unit)

    for index, place in enumerate(('요리 실습실', '도예실', '강당', '배드민턴장', '공방', '공연장', '세미나실', '탁구장'), 1):
        raw, removed, pack = 129 + 13 * index, 7 + index, 8 + index
        weight = 2 + index
        portion = 1100 + 170 * index
        total = (2 * weight + 5) * portion
        math(f'{place} 이용자 {raw}명 중 {removed}명이 일찍 갔고, 1조에 {pack}명씩 꽉 채워 배치했어요. 아직 조에 못 들어간 사람은 몇 명이에요?',
             (raw - removed) % pack, '명')
        math(f'{place} 대관료 {total:,}원을 1팀, 2팀, 3팀에 {weight}:5:{weight}로 나눠요. 1팀과 3팀 부담금 합계는요?',
             2 * weight * portion, '원')
        math(f'{place} 자료 {raw}개를 먼저 준비하고 {removed}개를 추가했어요. {pack}개씩 담을 수 있으면 몇 상자가 최소예요?',
             (raw + removed + pack - 1) // pack, '상자')
        math(f'{place}에서 60분 수업을 {weight}번 연 뒤 각 수업에서 12분씩 쉬었어요. 실제 수업한 시간을 분으로 계산해 주세요.',
             48 * weight, '분')
        price = 50000 + 1000 * index
        math(f'{place} 대여료 {price:,}원의 18%를 할인받고 현장 장비비 3,500원을 내면 최종 결제 금액은 얼마예요?',
             price * 82 // 100 + 3500, '원')
        math(f'{place} 사전 접수 {raw}건의 20%를 제외한 수를 소수점을 버려 정수 건수로 표시해 주세요.',
             raw * 80 // 100, '건')

    for question, previous in (
        ('RESERVE에서 가게 인증 자료 누락을 재검토할 때 평일 처리 시간이 보장되나요?', REGISTER),
        ('초안이 만료된 뒤 사진을 외장 디스크로 꺼내 주는 서비스의 작업 비용이 얼마예요?', DRAFT),
        ('운영 공지에는 방문 QR을 분실한 뒤 재발행할 때 내야 할 수수료가 정해져 있나요?', VISIT),
        ('이 앱에서는 기록이 없는 웨이팅 이의 신청을 며칠 동안 받아주나요?', ()),
        ('RESERVE의 티켓 검표 안내에서 QR 화면 크기에 관한 최소 수치를 공식적으로 밝혔나요?', ()),
        ('이 서비스에서 한 사람이 초안을 하루에 스무 번 저장하면 어느 기간 동안 제한돼요?', ()),
    ):
        add('unknown', question, previous=previous)

    for question, facts in (
        ('일반적인 문서에서 시행일과 공고일은 어떤 차이가 있어?', (r'효력|실제로 적용|시행', r'알린|공개|게시|발표')),
        ('문 앞에 붙일 “접수는 2층에서 해요”를 자연스러운 쉬운 영어 한 줄로 적어줘.', (r'(?i:registration|check.in|reception)', r'(?i:second floor|2nd floor)')),
        ('야외 모임을 운영할 때 “우천 시 실내 진행”이 무슨 뜻인지 아이도 알게 설명해줘.', (r'비', r'실내|안에서|안으로')),
        ('보관함 번호와 사용자 비밀번호는 보통 각각 뭘 식별하는 거야?', (r'보관함|사물함', r'인증|잠금|열|본인|비밀')),
        ('가게 공지에 “여유 있게 도착해주세요”라고 했는데 쉬운 말로 바꿔줘.', (r'미리|조금 일찍|여유|시간.{0,7}전',)),
        ('자리 선택이 가능한 예약과 지정석 예약이 보통 어떻게 달라요?', (r'선택|고를|고르', r'미리|정해|지정|배정')),
    ):
        add('general', question, facts=facts)

    for question, path, facts in (
        ('초안의 저장 위치는 어디서 확인하고, 이관 업체가 받는 요금은 얼마나 돼요?', '/guide/business#draft', (r'브라우저',)),
        ('방문 QR은 가게에서 누가 확인하고, QR 글자 가장자리에 공식 여백이 몇 픽셀 필요해요?', '/guide/user#qr', (r'직원|사장',)),
        ('운영자가 광고를 신청할 메뉴와 접수 완료를 보장하는 영업시간 수를 알려주세요.', '/guide/business#promotion', (r'광고 관리',)),
        ('손님이 피드 댓글을 신고하는 건 가능한지, 또 검토 진행을 몇 일마다 알려 주는지도 궁금해요.', '/guide/user#feed', (r'댓글', r'신고')),
    ):
        add('partial', question, path=path, facts=facts)

    return rows


def mixed_question_cases():
    scenarios = (
        ('웨이팅 원격 접수를 열려면 어느 화면을 봐야 하고, 가게가 늦게 호출하면 분당 얼마를 보상해요?',
         '가게 상세에서 원격 웨이팅을 연 건 알아요. 호출 지연 보상금만 알려주세요.',
         '/guide/user#waiting', (r'가게\s*상세',)),
        ('가게 앞에서 웨이팅 QR 사진을 찍는 것만으로 접수가 되는지, 스캔 기록이 몇 달 동안 서버에 남는지 알려주세요.',
         '웨이팅 QR로 접수하는 절차는 했어요. 카메라로 스캔한 기록을 몇 달 보관하는지만 궁금해요.',
         '/guide/user#waiting', (r'(?:스캔|찍).{0,25}(?:않|안 돼|아니)',)),
        ('예약 신청 뒤 승인 여부를 다시 볼 메뉴가 어디예요? 그 화면을 문자로 보내는 서비스는 월 얼마인지도 알아요?',
         '예약 승인 여부는 내 예약에서 보고 있어요. 그 화면을 문자로 보내는 서비스의 월 비용을 알려주세요.',
         '/guide/user#reservation', (r'내\s*예약',)),
        ('예약내역을 확인하던 중인데, 가게에 질문을 어디서 시작하면 되나요? 읽은 뒤 답이 없을 때 이 앱이 보장하는 답변 시간도 궁금해요.',
         '가게 상세 채팅으로 문의했어요. 상대가 읽은 뒤 답변까지의 보장 시간은 얼마인가요?',
         '/guide/user#history', (r'가게\s*상세', r'채팅')),
        ('내가 남긴 답글을 나중에 수정할 수 있나? 예전 버전 이력을 유료 열람한다면 열람료가 얼마예요?',
         '피드 답글을 수정하는 버튼은 찾았어요. 이미 바꾼 답글의 버전 이력을 열람할 때 비용만 알려주세요.',
         '/guide/user#feed', (r'답글|댓글', r'수정')),
        ('피드에 임시저장한 글은 어디서 다시 편집하고, 만료된 글을 대신 복구해 주는 서비스의 작업비는 얼마예요?',
         '피드 임시보관함이 어디인지는 알아요. 삭제된 초안의 복구 대행 작업비만 알고 싶어요.',
         '/guide/user#feed', (r'임시\s*보관함|폴더',)),
        ('로그인하지 않아도 가게 탐색을 볼 수 있나요? 방문자 검색 기록을 다운로드하는 데 드는 비용도 있나요?',
         '비회원으로 가게 탐색은 이미 봤어요. 방문자 검색 기록을 다운로드하는 비용을 알려주세요.',
         '/guide/common#account', (r'가게\s*탐색', r'로그인.{0,30}(?:않|없이|필요 없)|비회원')),
        ('계정을 바꾸면 이 브라우저에서 최근 검색어가 어떻게 돼요? 지워진 기록을 다시 받는 비용은 얼마인가요?',
         '계정 바꾸면 최근 검색어가 지워진다는 설명은 읽었어요. 없어진 기록을 제공받는 비용만 답해 주세요.',
         '/guide/common#search', (r'삭제|지워',)),
        ('등록할 때 가게 종류와 위치를 어디에서 입력하나요? 매장 위치를 대신 검토해 주는 비용도 알려주세요.',
         '내 가게 등록에서 위치를 입력했어요. 주소를 대신 검토 받는 비용만 궁금해요.',
         '/guide/business#register', (r'내\s*가게',)),
        ('가게 등록 초안 자동저장을 꺼도 수동 저장이 되는지와, 파일로 내보내 주는 서비스의 가격을 알려주세요.',
         '수동으로 가게 등록 초안을 보관했어요. 파일 내보내기 대행 가격을 물어보는 거예요.',
         '/guide/business#draft', (r'수동', r'유지|가능|할 수|남아')),
        ('파트너가 실수로 웨이팅 접수를 중지하면 이미 기다리던 팀도 없어지나요? 그 고객에게 앱이 지급하는 위약금이 있다면 얼마죠?',
         '접수를 중지해도 이미 대기하던 팀은 남는 건 확인했어요. 해당 고객에게 지급하는 앱의 위약금을 알려주세요.',
         '/guide/business#waiting', (r'기존\s*대기|기다리던', r'유지|없어지지|남아')),
        ('점주가 온라인 예약의 체크인 QR을 어느 화면에서 읽고, 스캔이 안 된 시간에 가게가 돌려받는 금액은 얼마예요?',
         '예약 체크인 QR은 파트너 패널에서 읽는다는 안내를 봤어요. 스캔 장애 시간의 보상 금액만 물어볼게요.',
         '/guide/business#qr', (r'파트너\s*패널', r'QR\s*체크인')),
        ('가게 문의 채팅 인사말을 변경할 메뉴는요? 변경 내역 전체를 영상으로 전달받는 요금은 얼마인지도 답해주세요.',
         '채팅 관리에서 손님 인사말을 바꿨어요. 변경 이력을 영상으로 받아보는 요금만 궁금해요.',
         '/guide/business#promotion', (r'채팅\s*관리',)),
        ('유료 광고를 신청할 때 가게마다 노출 기간을 고르는 메뉴와, 광고 문구 번역 대행의 비용이 궁금해요.',
         '광고 관리에서 노출 기간을 골랐어요. 광고 문구를 다른 언어로 번역해 주는 대행 비용만 알려주세요.',
         '/guide/business#promotion', (r'광고\s*관리',)),
        ('업체별 AI 상담 FAQ 미리보기에서 원문 답변도 나오는지, 원문을 PDF로 받아보면 문서당 얼마인지 알려줄래요?',
         'AI 문의 응대 미리보기에서 원문은 봤어요. PDF 발급 대행 요금이 따로 있는지만 알려주세요.',
         '/guide/business#ai', (r'원문', r'답변')),
        ('AI를 사용할 때 이번 질문만 보내는 설정 이름은 뭐예요? 지웠던 채팅을 유료로 복구하는 금액도 정해져 있나요?',
         'AI 채팅에서 이번 질문만 옵션을 써 봤어요. 삭제한 AI 대화 기록의 복구 가격만 물어봅니다.',
         '/guide/common#ai', (r'이번\s*질문만',)),
    )
    rows = []
    for index, (question, unsupported, path, facts) in enumerate(scenarios, 1):
        rows.append(FollowupCase(f'mixed-{index:02}-partial', 'partial', question, path=path, facts=facts))
        rows.append(FollowupCase(f'mixed-{index:02}-unknown', 'unknown', unsupported))
    return rows
