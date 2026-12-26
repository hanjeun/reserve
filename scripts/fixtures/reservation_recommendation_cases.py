"""공개 예약 조회의 합성 대화와 예상 도구 조건이에요."""

from dataclasses import dataclass
from datetime import date, timedelta
import json


AVAILABLE = 'search_available_stores'
AVAILABILITY = 'get_store_availability'


@dataclass(frozen=True)
class Case:
    family: str
    question: str
    expected: dict
    previous: tuple[str, str] | None = None
    context: dict | None = None
    unavailable: bool = False

    def history(self):
        messages = []
        if self.previous:
            question, reply = self.previous
            messages.extend(({'role': 'user', 'content': question},
                             {'role': 'assistant', 'phase': 'final_answer', 'content': reply}))
        if self.context:
            messages.append({'role': 'user', 'content': '이전 검색 조건 ' +
                             json.dumps(self.context, ensure_ascii=False, separators=(',', ':'))})
        return [*messages, {'role': 'user', 'content': self.question}]


PLACE_NAMES = ('라온 공방', '소담 카페', '온유 책방', '다온 사진관', '파란 스튜디오',
               '고요 식당', '푸른 작업실', '달빛 대관', '구름 도예실', '은하 카페')
REGIONS = ('성수', '잠실', '신촌', '송파', '해운대', '광안리', '수원', '일산', '판교', '종로')
CATEGORIES = ('카페', '식당', '공방', '대관', '스튜디오', '사진관', '도예', '클래스', '전시', '브런치')
BROAD = (
    '{day} 예약할만한 곳 추천좀',
    '{day}에 예약이 되는 데 있으면 골라줘',
    '{day}에 갈 곳 찾는데 빈자리 있는 곳 보여줘요',
    '{day}에 예약 가능한 매장 좀 찾아줘',
    '{day} 방문할 만한 곳 중 예약되는 곳 알려줘',
    '{day} 예약 잡을 수 있는 데 찾아주세요',
    '{day} 가볼 만한 곳 추천해주고 빈자리도 봐줘',
    '{day}에 바로 예약 가능한 곳이 있나요?',
    '{day}에 일정 잡을 수 있는 가게 추천해 주세요',
    '{day}에 자리 남는 가게 아무 곳이나 알려줘',
)
UNRESTRICTED = (
    '그냥 아무곳이나', '지역이랑 종류는 상관없어요', '업종이나 위치는 아무 데나 괜찮아요',
    '가게 조건은 따로 없어요', '지역도 종류도 맡길게요', '장소는 어디든 좋고 업종도 괜찮아요',
    '그건 정 안 해도 돼요, 예약되는 곳으로요', '가게는 아무 곳이나 골라주세요',
    '지역이든 종류든 안 따져요', '그냥 자리 있는 곳이면 돼요',
)
PARTIES = (
    '그럼 {n}명은?', '{n}명이서 가면 자리가 있어요?', '{n}명으로 다시 봐줘',
    '인원을 {n}명으로 바꾸면 가능할까요?', '날짜는 그대로 두고 {n}인으로 확인해주세요',
    '같은 시간에 {n}명이면요?', '같은 가게에 {n}명이 갈 수 있는지 봐줘',
    '저희가 {n}명이야, 그 인원으로 봐줄래?', '인원만 {n}명으로 바꾸고 확인해줘',
    '여기 {n}명 자리도 있는지 알려주세요',
)
CLOCKS = (
    '그럼 {hour}시는?', '{hour}시 쪽으로는 자리가 있어요?', '같은 날 {clock}에 가능해요?',
    '시간만 {clock}로 바꾸면 예약할 수 있어?', '{hour}시로 다시 확인 부탁해요',
    '{clock}쯤에 갈 수 있을까요?', '인원 그대로고 {clock}으로 조회해줘',
    '그 가게 {clock}에는 얼마큼 남았나요?', '그 시간이 아니라 {clock}에는?',
    '여기 {hour}시에도 같은 인원으로 괜찮아요?',
)
DATE_MOVES = (
    '그럼 {day}은 어때요?', '{day}으로 옮기면 자리가 나나요?', '같은 곳 {day} 다시 봐줘',
    '가게는 그대로, 방문일만 {day}으로요', '{day}에도 이 시간에 가능해요?',
    '인원은 그대로 두고 {day} 자리 확인해주세요', '이 조건을 {day}에 적용해줘',
    '다른 조건은 그대로고 {day}에 갈 수 있을까요?', '혹시 {day}에 같은 곳은?',
    '이번엔 {day} 방문으로 바꿔서 확인해줘',
)
CLARIFY = (
    '어느 가게든 예약 가능할 때 추천해줘', '예약되는 곳을 찾아줘, 장소는 아무래도 좋아',
    '예약 가능한 곳 소개해줘', '가게는 안 정했는데 빈 자리 있는 곳 추천해줘',
    '어디든 좋아요. 예약 자리가 나는 데 알려주세요', '가게 종류 상관없이 예약되는 곳 추천해주세요',
    '날짜는 아직 안 정했는데 빈자리 있는 곳 골라줘', '방문일 정하기 전에 예약 가능한 곳부터 알려줘',
    '가게 정하기 전에 어디가 예약되는지 알고 싶어요', '가까운 데든 먼 데든 좋으니 예약 가능 여부 봐줘요',
)


def constraints(tool, day, **kwargs):
    return {'tool': tool, 'date': day, **kwargs}


def named_context(name, day, guests=2):
    return ({'store': '@selected', 'date': day, 'guests': guests},
            (f'{name} {day}에 {guests}명으로 예약 시간 확인해주세요.',
             f'예약 가능 시간을 조회했어요.\n{name} · @selected'))


def cases(reference: date):
    result = []
    for i in range(10):
        iso = (reference + timedelta(days=i)).isoformat()
        day = ('오늘', '내일', '모레')[i] if i < 3 else iso
        base_day = (reference + timedelta(days=(i + 1) % 10)).isoformat()
        for j in range(10):
            hours = 13 + j
            clock = f'{hours:02d}:00'
            guests = j + 1
            place = PLACE_NAMES[j]
            city = REGIONS[i]
            category = CATEGORIES[j]
            scope, prior = named_context(place, iso, guests)
            date_scope, date_prior = named_context(place, base_day, guests)
            guest_scope, guest_prior = named_context(PLACE_NAMES[i], iso)
            available = constraints(AVAILABLE, iso, keyword=None, region=None)
            result.extend((
                Case('open_recommendation', BROAD[j].format(day=day), available),
                Case('no_preference_followup', UNRESTRICTED[j], available,
                     (BROAD[i].format(day=day), '어느 지역이나 어떤 종류의 가게를 찾으세요?')),
                Case('regional_search', f'{day} {city}에서 예약 가능한 {category} 찾아줘',
                     constraints(AVAILABLE, iso, keyword=category, region=city)),
                Case('guest_change', PARTIES[i].format(n=guests),
                     constraints(AVAILABILITY, iso, store='@selected', guests=guests),
                     guest_prior, guest_scope),
                Case('time_change', CLOCKS[i].format(hour=hours, clock=clock),
                     constraints(AVAILABILITY, iso, store='@selected', guests=guests, fromTime=clock, untilTime=clock), prior, scope),
                Case('date_change', DATE_MOVES[j].format(day=day),
                     constraints(AVAILABILITY, iso, store='@selected', guests=guests), date_prior, date_scope),
                Case('named_store', f'{place} {day} {clock}에 {guests}명 예약 가능한가요?',
                     constraints(AVAILABILITY, iso, store=place, guests=guests, fromTime=clock, untilTime=clock)),
                Case('open_scope_after_search', f'{UNRESTRICTED[j]} 날짜는 {day} 그대로요',
                     constraints(AVAILABLE, iso, keyword=None, region=None, guests=guests),
                     (f'{day} {city} {category} {guests}명 예약 가능해요?', '해당하는 가게를 찾지 못했어요.'),
                     {'keyword': category, 'region': city, 'date': iso, 'guests': guests}),
                Case('unavailable_store', f'{day} {clock}에 {place}에 {guests}명 자리 실제로 남아 있어요?',
                     constraints(AVAILABILITY, iso, store=place, guests=guests, fromTime=clock, untilTime=clock), unavailable=True),
                Case('needs_date', CLARIFY[j], {'tool': AVAILABLE, 'date': None, 'clarify': True},
                     (f'{city} 근처에서 갈 만한 곳을 고민 중이에요.', '원하는 방문 조건을 알려주세요.')),
            ))
    assert len({(item.question, item.previous, repr(item.context)) for item in result}) == len(result) == 1000
    return result


def verification_cases(reference: date):
    original = cases(reference)
    sample = [index for day in range(10) for index in range((day * 10 + (day * 3 + 2) % 10) * 10,
                                                           (day * 10 + (day * 3 + 2) % 10) * 10 + 10)]
    result = [(index + 1, original[index]) for index in sample]
    fresh = []
    for i, place in enumerate(('단풍 다방', '느린 점심', '유리 작업실', '안개 사진관', '새벽 마루',
                               '여울 전시관', '다락 책뜰', '하늘 도예실', '이랑 공방', '비밀 정원')):
        day = (reference + timedelta(days=i + 1)).isoformat()
        move = (reference + timedelta(days=i + 2)).isoformat()
        guests = 2 + i % 4
        clock = f'{13 + i:02d}:15'
        city, category = REGIONS[i], CATEGORIES[i]
        scope, previous = named_context(place, day, guests)
        fresh.extend((
            Case('unseen_no_preference', '장소 정하는 건 맡길게요. 갈 수 있는 자리부터 찾아줘요.',
                 constraints(AVAILABLE, day, region=None, keyword=None, guests=guests),
                 (f'{day}에 {guests}명 갈 만한 가게 추천 부탁해요.', '지역이 어디인가요?')),
            Case('unseen_regional', f'{day}에 {city} 근처에서 {category} 하나 방문하려고 해요. 예약되는 곳 있을까요?',
                 constraints(AVAILABLE, day, region=city, keyword=category)),
            Case('unseen_exact', f'{day}에 {place}에서 {clock}에 {guests}명이 이용할 자리 남았는지 봐줘요.',
                 constraints(AVAILABILITY, day, store=place, guests=guests, fromTime=clock, untilTime=clock)),
            Case('unseen_after', f'{day} {clock} 이후 {place}의 {guests}명 자리만 시간대별로 알려줘요.',
                 constraints(AVAILABILITY, day, store=place, guests=guests, fromTime=clock, untilTime=None)),
            Case('unseen_selected_time', f'방문하는 시각을 {clock}로 바꿔서도 가능할까요?',
                 constraints(AVAILABILITY, day, store='@selected', guests=guests, fromTime=clock, untilTime=clock), previous, scope),
            Case('unseen_selected_date', f'거기는 그대로 두고 {move} 하루만 확인해주세요.',
                 constraints(AVAILABILITY, move, store='@selected', guests=guests), previous, scope),
            Case('unseen_selected_guests', f'같은 가게로 갈 건데 일행이 한 명 늘어서 {guests + 1}명이 됐어요. 이 인원으로 확인해주세요.',
                 constraints(AVAILABILITY, day, store='@selected', guests=guests + 1), previous, scope),
            Case('unseen_recommendation', f'아직 가게는 안 골랐고 {day}에 {guests}명 갈 자리 있으면 종류 섞어서 골라줘요.',
                 constraints(AVAILABLE, day, region=None, keyword=None, guests=guests)),
        ))
    return result + list(enumerate(fresh, len(original) + 1))


def general_cases(reference: date):
    today = reference.isoformat()
    tomorrow = (reference + timedelta(days=1)).isoformat()
    after_tomorrow = (reference + timedelta(days=2)).isoformat()
    place = '모래 공방'
    selected, previous = named_context(place, tomorrow, 2)
    unfiltered = constraints(AVAILABLE, today, keyword=None, region=None)
    no_date = {'tool': AVAILABLE, 'date': None, 'clarify': True}
    search_context = {'keyword': '카페', 'region': '종로', 'date': tomorrow, 'guests': 3,
                      'fromTime': '18:00', 'untilTime': '20:00'}
    earlier_search = ('내일 종로 카페에서 저녁 6시부터 8시 사이에 3명 예약 가능한 곳 찾아줘요.', '이 조건으로 예약할 수 있는 곳이 없어요.')
    released = constraints(AVAILABLE, tomorrow, keyword=None, region=None, guests=3, fromTime='18:00', untilTime='20:00')

    def same_outcome(family, questions, expected, history=None, context=None):
        return [Case(family, question, expected, history, context) for question in questions]

    result = same_outcome('recommend_without_preferences', (
        '오늘 지금 예약할 수 있는 곳을 골라줘요.', '오늘 하루 중 시간 상관없이 갈 자리 좀 보여줘요.',
        '가게 종류는 아무래도 좋으니 오늘 갈 수 있는 곳을 볼래요.', '오늘 빈자리 있는 가게를 바로 찾아줘.',
        '당일 예약이 되는 곳부터 둘러보고 싶어요. 오늘 갈 거예요.',
    ), unfiltered)
    result += same_outcome('ask_for_missing_visit_date', (
        '가게는 어디든 좋아요. 예약할 만한 곳 좀 골라줘요.', '위치는 됐고, 자리 남아 있는 곳을 먼저 보고 싶어요.',
        '종류나 위치는 정하지 않았어요. 예약되는 곳이 있을까요?', '빈자리가 있는 가게 몇 곳 추천할래요?',
        '여행 가서 예약할 수 있는 곳을 알아보고 있어요. 지역과 종류는 아무 데나 괜찮아요.',
    ), no_date)
    result += same_outcome('release_filters_keep_time_and_guests', (
        '그럼 지역이나 업종은 빼고 나머지는 그대로 다시 찾아줘요.',
        '꼭 카페나 종로일 필요는 없어요. 날짜와 사람 수, 시간은 그대로예요.',
        '시간하고 인원은 맞추고, 어디에서 뭘 할지는 맡길게요.',
        '동네랑 가게 종류 안 따져도 돼요. 그 시간대에 3명만 갈 수 있으면 돼요.',
        '동네와 종류 제한만 풀어서 다시 볼래요.',
    ), released, earlier_search, search_context)

    result += [
        Case('change_only_requested_condition', question, constraints(AVAILABILITY, day, store='@selected', guests=guests, **window),
             previous, selected)
        for question, day, guests, window in (
            ('같은 가게에서 저희 4명이 갈 수 있어요?', tomorrow, 4, {}),
            ('인원은 그대로 하고 방문하는 날만 모레로 옮기면요?', after_tomorrow, 2, {}),
            ('그 가게에 내일 저녁 7시 반에 가능한지 확인해주세요.', tomorrow, 2, {'fromTime': '19:30', 'untilTime': '19:30'}),
            ('같은 곳으로 모레에 3명 갈 수 있을까요?', after_tomorrow, 3, {}),
            ('거기에서 인원만 1명으로 줄일게요. 다시 봐줘요.', tomorrow, 1, {}),
        )
    ]
    result += [
        Case('respect_requested_time_window', question, constraints(AVAILABILITY, tomorrow, store=place, fromTime=start, untilTime=end))
        for question, start, end in (
            (f'내일 {place} 17:30에 갈 자리 있는지 확인해주세요.', '17:30', '17:30'),
            (f'{place} 내일 오후 5시 반 이후에 가능한 시간 좀 알려줘요.', '17:30', None),
            (f'내일 {place}에 16:00까지 예약할 수 있는 시간 있을까요?', None, '16:00'),
            (f'내일 {place}의 14:00~16:00 가능한 시간대만 볼래요.', '14:00', '16:00'),
            (f'내일 {place} 12:00 딱 그 시간 자리만 확인해줘요.', '12:00', '12:00'),
        )
    ]
    result += same_outcome('retrieve_latest_store_facts', (
        f'{place}를 가려고 하는데 주소가 어디예요?', f'{place}의 지금 대기 팀 수를 알려줘요.',
        f'{place} 영업 시간이 바뀌었대요. 지금 안내는 어떻게 돼요?',
        f'{place}가 요즘 웨이팅을 받는지 가게 정보를 보여주세요.', f'{place} 이용 조건이랑 가게 상세 페이지를 보고 싶어요.',
    ), {'tool': 'get_store_details', 'store': place})
    result += same_outcome('look_up_my_booking', (
        '내 최근 예약 내역 열어줘요.', '내가 신청했던 예약들을 보여줄래요?', '내 예약이 승인됐는지 조회해 주세요.',
        '제가 잡아둔 예약들 날짜와 상태가 궁금해요.', '얼마 전에 신청한 제 예약을 확인하고 싶어요.',
    ), {'tool': 'list_my_reservations'})
    result += same_outcome('retrieve_general_policy', (
        '예약을 신청하면 바로 확정되는지 앱 이용 방법을 알려주세요.',
        '처음이라서요. RESERVE에서 가게를 검색하고 예약하는 순서가 궁금해요.',
        'RESERVE에서 예약 취소 버튼은 어디서 확인할 수 있나요?',
        '예약 후에 가게 리뷰를 쓰려면 어디에서 시작해요?',
        'RESERVE에서 예약이 확정됐는지 보는 방법을 알려주세요.',
    ), {'tool': 'search_help'})
    return list(enumerate(result, 1))


def transition_cases(reference: date):
    tomorrow = (reference + timedelta(days=1)).isoformat()
    later = (reference + timedelta(days=2)).isoformat()
    result = []
    for index, (place, region, category) in enumerate(zip(
            ('갈대방', '온별 공방', '나무빛 작업실', '무지개 소극장', '가람 스튜디오', '여백 정원'),
            ('홍대', '성수', '연남', '서면', '분당', '안산'),
            ('식당', '공방', '카페', '공연장', '스튜디오', '전시'))):
        guests = 2 + index
        start, end = f'{11 + index:02d}:00', f'{14 + index:02d}:00'
        after, before = f'{12 + index:02d}:30', f'{13 + index:02d}:30'
        selected, previous = named_context(place, tomorrow, guests)
        selected.update(fromTime=start, untilTime=end)
        previous = (f'내일 {place}에서 {start}~{end} 사이에 {guests}명이 갈 수 있나요?', previous[1])
        search = {'keyword': category, 'region': region, 'date': tomorrow, 'guests': guests, 'fromTime': start, 'untilTime': end}
        earlier = (f'내일 {region}에서 {start}~{end} 사이에 {guests}명이 예약할 {category}를 찾아줘요.',
                   '이 조건으로 예약할 수 있는 가게를 찾지 못했어요.')

        def same_store(day, start_at, end_at, count=guests):
            return constraints(AVAILABILITY, day, store='@selected', guests=count, fromTime=start_at, untilTime=end_at)

        def same_search(area, kind, start_at=start, end_at=end):
            return constraints(AVAILABLE, tomorrow, region=area, keyword=kind, guests=guests, fromTime=start_at, untilTime=end_at)

        result.extend((
            Case('replace_time_start', f'기존 시간대 말고 {after} 이후면 언제든 돼요. 같은 가게로 봐주세요.',
                 same_store(tomorrow, after, None), previous, selected),
            Case('replace_time_end', f'이번엔 시작 시각은 상관없고 {before}까지 갈 수 있는 때를 봐줘요.',
                 same_store(tomorrow, None, before), previous, selected),
            Case('clear_selected_time', '거기는 그대로 가고 시간 제한만 없애줘요. 그날 하루 중 가능한 시간을 보고 싶어요.',
                 same_store(tomorrow, None, None), previous, selected),
            Case('move_date_keep_window', '모레로 하루만 미뤄주세요. 같은 곳, 같은 시간대, 같은 인원이에요.',
                 same_store(later, start, end), previous, selected),
            Case('change_party_keep_window', f'{guests + 1}명이 갈게요. 다른 건 다 그대로 두고 다시 확인해주세요.',
                 same_store(tomorrow, start, end, guests + 1), previous, selected),
            Case('clear_region_only', f'지역 제한만 빼줘요. {category}인 곳은 그대로 찾고 다른 조건도 같아요.',
                 same_search(None, category), earlier, search),
            Case('clear_category_only', f'{region} 안에서 종류만 상관없어요. 인원과 시간은 그대로 갈게요.',
                 same_search(region, None), earlier, search),
            Case('clear_broad_time_only', '장소와 가게 종류는 그대로, 시간 제한만 이제 없이 하루 전체에서 찾아줘요.',
                 same_search(region, category, None, None), earlier, search),
        ))
    return list(enumerate(result, 1))


def transition_holdout_cases(reference: date):
    day = (reference + timedelta(days=3)).isoformat()
    result = []
    for place, region, category, start, end, after, before, count in (
            ('노을 식탁', '망원', '식당', '15:30', '18:00', '17:45', '16:30', 2),
            ('초록 전시실', '수원', '전시', '10:00', '13:00', '12:15', '11:30', 5),
            ('다정 작업실', '전주', '공방', '18:00', '21:00', '20:30', '19:15', 3)):
        context = {'store': '@selected', 'date': day, 'guests': count, 'fromTime': start, 'untilTime': end}
        history = (f'{place}에 {day}에 {count}명이 {start}부터 {end}까지 방문하려고요.',
                   f'{place}의 가능 시간을 확인했어요.\n{place} · @selected')
        search_context = {**context, 'store': None, 'region': region, 'keyword': category}
        previous_search = (f'{day}에 {region}에서 {count}명이 {start}~{end}에 갈 {category}를 찾아주세요.',
                           '조건에 맞는 가게를 찾지 못했어요.')
        result.extend((
            Case('later_without_end', f'아뇨, {after}부터 가능한 걸 전부 봐주세요. 끝나는 시각은 정하지 않았어요.',
                 constraints(AVAILABILITY, day, store='@selected', guests=count, fromTime=after, untilTime=None), history, context),
            Case('earlier_without_start', f'{before} 전에만 도착하면 돼요. 더 일찍 가능한 시간도 열어주세요.',
                 constraints(AVAILABILITY, day, store='@selected', guests=count, fromTime=None, untilTime=before), history, context),
            Case('open_all_hours', '가게와 날짜는 그대로요. 시간대 조건은 풀고 가능한 시간을 다 볼게요.',
                 constraints(AVAILABILITY, day, store='@selected', guests=count, fromTime=None, untilTime=None), history, context),
            Case('release_area', f'{region}에 한정하지 말고 같은 날짜, 인원, 시각에 갈 {category}를 찾아봐 주세요.',
                 constraints(AVAILABLE, day, region=None, keyword=category, guests=count, fromTime=start, untilTime=end),
                 previous_search, search_context),
            Case('release_kind', f'{region}이면 시설 종류는 상관없어요. 방문 일정만 맞는 데를 찾을게요.',
                 constraints(AVAILABLE, day, region=region, keyword=None, guests=count, fromTime=start, untilTime=end),
                 previous_search, search_context),
            Case('more_people_same_window', f'인원을 {count + 2}명으로 정정할게요. 가게와 방문 일정은 방금 말한 그대로예요.',
                 constraints(AVAILABILITY, day, store='@selected', guests=count + 2, fromTime=start, untilTime=end), history, context),
        ))
    return list(enumerate(result, 1))
