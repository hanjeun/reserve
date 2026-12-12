package kr.it.reserve.chat.service;

import kr.it.reserve.chat.dto.ChatIntroResponse.ReplySource;

import java.util.List;

/** 고객 질문과 가게 문답은 기기 안에서 검색할 수 있을 때만 전달한다. */
public interface StoreReplyMatcher {
    boolean onDevice();

    ReplySource find(long memberId, long storeId, String question, List<ReplySource> candidates);
}
