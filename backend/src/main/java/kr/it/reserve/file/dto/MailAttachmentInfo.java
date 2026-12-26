package kr.it.reserve.file.dto;

public record MailAttachmentInfo(Long id, String filename, String contentType, long size, String contentId) {}
