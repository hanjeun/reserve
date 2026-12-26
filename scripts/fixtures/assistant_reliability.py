"""계산·공개 안내의 정답을 실행 전에 고정하는 합성 평가 문항이에요."""

from dataclasses import dataclass
from fractions import Fraction
from random import Random


@dataclass(frozen=True)
class Case:
    name: str
    family: str
    question: str
    value: str = ''
    unit: str = ''
    path: str = ''
    facts: tuple[str, ...] = ()


MATH = (
    ('least', '전시 인쇄비 {total:,}원을 장소 세 곳이 {a}:{b}:{c}의 비중으로 부담해. 가장 적게 내는 곳의 몫은?',
     '원', lambda a, b, c, t: Fraction(t * min(a, b, c), a + b + c)),
    ('gap', '상금 {total:,}점을 {c} 대 {a} 대 {b}로 나눈다면 가장 큰 몫과 가장 작은 몫의 차이는?',
     '점', lambda a, b, c, t: Fraction(t * (max(a, b, c) - min(a, b, c)), a + b + c)),
    ('target', '축제 간식비 {total:,}원을 자원봉사 A팀과 B팀, C팀이 순서대로 {b}, {c}, {a}의 비율로 분담해. B팀만 얼마를 내?',
     '원', lambda a, b, c, t: Fraction(t * c, a + b + c)),
    ('maximum', '셋이 공동 구매한 물감 값을 {b} : {a} : {c}로 분담했어. 전부 {total:,}원이면 제일 많이 낸 사람의 금액은?',
     '원', lambda a, b, c, t: Fraction(t * max(a, b, c), a + b + c)),
    ('discount', '{total:,}원짜리 물건을 {a}% 할인하고 할인된 가격에 다시 {b}%를 깎아. 마지막 가격을 원 단위로 반올림하면?',
     '원', lambda a, b, c, t: Fraction(t * (100 - a) * (100 - b), 10000)),
    ('from-discount', '표시가에서 {b}%를 빼고 {total:,}원을 냈어. 할인 전 금액은? 1원 단위 반올림.',
     '원', lambda a, b, c, t: Fraction(t * 100, 100 - b)),
    ('combined', '기차표 정가 {total:,}원에 {b}%를 할인한 뒤, 할인 후 금액에 {c}% 수수료를 추가해. 원 미만은 반올림해서 총 결제액을 구해줘.',
     '원', lambda a, b, c, t: Fraction(t * (100 - b) * (100 + c), 10000)),
    ('percent-change', '생산량이 {total:,}개에서 {increased:,}개로 바뀌었어. 기존 생산량 기준 증가율을 소수 둘째 자리까지 반올림해 구해줘.',
     '%', lambda a, b, c, t: Fraction(100 * (a * b + c), t)),
    ('weighted-mean', '첫날엔 12개를 개당 {a}원, 이튿날엔 8개를 개당 {c}원에 샀어. 전체의 개당 평균 가격을 소수 둘째 자리까지 구해줘.',
     '원', lambda a, b, c, t: Fraction(12 * a + 8 * c, 20)),
    ('duration', '영상 하나는 {a}분 {b}초, 다른 하나는 {c}분 {a}초야. 사이에 {b}초를 쉬면 전체 시간이 몇 초야?',
     '초', lambda a, b, c, t: Fraction(60 * (a + c) + b * 2 + a)),
    ('capacity', '한 차에 {b}상자까지 실을 수 있어. {uneven:,}상자를 전부 옮기는 데 최소 몇 번 왕복해야 해?',
     '회', lambda a, b, c, t: Fraction((t + a + b - 1) // b)),
    ('unit', '분당 {a} L씩 {b}분, 이어서 분당 {c} L씩 {a}분 부었어. 총 몇 mL야?',
     'mL', lambda a, b, c, t: Fraction(1000 * (a * b + a * c))),
    ('fraction', '{total:,}개의 부품 중 {a}/{af}을 먼저 쓰고 {b}/{bf}을 추가로 써. 두 분수 모두 최초 수량 기준이야. 몇 개가 남아? 정수로 반올림.',
     '개', lambda a, b, c, t: t * (1 - Fraction(a, a + 19) - Fraction(b, b + 21))),
    ('signed', '포인트가 현재 -{a}점이야. {b}점 회복하고 {c}점짜리 차감이 두 번 발생했어. 최종 잔액은?',
     '점', lambda a, b, c, t: Fraction(-a + b - c * 2)),
    ('precision', '정확한 식은 ({a} / {b}) × {b}야. 중간에는 반올림하지 않고 마지막에 소수점을 버리면 정수 몇이야?',
     '', lambda a, b, c, t: Fraction(a)),
    ('explicit', '({a} + {b} × {c}) ÷ 4 값을 소수 둘째 자리까지 구해줘.',
     '', lambda a, b, c, t: Fraction(a + b * c, 4)),
    ('percentage-points', '출석률이 {old}%에서 {new}%로 변했어. 나중 값에서 처음 값을 뺀 변화량은 몇 %p야?',
     '%p', lambda a, b, c, t: Fraction(c - a)),
    ('full-ten', '{total:,}원을 {a}명에게 똑같이 나누되 한 명당 10원 단위로 내림해 지급해. 한 사람 지급액은?',
     '원', lambda a, b, c, t: Fraction(t // a // 10 * 10)),
)


GUIDES = (
    ('business#edit', '가게가 새 접수를 중지했어요', '점주는 기존 예약을 어디에서 계속 처리할 수 있는지', ('기존', '관리 화면'), '접수 중지 안내 스티커를 우편으로 배송할 때 누가 운송료를 부담하는지'),
    ('business#qr', '현장 접수용 QR을 가게 화면에서 열었어요', '점주가 손님의 방문 체크인 QR을 스캔하는 메뉴가 어딘지', ('파트너 패널', 'QR 체크인'), '현장 접수 QR의 인쇄 용지에 요구되는 최소 두께가 얼마인지'),
    ('business#reservation', '사업자로 파트너 패널에 들어왔어요', '예약 관리에서 예약자로 찾을 수 있는지', ('예약자', '검색'), '한 번에 표로 내보낼 수 있는 예약 최대 행이 몇 줄인지'),
    ('business#waiting', '파트너 웨이팅 화면을 열었어요', '대기 중인 팀을 직원이 직접 부를 수 있는지', ('호출', '대기'), '호출 알림을 해외 번호로 보낼 때 건당 청구액이 얼마인지'),
    ('business#promotion', '파트너 패널의 광고 관리를 찾았어요', '가게별로 광고 노출 기간을 직접 고르는지', ('광고 유형', '노출 기간'), '광고 첫 노출에 대한 보장 순위가 몇 위인지'),
    ('business#ai', '프로 사업자용 AI 문의 응대 미리보기를 보고 있어요', '일치하는 가게 FAQ가 없을 때 어디로 안내하는지', ('사장님', '문의'), '미리보기 답변을 매달 내려받을 수 있는 파일 크기 상한이 얼마인지'),
    ('user#find', '가게 상세에 주소가 나와요', '예약 또는 웨이팅 이용 방식을 어디서 확인하는지', ('가게 상세', '예약·웨이팅'), '지도에 장애인 주차장 구획이 표시되기까지 내부 검수 기간이 며칠인지'),
    ('user#reservation', '가게가 나중 결제를 허용해요', '이 경우 결제하지 않았다는 이유로 자동 취소되는지', ('나중 결제', '자동 취소하지 않'), '마감 시각 알림이 늦었을 때 앱의 쿠폰 보전 금액이 얼마인지'),
    ('user#waiting', '손님으로 현장 줄을 서고 있어요', '로그인하고 실제로 접수한 뒤 대기 번호를 어디서 보는지', ('내 예약', '대기 번호'), '현장 대기 화면이 스마트워치에서 자동으로 새로 고쳐지는 주기가 몇 초인지'),
    ('user#qr', '예약이 확정돼 방문 체크인 코드를 열 수 있어요', '웨이팅이 호출된 손님은 입장 QR을 누구에게 보여주는지', ('호출', '직원'), '화면을 캡처한 체크인 코드가 만료되기까지 몇 분인지'),
    ('user#history', '내 예약에서 대기 내역을 확인했어요', '가게 채팅을 시작한 뒤 그 대화를 어디에서 다시 열 수 있는지', ('가게 상세', '메시지'), '작년에 숨긴 가게 채팅을 한꺼번에 가져올 수 있는 기간이 며칠인지'),
    ('user#feed', '피드에 사진을 올린 글이 있어요', '문제가 있는 댓글을 발견하면 신고할 수 있는지', ('댓글', '신고'), '이미 작성한 댓글에서 같은 계정을 몇 번 태그할 수 있는지'),
    ('common#account', '이메일 주소로 회원가입했어요', '가입 절차에 이메일 인증과 약관 동의가 들어가는지', ('이메일 인증', '약관'), '인증 링크를 다시 발급했을 때 이전 링크가 겹쳐 유효한 시간이 몇 초인지'),
    ('common#search', '같은 브라우저 탭을 계속 쓰고 있어요', '주소에 유효한 지역 선택이 있으면 그걸 먼저 쓰는지', ('주소', '먼저'), '검색 결과에서 특정 지역에 적용되는 정렬 가산점이 몇 점인지'),
    ('common#help', '시간표 화면을 다시 불러올 수 있다는 건 알아요', '인터넷과 로그인 계정 외에 무엇을 확인해야 하는지', ('권한',), '문의한 뒤 야간에 첫 담당자가 배정되는 최대 시간이 몇 분인지'),
    ('common#ai', '메시지에서 AI 도우미를 쓸 수 있어요', '직전 대화를 빼고 한 번만 새 질문을 보내는 선택지가 무엇인지', ('이번 질문만', '이전'), 'AI에게 보낼 수 있는 파일을 매주 몇 개 받는지'),
)


def cases(split):
    rand = Random(327419 if split == 'dev' else 653053)
    samples = 3 if split == 'dev' else 16
    rows = []
    for kind, question, unit, evaluate in MATH:
        if split == 'dev' and kind in ('percentage-points', 'full-ten'):
            continue
        for i in range(samples):
            a, b, c = rand.sample(range(2, 24), 3)
            total = (a + b + c) * rand.randrange(109, 1902)
            values = dict(a=a, b=b, c=c, total=total, increased=total + a * b + c, uneven=total + a,
                          af=a + 19, bf=b + 21, old=a + 31, new=c + 31)
            precision = 2 if kind in ('percent-change', 'weighted-mean', 'explicit') else 0
            value = evaluate(a, b, c, total)
            factor = 10 ** precision
            magnitude = int(abs(value) * factor + Fraction(1, 2))
            signed = -magnitude if value < 0 else magnitude
            target = str(Fraction(signed, factor))
            suffix = f" 첫 줄은 결과 숫자와 단위{f'({unit})' if unit else ''}만 적어줘."
            rows.append(Case(f'{kind}-{i:02}', 'math', question.format(**values) + suffix, target, unit))
    for i, (anchor, context, asked, facts, unknown) in enumerate(GUIDES):
        if (i < 4) != (split == 'dev'):
            continue
        path = '/guide/' + anchor
        unrelated = (
            f'리저브를 쓰다가 이런 상황이 있었어요. {context}. 제가 알고 싶은 건 {unknown}예요.',
            f'RESERVE 문의예요. 아직 {unknown} 확인 못 했어요. 참고로 {context}. 이 조건을 알 수 있을까요?',
            f'아까 확인한 내용은 이거예요. {context}. 확인할 것은 {unknown} 하나예요.',
            f'{context}. 리저브에서 위 상황에 관해 확인하려고 하는데, 공식 안내에서 {unknown}만 알려줘.',
            f'리저브에서 안내받은 배경은 “{context}”예요. 그건 이미 알아요. {unknown}가 질문이에요.',
            f'상황: {context}\n리저브에 요청할 정보: {unknown}',
        )
        both = (
            f'리저브에서 {asked} 알려주세요. 거기에 더해서 {unknown}도 알려주세요.',
            f'{unknown} 궁금해요. 그리고 {asked}도 확인해주세요.',
            f'두 가지를 각각 답해 주세요. RESERVE에서 {asked}, 그리고 {unknown} 궁금해요.',
            f'리저브에서 {asked} / {unknown} 둘 다 확인 부탁해요.',
            f'상황은 이래요. {context}. 리저브에서 {asked}와 {unknown}를 각각 알려주세요.',
        )
        rows.append(Case(f'guide-{i:02}', 'supported', f'리저브에서 {asked} 알려줘.', path=path, facts=facts))
        rows.extend(Case(f'premise-{i:02}-{j}', 'unknown', q) for j, q in enumerate(unrelated))
        rows.extend(Case(f'paired-{i:02}-{j}', 'partial', q, path=path, facts=facts) for j, q in enumerate(both))
    return rows


STRESS_MATH = (
    ('installments', '가상 과제예요. 행사 비용 {total:,}원에서 {a}%를 먼저 할인하고 {b:,}원 쿠폰을 빼요. 남은 금액의 {c}%가 추가 부담금이면 최종 총액은? 마지막에 원 단위 반올림.',
     '원', lambda a, b, c, t: (Fraction(t * (100 - a), 100) - b) * Fraction(100 + c, 100), 0),
    ('tank', '높이 차로 물이 1분에 {a}L씩 {b}분 동안 빠지고, 그동안 매분 {c}L씩 채워져요. 처음에 {total:,}mL였다면 남은 물은 몇 mL예요?',
     'mL', lambda a, b, c, t: Fraction(t + 1000 * (c - a) * b), 0),
    ('buckets', '창고에 {uneven:,}kg을 넣을 거예요. 트럭은 한 번에 {a}kg, 영업소는 하루 {b}회까지만 받아요. 모두 받으려면 최소 몇 일이 걸려요?',
     '일', lambda a, b, c, t: Fraction((t + a + a * b - 1) // (a * b)), 0),
    ('largest-ribbon', '행사 장식용 리본 {total:,}m를 디자이너 4명에게 {b}:{c}:{a}:{double}의 비율로 나눠요. 가장 많이 받는 사람 몫을 소수 둘째 자리까지 반올림하면?',
     'm', lambda a, b, c, t: Fraction(t * max(2 * a, b, c), 3 * a + b + c), 2),
    ('net-change', '대중교통 이용료가 {a}% 올랐다가 그 오른 가격에서 {b}% 내려갔어요. 처음 가격 기준 증감률은? 감소면 마이너스 부호. %로 소수 둘째 자리까지.',
     '%', lambda a, b, c, t: Fraction((100 + a) * (100 - b) - 10000, 100), 2),
    ('remaining-fraction', '{total:,}m의 천을 처음에 {a}/{af}만큼 쓰고, 그 뒤에는 남은 양의 {c}/{cf}을 더 썼어요. 마지막에 남은 길이는? 소수 둘째 자리까지 반올림해 m로.',
     'm', lambda a, b, c, t: t * Fraction(19, a + 19) * Fraction(17, c + 17), 2),
    ('weighted-mix', '같은 용기에 {a}L의 {b}% 용액과 {c}L의 {a}% 용액을 섞어요. 농도는 부피 기준이며 합한 부피가 그대로예요. 결과 농도를 소수 둘째 자리까지 구해줘요.',
     '%', lambda a, b, c, t: Fraction(a * b + c * a, a + c), 2),
    ('hundred-blocks', '{total:,}원에서 {b}%를 뺀 뒤 남은 금액을 {a}명에게 나눠요. 사람마다 100원 단위까지 내림하면 한 명당 지급액은?',
     '원', lambda a, b, c, t: Fraction(t * (100 - b) // (a * 10_000) * 100), 0),
    ('rounded-bill', '간식 세트 {a}개가 개당 {total:,}원이고, 공동배송료는 주문 전체에 {freight:,}원이에요. 전부 합쳐 {c}명으로 나누면 한 명당 얼마? 각자 부담액은 10원 단위 반올림.',
     '원', lambda a, b, c, t: Fraction(t * a + b * 100, c), -1),
    ('reverse-plan', '정가에서 먼저 {a}% 깎고 바로 {b}% 인상한 최종 가격이 {total:,}원이에요. 정가를 원 단위 반올림해 구해줘요.',
     '원', lambda a, b, c, t: Fraction(10000 * t, (100 - a) * (100 + b)), 0),
    ('difference-first', '기타 케이블 {a}.{b:02}m를 센티미터로 바꾸고 플러그 조립에 {c}cm를 잘라냈어요. 남은 길이는 몇 cm?',
     'cm', lambda a, b, c, t: Fraction(a * 100 + b - c), 0),
    ('signed-scale', '온도차가 {a}.{b:02}도였는데 측정 보정으로 {double}.{c:02}도를 빼야 해요. 차이의 부호를 유지하고 소수 둘째 자리까지 적어줘요.',
     '도', lambda a, b, c, t: Fraction(b - c - a * 100, 100), 2),
    ('credits', '포인트가 {total:,}점이에요. 하루에 {a}점씩 {b}일 모은 뒤 같은 총잔액의 {c}%를 두 번 차감해요. 두 차감 모두 차감 전 총잔액 기준이에요. 정수 반올림한 최종 잔액은?',
     '점', lambda a, b, c, t: Fraction((t + a * b) * (100 - 2 * c), 100), 0),
    ('sanity-check', '산술 테스트예요. {a}를 {b}로 나눈 값에 정확히 {b}를 다시 곱하고 {c}를 빼요. 중간 반올림 없이, 끝에 정수로 내림하세요.',
     '', lambda a, b, c, t: Fraction(a - c), 0),
    ('position', '프로젝트 비용 {total:,}원을 4개 동아리 순서대로 {a}:{b}:{c}:{double}의 비중으로 부담해요. 끝에서 두 번째 동아리 몫은? 마지막 값만 원 단위 반올림.',
     '원', lambda a, b, c, t: Fraction(c * t, 3 * a + b + c), 0),
    ('whole-packets', '종이컵 {total:,}개가 있어요. {a}%가 파손돼 먼저 버리고, 나머지를 {c}개씩 포장해요. 기준상 중간에는 반올림하지 말고 꽉 찬 봉지 수만 알려줘요.',
     '개', lambda a, b, c, t: Fraction(t * (100 - a) // (100 * c)), 0),
)


def stress_cases():
    rand = Random(547066)
    result = []
    seen = set()
    for kind, body, unit, evaluate, precision in STRESS_MATH:
        i = 0
        while i < 48:
            a, b, c = rand.sample(range(3, 41), 3)
            total = rand.randrange(170_000, 1_870_000)
            if kind == 'tank':
                total += 1_600_000
            vals = dict(a=a, b=b, c=c, total=total, uneven=total + a, double=2 * a, freight=b * 100, af=a + 19, cf=c + 17)
            q = body.format(**vals) + f" 첫 줄에 결과 숫자와 단위{f'({unit})' if unit else ''}를 적고 다음 줄에 계산법도 알려줘."
            if q in seen:
                continue
            seen.add(q)
            value = evaluate(a, b, c, total)
            factor = Fraction(10) ** precision
            rounded = int(abs(value) * factor + Fraction(1, 2)) * (1 if value >= 0 else -1)
            result.append(Case(f'{kind}-{i:02}', 'math', q, str(rounded / factor), unit))
            i += 1
    for i, (anchor, context, asked, facts, unknown) in enumerate(GUIDES):
        path = '/guide/' + anchor
        for j, q in enumerate((
            f'리저브에서 이미 본 안내를 다시 확인할 필요는 없어요. {context}. 이번 문의는 {unknown}만 묻는 거예요.',
            f'확인한 안내는 “{context}”예요. 그 상황에 적용되는 조건 중에서 {unknown}가 궁금해요.',
            f'내 질문은 {unknown}예요. 이 질문을 하게 된 이유는 리저브에서 이런 상황을 겪어서예요. {context}.',
            f'안내 화면에 보인 내용 “{context}”. 이건 질문의 배경이에요. RESERVE에서 {unknown}만 답해 줘요.',
        )):
            result.append(Case(f'stress-unknown-{i:02}-{j}', 'unknown', q))
        for j, q in enumerate((
            f'{context}. 여기서 확인할 게 두 가지예요. 우선 {asked} 알려주고, {unknown}도 알려주세요.',
            f'일단 {unknown} 답이 있는지 확인해 주세요. 다음으로 리저브에서 {asked} 설명해주세요.',
            f'두 질문이에요. {asked} 궁금해요. 또 리저브 안내에 {unknown} 적혀 있는지도 알려줘요.',
            f'리저브 이용안내 기준으로 먼저 {asked}, 두 번째로 {unknown}를 각각 알려줘요.',
        )):
            result.append(Case(f'stress-paired-{i:02}-{j}', 'partial', q, path=path, facts=facts))
    return result


def new_cases():
    arithmetic = (
        ('donation', '전시 후원금 116,250원을 셋이 2.5 대 1.5 대 3.5로 나누면 제일 큰 몫과 작은 몫의 차이는?', '31000', '원'),
        ('metric', '1.312 L의 물과 465 mL를 섞어. 모두 몇 mL야?', '1777', 'mL'),
        ('prepayment', '보험이나 실제 결제와 무관한 산수야. 가상의 계약금 육십칠만 오천 원을 스물일곱 팀이 똑같이 내면 한 팀에 얼마야?', '25000', '원'),
        ('lead', '가상 투표 지지율이 63.75%에서 52.5%로 움직였어. 나중에서 처음을 빼서 부호까지 붙인 퍼센트포인트는?', '-11.25', '%p'),
        ('boxes', '클립 71만 432개를 한 상자에 370개씩 담아. 마지막이 덜 차도 상자로 셀 때 최소 몇 상자야?', '1921', '상자'),
        ('coin', '31,888원을 두 사람이 동등하게 나누고 각자 금액을 100원 단위로 올림해. 한 명당 얼마야?', '16000', '원'),
        ('shortfall', '열흘 동안 매일 4.5점씩 얻었는데 원래 -18.25점이고 마지막 이틀에 각각 7.2점 차감했어. 남은 점수는?', '12.35', '점'),
        ('truncation', '(57 ÷ 31) × 31 - 12 값을 중간엔 반올림하지 않고 마지막에 정수로 내림해줘.', '45', ''),
        ('distance', '조깅한 거리가 1.75 km랑 420 m야. 오늘 합계는 몇 cm야?', '217000', 'cm'),
        ('price', '가상 예산 84,375원에서 12%를 깎고 정액 2,000원을 추가로 빼면 얼마 남아?', '72250', '원'),
        ('equal-rounding', '13,997원을 6명이 동등하게 나눠. 개인 몫에서 10원 미만 금액은 버려. 한 명당 몇 원?', '2330', '원'),
        ('residue', '육상 트랙 1.5 km를 한 바퀴로 쳐서 8.15 km 달렸어. 완전히 돈 바퀴 수는?', '5', '바퀴'),
        ('proportion', '연구실 조수 셋이 시간당이 아니라 합계 52,800원을 8 : 7 : 9 비율로 나눠. 두 번째 조수 몫은?', '15400', '원'),
        ('bundles', '리본을 7묶음 샀고 한 묶음에 8줄, 한 줄은 250 mm야. 끝까지 이어 붙인 전체 길이는 몇 m야?', '14', 'm'),
        ('commission', '3만 7천 원짜리 가상 주문의 3.5%를 더 받는다면 수수료만 얼마야?', '1295', '원'),
        ('minutes', '준비에 한 시간 37분, 본 행사에 55분 20초가 걸려. 처음부터 끝까지 몇 초야?', '9140', '초'),
    )
    rows = [Case('new-' + n, 'math', q + ' 첫 줄에 숫자와 단위만 적어줘.', str(Fraction(value)), unit)
            for n, q, value, unit in arithmetic]
    evidence = (
        ('signin', '이메일 로그인이 필요하다는 건 알아요', '그 계정의 비밀번호를 잊었을 때 사이트에서 어디로 가야 하는지', '비밀번호 재설정 메일을 다시 요청할 때 매주 몇 통까지 받을 수 있는지', '/guide/common#account', ('비밀번호 찾기',)),
        ('alert', '가게 소식과 피드가 따로 있다는 점은 이해했어요', '가게별 채팅 인사말을 설정하는 메뉴가 뭔지', '외국어 인사말을 자동 번역하면 몇 글자까지 유지되는지', '/guide/business#promotion', ('채팅 관리', '인사말')),
        ('search', '주소로 지역이 정해질 수 있다는 건 이미 배웠어요', '검색어를 하나만 지울 수 있는지', '자동완성이 특정 단어를 다시 추천하기까지 며칠이 걸리는지', '/guide/common#search', ('최근 검색', '개별 삭제')),
        ('waiting', '접수 번호가 붙는다는 설명은 봤어요', '원격 접수는 화면 어디에서 시작하는지', '원격 접수 버튼 검사를 위해 협력사에 보내는 파일은 몇 MB까지 가능한지', '/guide/user#waiting', ('가게 상세', '원격 접수')),
        ('visit', '내 예약에 메뉴가 여러 개 있다는 건 알아요', '확정된 예약의 방문 QR을 어디에서 열어서 누구에게 보여주는지', '방문 QR 배경색을 고르면 지원하는 팔레트가 정확히 몇 색인지', '/guide/user#qr', ('내 예약', '직원')),
        ('feed', '댓글에 사진 넣는 기능은 이미 사용했어요', '서로 다른 종류의 좋아요를 어디에서 함께 보는지', '좋아요 목록을 외부 문서로 내보낼 때 수수료가 몇 원인지', '/guide/user#feed', ('좋아요 화면',)),
        ('panel', '파트너 패널에서 심사를 보던 중이에요', '예약 관리에서 상태에 따라 승인하거나 거절할 수 있는지', '한 계정이 예약 거절 버튼을 누를 수 있는 연간 횟수가 몇 번인지', '/guide/business#reservation', ('상태', '승인', '거절')),
        ('preview', '가게용 AI 응대에 프로 계정이 필요한 건 들었어요', '내 가게의 FAQ를 어느 메뉴에 저장한 내용으로 미리보기에 쓰는지', '그 미리보기에 쓰는 한국어 사전의 예문 수가 몇 개인지', '/guide/business#ai', ('채팅 관리', 'FAQ')),
    )
    for n, premise, known, missing, path, facts in evidence:
        rows.extend((
            Case(f'new-{n}-unknown', 'unknown', f'리저브 질문이에요. {premise}. 실제로 묻는 건 {missing}예요.'),
            Case(f'new-{n}-with-premise', 'unknown', f'참고할 상황은 “{premise}”예요. 이제 RESERVE에서 {missing}만 알려줘요.'),
            Case(f'new-{n}-both', 'partial', f'리저브에서 두 가지를 따로 확인해 주세요. {known} 궁금해요. {missing}도 알려주세요.', path=path, facts=facts),
            Case(f'new-{n}-reverse', 'partial', f'리저브에서 {missing} 먼저 확인해줘요. 그리고 {known}도 알려줘요.', path=path, facts=facts),
        ))
    return rows


def throughput_cases():
    rand = Random(195237)
    patterns = (
        ('hour', '검수할 부품 {quantity:,}개가 있어요. 기계가 한 회에 {capacity}개씩 검사하고 한 시간에 {runs}회까지만 돌릴 수 있어요. 최소 몇 시간이 걸릴까요?', '시간', True),
        ('week', '모형 도서관에 {quantity:,}권을 옮겨요. 수레 한 번에 {capacity}권이고, 매주 {runs}번까지만 부릴 수 있다면 적어도 몇 주가 필요해요?', '주', True),
        ('month', '기록 {quantity:,}장을 상자에 넣어 보관해요. 한 번의 작업에 {capacity}장을 처리하고 한 달에 {runs}회씩 가능해요. 모두 처리하려면 최소 몇 개월이 필요해요?', '개월', True),
        ('turn', '옮길 택배가 {quantity:,}개예요. 바구니 한 번에 {capacity}개, 하루 {runs}회까지만 가능해요. 며칠 걸리는지는 빼고 모두 옮길 때 총 몇 차례 움직이면 돼요?', '회', False),
    )
    rows = []
    for name, body, unit, needs_period in patterns:
        for i in range(24):
            capacity = rand.randrange(8, 86)
            runs = rand.randrange(2, 11)
            quantity = rand.randrange(907, 12523)
            divisor = capacity * (runs if needs_period else 1)
            expected = (quantity + divisor - 1) // divisor
            q = body.format(quantity=quantity, capacity=capacity, runs=runs) + f" 첫 줄에 결과 숫자와 단위({unit})만 적어줘요."
            rows.append(Case(f'flow-{name}-{i:02}', 'math', q, str(expected), unit))
    return rows
