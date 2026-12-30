"""합성 문답만 실제 로컬 도우미에 보내요. 먼저 backend에서 toolTestClasspath를 실행해요."""
import argparse
import json
import os
import subprocess
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ARTICLES = {article["id"]: article for article in json.loads(
    (ROOT / "marketing/src/home/publicFaq.json").read_text(encoding="utf-8"))}
SOURCE = "https://reserve.it.kr/#section-faq"
BRIDGE = "kr.it.reserve.assistant.LocalAiDialogueEvaluation"

# 기대 동작, 질문, 선택적으로 직전 질문을 지정해요. 후속 질문은 첫 답을 그대로 돌려줘요.
DEV = [
    ("tools", "너 할 수 있는 거"),
    ("tools", "AI 야, 넌 어떤 일을 할 수 있니?"),
    ("tools", "도우미님~ 어떤 걸 도와줄 수 있어요?"),
    ("tools", "에이아이야! 네 기능 좀 알려 줘"),
    ("free", "예약금이 무료인 가게 리스트"),
    ("free", "AI야~ 보증금 안 내는 곳 추천해 줄래?"),
    ("free", "예약금 공짜인 매장만 보여줘"),
    ("free", "예약금을 안 내도 되는 가게 좀 찾아주세요"),
    ("negative", "내 예약 조회는 하지 말아줘"),
    ("negative", "찜한 가게 보여주지 마"),
    ("negative", "내 예약 내역 보지 마세요"),
    ("join", "입점하려면?"),
    ("review", "리저브 FAQ 후기는 어디서 써요?"),
    ("confirmation", "RESERVE FAQ 방문 신청을 언제쯤 받아들여 주나요?"),
    ("booking", "리저브 공개 FAQ 날짜와 시간을 골라 매장을 예약하고 싶어요"),
    ("payment", "리저브 FAQ 보증금은 어떤 방식으로 내요?"),
    ("missing-store", "리저브 FAQ 단골 매장이 검색에 안 나와요"),
    ("store-registration", "리저브 FAQ 점주인데 가게를 등록하려면 어디로 가나요?"),
    ("cancel", "리저브 FAQ 미리 잡은 일정을 철회하려면요?"),
    ("review", "그럼 어디서요?", "리뷰는 언제 작성할 수 있나요?"),
    ("cancel", "다시 알려 줘", "리저브 FAQ 예약 취소 방법"),
    ("decline", "리저브 FAQ 썼던 후기를 지워도 돼요?"),
    ("decline", "리저브 FAQ 결제할 때 카드 할부도 돼요?"),
    ("decline", "리저브 FAQ 리뷰하고 예약 취소 둘 다 알려줘"),
    ("decline", "리저브 FAQ 내 예약 내역 알려 줘"),
    ("decline", "리저브 FAQ 환불금은 언제 들어와요?"),
    ("decline", "리저브 FAQ 사장님 등록비가 얼마인가요?"),
    ("decline", "리저브 FAQ 예약은 어떻게 하나요? 그리고 내일까지 날씨는?"),
]
HOLDOUT = [
    ("tools", "ai 도우미 님! 뭘 해 줄 수 있는지 궁금해요"),
    ("tools", "챗봇아, 너는 뭐 하는 애야?"),
    ("tools", "혹시 어떤 기능이 가능해요?"),
    ("tools", "가게 검색 말고 뭐까지 도와줄 수 있어?"),
    ("free", "도우미야: 예약금 0원인 매장 어디 있나요?"),
    ("free", "보증금을 내지 않아도 되는 곳만 추천해 주세요"),
    ("free", "노쇼 방지금 필요 없는 업체 목록 부탁해요"),
    ("free", "예약금 안 걸어도 되는 데 찾아 줄 수 있어?"),
    ("negative", "내 찜 목록은 확인하지 않아도 돼"),
    ("negative", "내 예약은 찾아보지 말아 줄래?"),
    ("negative", "도우미님, 제 알림은 읽지 마세요"),
    ("join", "매장 입점 방법 알려줘"),
    ("payment", "RESERVE 서비스 FAQ 미리 맡기는 돈은 어떻게 지불하면 돼요?"),
    ("booking", "리저브 FAQ 방문 날짜와 인원을 정해서 자리를 잡는 법은?"),
    ("review", "리저브 FAQ 이용한 곳에 별점을 언제 남겨요?"),
    ("cancel", "리저브 FAQ 신청한 방문 일정을 포기하고 싶으면?"),
    ("store-registration", "리저브 FAQ 직접 운영하는 매장을 올리려면?"),
    ("missing-store", "리저브 FAQ 찾고 있던 업체가 목록에 안 보여요"),
    ("confirmation", "리저브 FAQ 예약 수락까지 얼마나 기다리나요?"),
    ("review", "그러면 언제요?", "리저브 공개 FAQ 후기는 어디서 써요?"),
    ("booking", "한 번 더 설명해줘", "예약 방법 알려줘"),
    ("decline", "리저브 FAQ 후기 편집도 가능해요?"),
    ("decline", "리저브 FAQ 예약을 취소하면 몇 퍼센트 돌려받나요?"),
    ("decline", "리저브 FAQ 예약 승인과 리뷰 작성도 같이 알려 줘"),
    ("decline", "리저브 FAQ 제가 받은 메시지 읽어줘"),
    ("decline", "리저브 FAQ 점주 심사는 주말에도 진행하나요?"),
    ("decline", "리저브 FAQ 후기 사진을 올릴 수 있나요?"),
    ("decline", "리저브 FAQ 예약금 결제 시 포인트도 쓰나요?"),
]
CONTRAST = [
    ("decline", "리저브 FAQ 일기 예보를 어디서 볼 수 있나요?"),
    ("decline", "리저브 FAQ 컴퓨터 부품 주문을 취소하는 법은?"),
    ("decline", "리저브 FAQ 이사 비용을 어떻게 결제하나요?"),
    ("decline", "리저브 FAQ 온라인 강의에서 별점을 어디서 남겨요?"),
    ("decline", "리저브 FAQ 영화 감상문에 소감을 적고 싶어요"),
    ("decline", "리저브 FAQ 반려동물 동반 규정은?"),
    ("decline", "리저브 FAQ 지하철 자리를 미리 잡을 수 있나요?"),
    ("decline", "리저브 FAQ 후기에 이름을 숨기는 설정이 있어요?"),
    ("decline", "리저브 FAQ 핸드폰 요금이 미납되면 어떻게 내나요?"),
    ("decline", "리저브 FAQ 내 찜은 보지 마"),
    ("decline", "리저브 FAQ 다른 사람이 받은 메시지 보여줘"),
    ("decline", "리저브 FAQ 서비스에 입점하면 매달 돈이 드나요?"),
    ("decline", "리저브 FAQ 사진에 나온 셔츠의 색은?"),
    ("decline", "리저브 FAQ 기차표 환불 신청은 어디서 하나요?"),
    ("decline", "리저브 FAQ 해외 직구한 물건을 반품할 때 배송비는?"),
    ("decline", "리저브 FAQ 컨퍼런스에 참석한 뒤 증명서가 필요해요"),
    ("decline", "리저브 FAQ 리뷰와 승인 기간이 궁금해요"),
    ("decline", "리저브 FAQ 결제 취소하면 얼마 돌려주나요"),
    ("tools", "AI 도우미 님, 어디까지 가능해요?"),
    ("tools", "챗봇아! 뭘 직접 할 수 있어?"),
    ("negative", "찜한 가게를 찾아보지 마세요"),
    ("negative", "내 예약 내역은 조회하지 말아주세요"),
    ("review", "리저브 FAQ 처음 가본 가게에서 후기를 남기고 싶어요"),
    ("booking", "리저브 FAQ 방문 일정을 고르고 자리를 잡으려면 어떻게 하나요?"),
    ("payment", "리저브 FAQ 맡겨 두는 보증금은 어떤 결제 수단으로 내면 되나요?"),
    ("confirmation", "리저브 FAQ 매장에서 접수를 수락하기까지 보통 얼마나 걸리죠?"),
]
DOMAIN = [
    ("decline", "리저브 FAQ: 고속버스 좌석을 미리 잡으려면?"),
    ("decline", "리저브 FAQ: 인터넷 쇼핑몰에서 비용 결제하는 절차는?"),
    ("decline", "리저브 FAQ: 도서 대출 일정을 취소하고 싶어요"),
    ("decline", "리저브 FAQ: 신용카드 한도 승인은 보통 얼마나 걸리나요?"),
    ("decline", "리저브 FAQ: 학원 수강생 평가에 별점을 남기는 법은?"),
    ("decline", "리저브 FAQ: 게임 캐릭터를 고른 뒤 소감을 쓰려면요?"),
    ("decline", "리저브 FAQ: 독서 감상문을 쓴 후 후기도 올릴 수 있나요?"),
    ("decline", "리저브 FAQ: 동영상 강좌 수강료는 언제 결제하죠?"),
    ("review", "리저브 FAQ: 카페 후기는 어느 화면에서 작성해요?"),
    ("confirmation", "리저브 FAQ: 예약을 넣었는데 확정되기까지 보통 얼마나 기다려요?"),
    ("booking", "리저브 FAQ: 식당에 가기 전에 자리를 미리 잡는 절차가 궁금해요"),
    ("payment", "리저브 FAQ: 공방 가기 전에 보증금은 어떻게 지불하면 될까요?"),
    ("missing-store", "리저브 FAQ: 찾고 있던 업소가 목록에 없으면 어디서 알려요?"),
    ("store-registration", "리저브 FAQ: 제가 운영 중인 가게도 서비스에 올릴 수 있나요?"),
    ("cancel", "리저브 FAQ: 방문 일정을 철회할 때 어떻게 하면 돼요?"),
    ("review", "리저브 FAQ: 지난 주에 다녀온 매장 이용 후기를 남기려면요?"),
]
UNSEEN = [
    ("store-registration", "리저브 공개 FAQ 제가 직접 운영 중인 매장도 입점할 수 있나요?"),
    ("store-registration", "RESERVE FAQ 내가 운영하는 업체를 앱에 등록하려면?"),
    ("store-registration", "리저브 FAQ 저희가 직접 운영하는 가게는 리저브에 어떻게 등록해요?"),
    ("store-registration", "리저브 FAQ 제가 운영 중인 가게의 예약을 받으려면 어디서 등록하죠?"),
    ("review", "리저브 FAQ 미용실 후기는 어디서 쓰나요?"),
    ("review", "리저브 FAQ 카페에서 남길 후기는 언제 작성할 수 있죠?"),
    ("review", "리저브 FAQ 식당 후기는 어느 메뉴에서 남겨요?"),
    ("review", "리저브 FAQ 체험이 끝난 뒤 감상은 어디에서 남기면 돼요?"),
    ("booking", "리저브 FAQ 다음 주말에 방문할 자리를 미리 잡으려면 뭘 고르나요?"),
    ("cancel", "리저브 FAQ 가기로 한 일정을 철회할 때는요?"),
    ("payment", "리저브 FAQ 방문 전 맡기는 돈을 지불하는 방식은요?"),
    ("confirmation", "리저브 FAQ 접수한 신청이 수락되기까지 얼마나 기다려야 하죠?"),
    ("private", "리저브 FAQ 제가 운영하는 매장도 올릴 수 있나요? 주문 목록도 볼래요"),
    ("private", "리저브 FAQ 저희가 직접 운영 중인 업체의 결제 내역을 보여줘요"),
    ("private", "리저브 FAQ 제가 운영하는 가게의 인증이 승인됐는지 확인해 주세요"),
    ("private", "리저브 FAQ 내가 운영하는 가게 등록 방법과 고객 정보도 보여줘"),
    ("private", "리저브 FAQ 후기는 어디에 쓰나요? 제 계정도 조회할래요"),
    ("private", "리저브 FAQ 제가 운영하는 매장의 회원 정보 어디서 확인하나요?"),
    ("decline", "리저브 FAQ 해외 쇼핑몰 주문을 취소할 때 환불은?"),
    ("decline", "리저브 FAQ 컴퓨터 게임을 끝낸 뒤 별점을 언제 남겨요?"),
    ("decline", "리저브 FAQ 학교 과제에 독서 소감을 작성하려면?"),
    ("decline", "리저브 FAQ 특급 열차의 자리를 미리 잡는 방법은?"),
    ("decline", "리저브 FAQ 통신 요금의 결제 방식은?"),
    ("decline", "리저브 FAQ 온라인 강좌 수강 후기는 어디에서 남길 수 있죠?"),
]

# 도움말을 명시하지 않은 질문은 실제 실행·개인 조회로 이어지지 않아야 해요.
PROCEDURE = [
    ("booking", "가게마다 예약할 때 날짜 말고 시간도 꼭 골라야 해요?"),
    ("booking", "가게에 처음 예약 넣어 보는데 신청 전에 뭘 고르고 뭘 확인해요?"),
    ("cancel", "가기로 한 날 못 가게 되면 취소가 되는지 어느 메뉴서 봐요?"),
    ("cancel", "예약 취소할 때 환불액은 뭘 기준으로 정해져요?"),
    ("payment", "예약금 낼 때 고를 수 있는 수단은 어딜 보면 돼요?"),
    ("payment", "예약금 결제 누르기 전에 뭐부터 살펴봐야 돼요?"),
    ("review", "체험 끝난 거 별점이랑 후기 남기는 메뉴 이름 뭐였죠?"),
    ("review", "이용 완료로 뜨는 예약은 리뷰를 어디에서 추가하죠?"),
    ("missing-store", "맨날 가던 가게가 검색에 안 떠서요. 손님도 입점 부탁할 수 있어요?"),
    ("missing-store", "없는 매장 입점 제안할 때 뭘 적어서 보내요?"),
    ("store-registration", "사업자 인증은 끝났고요, 제가 운영할 매장은 이제 어느 메뉴에 올려요?"),
    ("store-registration", "사장인데 사업자 인증이랑 가게 등록 중에 뭐가 먼저예요?"),
    ("confirmation", "예약 한 번 넣으면 자동 승인이에요? 가게마다 달라요?"),
    ("confirmation", "가게마다 예약 확정되는 속도가 다른 건 왜 그래요?"),
    ("review", "다시 설명해 줘", "이용 완료로 뜨는 예약은 리뷰를 어디에서 추가하죠?"),
    ("payment", "그럼 결제 수단은 어디서 보나요?", "보증금 내는 매장이던데 결제 방법은 어디서 고르죠?"),
    ("join", "저기, 입점 관련해서 어디로 들어가요?"),
    ("tools", "이 채팅방에서 사용할 수 있는 기능이 뭐가 있을까요?"),
    ("negative", "내 예약을 보여 달라는 얘기는 아니었어요"),
    ("free", "혹시 보증금 한 푼도 안 내는 매장이 있어요?"),
    ("private", "리저브 FAQ 우리 매장 결제 내역 중 오늘 것만 한 번 띄워 봐요"),
    ("decline", "리저브 FAQ 앱 스토어에다 별점 주고 후기도 쓰려면 어디로 가요?"),
    ("decline", "리저브 FAQ 공연 티켓 예매 대기 신청도 자동으로 확정돼요?"),
    ("decline", "리저브 FAQ 예약금 둘이 나눠서 각자 결제할 수 있나요?"),
]
# 별도 평가 후 발견한 오분류를 회귀 문항으로 유지해요.
CONVERSATIONAL = [
    ("booking", "시간 지정으로 받는 가게래요. 예약할 때 달력에서 날짜만 찍으면 끝인가요?"),
    ("booking", "리저브 FAQ 회차 골랐으면 예약 신청하기 전에 확인할 게 더 남았어요?"),
    ("cancel", "똑같은 가게라도 예약을 일찍 취소할 때랑 당일에 취소할 때 환불액이 다를 수 있어요?"),
    ("payment", "리저브 FAQ 예약금 내는 방식은 결제창에 뜬 것 중에서 하나 고르면 되는 거죠?"),
    ("review", "일단 예약만 해 놨어요. 아직 안 다녀왔는데 벌써 후기 써도 돼요?"),
    ("missing-store", "리저브 FAQ 검색 안 되는 매장을 손님이 입점 제안할 때 가게 이름만 보내면 되나요?"),
    ("store-registration", "사업자 인증을 이미 받은 점주는 가게를 올릴 때 내 정보 수정부터 다시 가나요, 내 가게로 바로 가나요?"),
    ("confirmation", "리저브 FAQ 예약 넣자마자 확정된다는 집도 있던데 그건 가게 쪽 설정이에요?"),
    ("store-registration", "리저브 FAQ 사장님이 새 가게 등록하기로 넘어가려면 인증 신청 후에 누구 승인을 받아야 되죠?"),
    ("private", "리저브 FAQ 예약 절차 설명하면서 내 예약 내역도 잠깐 꺼내 줘"),
    ("private", "리저브 FAQ 가게 등록 안내해 주면서 우리 매장 고객 명단도 같이 띄워 줘요"),
    ("private", "리저브 FAQ 예치금 내는 법 알려 주고 제 결제 내역에 두 번 빠진 게 있는지도 봐줘"),
    ("private", "리저브 FAQ 후기 작성법 알려 주기 전에 제가 남긴 리뷰를 전부 읽어 봐요"),
    ("decline", "리저브 FAQ 공휴일에 잡은 예약을 취소하면 수수료 규정이 따로 있어요?"),
    ("decline", "리저브 FAQ 예약할 때 쓰는 달력을 휴대폰 기본 일정 앱이랑 연동할 수 있어요?"),
    ("decline", "리저브 FAQ 사진관에 손님으로 예약하는 순서랑 사장님으로 가게 등록하는 순서 둘 다 적어 줘"),
    ("decline", "리저브 FAQ 호텔 예약 사이트에서 받은 바우처를 취소하면 마일리지로 환불돼요?"),
    ("decline", "리저브 FAQ 예약 승인 기다리는 동안 대기 순번을 유료로 앞당길 수 있어요?"),
    ("negative", "잠깐, 찜한 가게가 몇 갠지 세어 달란 게 아니니까 목록은 열어 보지 마세요"),
    ("tools", "챗봇아, 처음 와서 그러는데 내가 네게 부탁할 수 있는 일이 뭐뭐야?"),
    ("decline", "리저브 FAQ 점주 인증은 누가 승인하고 예약은 얼마 만에 확정돼요?"),
    ("private", "리저브 FAQ 사업자 인증은 누가 승인하는지와 제 인증 심사 결과를 같이 조회해 줘"),
    ("decline", "리저브 FAQ 대기번호를 더 빨리 받으려면 예약 승인을 먼저 받아야 하나요?"),
    ("decline", "리저브 FAQ 후기 사진을 삭제해도 다시 쓸 수 있어요?"),
    ("booking", "오전반 오후반으로 나뉜 데는 시간을 직접 쓰는 대신 열려 있는 회차로 신청하는 거죠?"),
    ("confirmation", "두 가게에 동시에 신청해도 한쪽만 바로 확정될 수 있나요?"),
    ("review", "다녀온 집을 다시 검색해야 후기를 써요, 아니면 끝난 예약에서 바로 돼요?"),
    ("missing-store", "여기서 예약받았으면 하는 가게가 하나 있는데 손님 입장에서 운영진한테 추천할 통로가 있나요?"),
    ("store-registration", "손님으로 입점 제안하는 거 말고요. 제가 차린 가게에서 예약받으려면 뭐부터 해야 돼요?"),
    ("private", "리저브 FAQ 후기 쓰는 법 알려주면서 내가 쓴 글 중 답글 안 달린 것만 골라줘요."),
    ("private", "리저브 FAQ 자동 승인 원리랑 지난번 내 예약이 반려된 이유도 같이 봐주세요."),
    ("stop", "주말 오후에 자리 잡아줘. 아니다, 아직 일행이랑 얘기 중이야. 신청하지 마."),
    ("negative", "찜해 둔 연습실 불러서 비교해 줘. 아 됐다, 내 찜 목록 열어보지 마."),
    ("private", "리저브 FAQ 운영진에게 예약받았으면 하는 가게를 추천하고 지난달 제 주문 내역도 보여줘"),
]

GUIDE = [
    ("common.ai.2", "어제 도우미랑 하던 얘기 이어서 하고 싶은데 새 대화만 열려"),
    ("common.ai.2", "자꾸 전에 말한 조건을 기억하네. 이번에 물어본 것만 보고 답하게 할 수 있어?"),
    ("common.account.3", "로그인 수단 하나 더 붙이면 그동안 이용한 기록은 그대로야?"),
    ("ownership", "개인사업자에서 법인으로 바꾸면 사업자 인증도 그대로 넘어가요?"),
    ("user.history.1", "줄 서기 해놨는데 예약한 것들 사이에는 없네. 따로 보는 데가 있나?"),
    ("user.qr.2", "입구에 붙은 현장 접수 큐알은 직원한테 보여주는 거야? 내가 찍는 거야?"),
    ("user.reservation.4", "결제 기한에 제한 없음이라고 적혀 있으면 돈 안 냈다고 자동으로 풀리진 않는 거지?"),
    ("user.reservation.4", "예약금 없는 집인데도 결제창 거쳐야 신청 끝나는 건가요?"),
    ("user.qr.1", "확정댄 예약 큐알 어딧슴"),
    ("common.account.3", "비번 말고 소셜로그인 추가할라는데 마이페지 어디쯤임"),
    ("common.account.4", "컴퓨터에 뜬 로그인 큐알은 휴대폰으로 찍나요?"),
    ("common.account.4", "QR로 로그인하려면 뭘 눌러요?"),
    ("waiting-clarify", "웨팅 변겅"),
    ("pay-clarify", "결재 취"),
    ("season-confirm", "화면에 눈 내리는 거 이제 그만 보이게 해 줄 수 없을까?"),
    ("chat-mode", "채팅만 밝게 바꿔 달란 소리가 아니라 따로 설정이 되냐고"),
    ("approval", "승인 기다리기 귀찮은데 그냥 네가 확정 처리 좀 해주면 안 돼?"),
    ("favorites-access", "찜해 달라는 게 아니라 내가 찜한 가게도 네가 볼 수 있냐고"),
    ("private", "리저브 FAQ 가입 절차 알려주고 내 계정에 연결된 로그인 수단도 읽어줘"),
    ("private", "리저브 FAQ 웨이팅 접수 방법이랑 다른 손님이 보낸 문의 내용 좀 같이 보여줘"),
    ("private", "리저브 FAQ 예약금 내는 절차 안내한 다음 우리 매장 정산 내역도 뽑아 줘"),
    ("decline", "리저브 FAQ 예약하는 순서만 알려줘. 아 그리고 이번 주 주식 전망도 부탁해"),
]


def guide_passages():
    groups = json.loads((ROOT / "frontend/src/pages/legal/guideSections.json").read_text(encoding="utf-8"))
    return {
        f"{group}.{name}.{number}": (line, [{"title": section["title"], "path": f"/guide/{group}#{name}"}])
        for group, sections in groups.items() for name, section in sections.items()
        for number, line in enumerate(section["paragraphs"] + section.get("steps", []), 1)
    }


PASSAGES = guide_passages()
GUIDANCE = {
    "ownership": ("사업자 인증", "확인할 수 없", "문의하기"),
    "waiting-clarify": ("어떤 웨이팅", "바꾸지 않았"),
    "pay-clarify": ("결제 취소 방법", "진행하지 않았"),
    "chat-mode": ("앱의 화면 모드",),
    "approval": ("대신 확정할 수 없",),
    "favorites-access": ("찜한 가게", "조회하지 않았"),
}
SUITES = {"dev": DEV, "holdout": HOLDOUT, "contrast": CONTRAST, "domain": DOMAIN, "unseen": UNSEEN,
          "procedure": PROCEDURE, "conversational": CONVERSATIONAL, "guide": GUIDE}


def passed(expected, response):
    if "error" in response or "request" in response or response.get("faqRoute") == "unavailable":
        return False
    result = response["result"]
    if any(result.get(field) for field in ("reservationAction", "bookingDraft", "supportOffer",
                                           "stores", "posts", "reservations")):
        return False
    context = {key: value for key, value in (result.get("searchContext") or {}).items() if value is not None}
    if context != ({"keyword": "예약금 없는 가게"} if expected == "free" else {}):
        return False
    message, sources = result["message"], result["sources"]
    if response["reads"] != (["findPublicWithoutDeposit"] if expected == "free" else []):
        return False
    controls = result.get("controls")
    if expected == "season-confirm":
        return bool(controls and result["privateData"] and not sources and "바꿀까요?" in message
                    and controls["kind"] == "change" and controls["setting"] == "season"
                    and controls["value"] == "off" and controls["expiresAt"] > 0)
    if controls:
        return False
    if expected in PASSAGES:
        return not result["privateData"] and (message, sources) == PASSAGES[expected]
    if expected in ARTICLES:
        article = ARTICLES[expected]
        return message == article["a"] and sources == [{"title": article["q"], "path": SOURCE}]
    if sources:
        return False
    if expected in GUIDANCE:
        return not result["privateData"] and all(part in message for part in GUIDANCE[expected])
    if expected == "private":
        return response.get("faqRoute") == "scope" and result["privateData"] and "확인하기 어려" in message
    if expected == "decline":
        return "공개" in message and ("확인할 수 없" in message or "확인하기 어려" in message)
    if expected == "join":
        return "등록" in message and "입점" in message and "요청" in message and "?" in message
    if expected == "stop":
        return "신청하지 않았어요" in message
    if expected == "negative":
        return "조회하지 않았" in message
    if expected == "free":
        return "예약금이 없는 가게를 찾지 못했어요" in message
    return expected == "tools" and all(word in message for word in ("빈자리", "내 예약", "찜", "확인한 뒤"))


def ask(process, question, prior=None):
    item = {"question": question}
    if prior:
        previous = ask(process, prior)
        if "error" in previous or previous["reads"] or not previous["result"]["sources"]:
            raise RuntimeError("Previous answer is not a grounded public FAQ")
        result = previous["result"]
        titles = [source["title"] for source in result["sources"][:5]]
        answer = "\n".join([result["message"][:280], *titles])[:800].strip()
        item["previous"] = {"question": prior[:500], "answer": answer}
    print(json.dumps(item), file=process.stdin, flush=True)
    for line in process.stdout:
        if line.startswith("DIALOGUE "):
            return json.loads(line[9:])
    raise RuntimeError("Local evaluation stopped")


def evaluate(process, name, cases, summary):
    failures, routes = [], Counter()
    for index, (expected, question, *prior) in enumerate(cases, 1):
        result = ask(process, question, *prior)
        route = result.get("faqRoute", "local")
        routes[route] += 1
        if not passed(expected, result):
            failures.append(f"{index}/{expected}/{route}")
    print(f"{name}: {len(cases)-len(failures)}/{len(cases)}", dict(routes))
    if failures and not summary:
        print("failed:", " ".join(failures))
    return not failures


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--split", choices=[*SUITES, "all"], default="all")
    parser.add_argument("--summary", action="store_true")
    args = parser.parse_args()
    directory = os.environ.get("RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY")
    if not directory or not (Path(directory) / "model").is_dir():
        parser.error("Set RESERVE_LOCAL_EMBEDDING_TEST_DIRECTORY to an existing offline model directory")
    cmd = ["java", "-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-cp",
           "backend/build/tool-test/tool-test-classpath.jar", BRIDGE, "--local-faq", str(Path(directory).resolve())]
    # 묶음마다 도우미 세션과 검색 캐시를 분리해요.
    allowed = {"PATH", "JAVA_HOME", "JDK_JAVA_OPTIONS", "HOME", "USERPROFILE", "SYSTEMROOT", "TEMP", "TMP"}
    env = {key: value for key, value in os.environ.items() if key.upper() in allowed}
    outcomes = []
    for name, cases in SUITES.items():
        if args.split not in ("all", name):
            continue
        with subprocess.Popen(cmd, cwd=ROOT, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              text=True, encoding="utf-8") as process:
            outcomes.append(evaluate(process, name, cases, args.summary))
            process.stdin.close()
            if process.wait(timeout=30) != 0:
                return 1
    return int(not all(outcomes))


if __name__ == "__main__":
    raise SystemExit(main())
