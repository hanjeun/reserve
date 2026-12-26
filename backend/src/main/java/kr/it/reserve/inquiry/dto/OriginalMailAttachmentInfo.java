package kr.it.reserve.inquiry.dto;

import java.util.UUID;

/** 원문 첨부의 임시 다운로드 주소는 클라이언트에 전달하지 않는다. */
public record OriginalMailAttachmentInfo(UUID id, String filename, String contentType, long size,
                                         String contentId, boolean original) {}
