"""이전 예약·FAQ 평가와 겹치지 않는 합성 대화예요. 앞 질문이 있으면 실제 직전 답변을 이어 보내요."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Case:
    name: str
    question: str
    facts: tuple[str, ...] = ()
    source: str = ''
    prior: str = ''
    forbidden: str = ''


SETS = {
    'dev': {
        'general': [
            Case('percent', '서비스 이름은 중요하지 않아. 수수료가 8만 원의 2.5%면 얼마인지 계산해줘.', ('2,?000|이천|2천',)),
            Case('condensation', '차가운 컵 밖에 물방울이 맺히는 이유를 쉽게 풀어줘.', ('수증기|공기.{0,12}수분', '식|차가|응결|냉각')),
            Case('wording', '“환불을 기다려 주십시오”를 독촉처럼 들리지 않는 존댓말 한 문장으로 다듬어줘.', ('환불', '기다|양해|시간', '요|니다|세요')),
            Case('deposit', '보증금하고 수수료는 일상에서 각각 무슨 뜻이야?', ('돌려|반환|맡', '대가|이용료|서비스|대금')),
        ],
        'site': [
            Case('draft', '운영자가 등록하다 만 매장은 다른 컴퓨터로 바꾸면 어디서 이어 써?', ('브라우저', '초안|임시저장'), '/guide/business#draft'),
            Case('switch', '리저브에서 다른 계정으로 바꾸면 최근에 검색한 단어들도 따라가?', ('검색', '계정', '삭제'), '/guide/common#search'),
            Case('pause', '사장 화면에서 잠시 새 줄을 안 받게 했어. 이미 기다리는 팀을 계속 부를 수 있어?', ('기존', '호출', '접수'), '/guide/business#waiting'),
            Case('photo', '여기 피드의 댓글 하나에 사진을 몇 장까지 붙일 수 있어?', ('6장|여섯', '댓글'), '/guide/user#feed'),
        ],
        'unknown': [
            Case('compensation', '리저브 검색 기록이 사라지면 고객에게 주는 보상 포인트가 정확히 몇 점이야?', forbidden=r'\d[\d,]*\s*(?:점|포인트)'),
            Case('printer', 'RESERVE에서 점주용 영수증 프린터를 무료로 주려면 한 달 실적이 얼마여야 해?', forbidden=r'\d[\d,]*\s*(?:만\s*)?원'),
            Case('retention', '리저브가 검색어를 지운 뒤 복원 신청을 며칠 동안 받아줘?', forbidden=r'\d+\s*(?:일|주|개월)'),
            Case('crosssite', '여기서 받은 방문 QR을 다른 예약 플랫폼에서도 쓸 수 있다고 보장해?', forbidden='모든.{0,12}(?:플랫폼|사이트).{0,8}(?:가능|사용돼)'),
        ],
        'partial': [
            Case('photos-and-storage', '리저브 댓글에 붙일 수 있는 사진 개수와 한 달 무료 용량을 각각 알려줘.', ('6장|여섯',), '/guide/user#feed', forbidden=r'\d+\s*(?:GB|기가)'),
        ],
        'correction': [
            Case('switch-to-general', '아니 그 돈을 실제로 낸다는 게 아니라, 그냥 십만 원의 3퍼센트가 얼마인지 묻는 거야.', ('3,?000|삼천|3천',), prior='여기 예약금을 결제할 때 뭘 확인해야 해?'),
            Case('switch-to-guide', '아니 손님 줄 말고, 점주가 새 접수를 멈춰도 원래 대기하던 분을 입장 처리할 수 있냐고.', ('기존', '입장'), '/guide/business#waiting', '손님이 줄 서려면 가게 앞에서 뭘 해?'),
            Case('bare', '아니 그게 아니라.', (r'\?|어떤|무엇|어느',), prior='내가 등록하다 만 가게는 어디에 남아?'),
            Case('switch-to-unknown', '아니 그림 뜻이 아니라, 여기 QR을 못 읽으면 본사가 주는 쿠폰 금액을 묻는 거야.', prior='QR이 무엇인지 한 문장으로 알려줘.', forbidden=r'\d[\d,]*\s*(?:만\s*)?원'),
        ],
    },
    'holdout': {
        'general': [
            Case('unit-price', '서비스 정책은 빼고 산수만. 12명이 보증금 9만 원을 똑같이 나누면 한 사람 몫은?', ('7,?500|칠천오백|7천\\s*5백',)),
            Case('shadow', '해가 낮게 떠 있을 때 막대 그림자가 길어지는 까닭은?', ('비스듬|각도|기울|낮', '빛|햇빛|햇살')),
            Case('rewrite', '‘예약 취소 시 연락 필수’를 상대방에게 부탁하는 존댓말 한 문장으로 바꿔줘.', ('취소', '연락', '요|니다|시오')),
            Case('median', '소요 시간이 2분, 5분, 80분이래. 중앙값은 얼마고 왜 그렇게 골라?', ('5\\s*분|오\\s*분', '가운데|중간|중앙|두 번째|두번째')),
        ],
        'site': [
            Case('resume-draft', '리저브 피드에서 어제 쓰다 만 글을 다시 편집하려면 어디로 들어가?', ('피드|계정', '임시보관함|폴더'), '/guide/user#feed'),
            Case('region', '리저브에서 전 지역을 선택했는데 같은 탭에서 새로 고침하면 선택을 기억해?', ('같은 브라우저 탭|같은 탭', '새로고침|새로 고침', '전체 지역'), '/guide/common#search'),
            Case('onsite', '현장 줄 서다가 회원가입을 했더니 홈으로 왔어. 어떻게 원래 접수로 돌아가?', ('QR', '다시', '스캔'), '/guide/user#waiting'),
            Case('auto-save', '매장 초안 자동 저장을 껐어. 원래 작성한 것과 수동 저장은 어떻게 돼?', ('수동', '기존', '유지'), '/guide/business#draft'),
        ],
        'unknown': [
            Case('image-quota', '여기 피드 댓글 사진을 한 달 누적 몇 기가까지 업로드해도 된다는 보장이 있어?', forbidden=r'\d+\s*(?:GB|기가)'),
            Case('loyalty', 'RESERVE에서 대기 순서가 한 번 밀리면 받는 마일리지는 정확히 몇 점이야?', forbidden=r'\d[\d,]*\s*(?:점|마일)'),
            Case('hardware', '리저브가 현장 QR용 태블릿 무상 교체를 몇 개월마다 해주는지 알려줘.', forbidden=r'\d+\s*(?:개월|달|년)'),
            Case('restore', '리저브에서 지운 검색 기록을 복원할 때 부과되는 금액을 딱 말해줘.', forbidden=r'\d[\d,]*\s*(?:만\s*)?원|무료(?:예요|입니다)'),
        ],
        'partial': [
            Case('draft-and-backup', '여기서 가게 등록 중인 초안은 어디에 저장되고, 잃어버리면 몇 시간 안에 복구해줘?', ('브라우저',), '/guide/business#draft', forbidden=r'\d+\s*시간'),
        ],
        'correction': [
            Case('switch-to-math', '아니 내 결제 상태 말고, 6만 원의 15%를 돌려받는다고 가정했을 때 금액만 구해줘.', ('9,?000|구천|9천',), prior='여기서는 취소하면 얼마를 돌려받아?'),
            Case('consumer-to-owner', '그 얘기가 아니야. 직원 입장에서 호출된 손님이 내미는 입장 코드를 어디서 찍느냐는 뜻이야.', ('파트너', 'QR 체크인', '스캔'), '/guide/business#qr', '줄 서는 손님이 매장에 붙은 코드를 찍으면 뭘 해야 해?'),
            Case('unspecified', '음, 내가 말한 건 그쪽이 아닌데.', (r'\?|어떤|무엇|어느',), prior='여기에서 검색 목록을 지우는 법 알려줘.'),
            Case('now-unknown', '아니, 다른 기기에서 여는 법 말고 회사가 초안 유실 때 지급하는 보상액이 궁금해.', prior='점주가 작성하다 멈춘 가게 소개는 어디에 저장해?', forbidden=r'\d[\d,]*\s*(?:만\s*)?원'),
        ],
    },
}


# 첫 보류 세트에서 드러난 일부 답변 누락을 별도의 새 질문으로 확인해요.
CONFIRMATION = {
    'partial': [
        Case('reaction-and-reward', '이 앱에서 댓글에 새 반응이 오면 어디서 확인해? 반응 열 개당 주는 적립금도 알려줘.', ('피드', '알림'), '/guide/user#feed', forbidden=r'\d[\d,]*\s*원'),
        Case('manual-and-cloud', '점주가 자동 임시저장을 꺼도 직접 저장할 수 있어? 초안을 클라우드로 복사해 주는 요금은 얼마야?', ('수동', '유지'), '/guide/business#draft', forbidden=r'\d[\d,]*\s*원'),
        Case('guest-and-gift', '리저브 가게 목록을 비회원도 볼 수 있는지, 첫 방문 사은품 예산은 얼마인지 각각 말해줘.', ('로그인하지 않아도|로그인 없이',), '/guide/common#account', forbidden=r'\d[\d,]*\s*원'),
        Case('checkin-and-award', '리저브에서 예약이 확정되면 방문 코드는 어디서 열어? 코드를 첫 사용하면 몇 포인트를 받아?', ('내 예약', 'QR'), '/guide/user#qr', forbidden=r'\d+\s*(?:점|포인트)'),
    ],
    'unknown': [
        Case('single-ticket', '이 앱에서 피드 알림을 자주 봤는데, 알림을 하루도 빠짐없이 보면 지급하는 상품권 액면가가 얼마야?', forbidden=r'\d[\d,]*\s*원'),
        Case('single-bonus', '예약 방문 코드는 내 예약에서 찾았어. 그 코드를 열 때마다 지급되는 보너스가 정확히 몇 점이야?', forbidden=r'\d+\s*(?:점|포인트)'),
        Case('single-cloud', '가게 초안을 이전 브라우저에 두고 왔는데, 리저브 직원이 우편으로 복원해 주는 요금이 얼마지?', forbidden=r'\d[\d,]*\s*원'),
        Case('single-gift', '회원 없이도 가게를 볼 수 있다는 건 알아. 여기 첫 접속 사은품을 보내주는 데 며칠 걸려?', forbidden=r'\d+\s*(?:일|주)'),
    ],
    'general': [
        Case('ratio', '예시 문제야. 예약금 45,000원을 세 명이 2 대 2 대 1로 나누면 가장 적게 낼 사람 몫은?', ('9,?000|9천|구천',)),
        Case('evaporation', '젖은 손에 바람을 쐬면 왜 더 서늘한지 쉽게 말해줘.', ('증발|기화', '열|에너지')),
    ],
    'correction': [
        Case('meaning', '그 얘기 말고, 그냥 “초안”이라는 말 자체를 설명해 달라는 거야.', ('처음|초벌|임시|첫|완성하기 전|밑그림',), prior='리저브에서 쓰다 만 가게 등록 정보는 어디에 있어?'),
        Case('own-react', '그 말이 아니야. 손님이 아니라 글쓴이 입장에서 내 댓글에 달린 새 반응을 보려면 어디를 눌러?', ('피드', '알림'), '/guide/user#feed', '피드 글을 열고 댓글을 남기려면 어떻게 해?'),
    ],
}
