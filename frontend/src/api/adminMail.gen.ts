import * as zod from 'zod/mini';

export const pageInfoTotalElementsMin = 0;



export const PageInfo = /*#__PURE__*/ zod.object({
  "totalElements": /*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(pageInfoTotalElementsMin))
});

export type PageInfo = zod.input<typeof PageInfo>;
export type PageInfoOutput = zod.output<typeof PageInfo>;

export const inquirySummaryIdMin = 1;



export const InquirySummary = /*#__PURE__*/ zod.object({
  "id": /*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(inquirySummaryIdMin)),
  "category": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "categoryDisplayName": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "title": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "contentPreview": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "content": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "answer": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "status": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.union([/*#__PURE__*/ zod.literal('PENDING'),/*#__PURE__*/ zod.literal('ANSWERED'),/*#__PURE__*/ zod.literal(null)])),
  "statusDisplayName": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "inboundEmail": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean()),
  "aiHandoff": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean()),
  "memberId": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.int()),
  "memberName": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "memberEmail": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "createdAt": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "mailInstant": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "answeredAt": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "replySubject": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string())
});

export type InquirySummary = zod.input<typeof InquirySummary>;
export type InquirySummaryOutput = zod.output<typeof InquirySummary>;

export const inquiryPageTotalElementsMin = 0;

export const inquiryPageContentMax = 100;



export const InquiryPage = /*#__PURE__*/ zod.object({
  "page": /*#__PURE__*/ zod.optional(PageInfo),
  "totalElements": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(inquiryPageTotalElementsMin))),
  "content": /*#__PURE__*/ zod.array(InquirySummary).check(/*#__PURE__*/ zod.maxLength(inquiryPageContentMax))
});

export type InquiryPage = zod.input<typeof InquiryPage>;
export type InquiryPageOutput = zod.output<typeof InquiryPage>;

export const sentMailSummaryIdMin = 1;



export const SentMailSummary = /*#__PURE__*/ zod.object({
  "id": /*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(sentMailSummaryIdMin)),
  "toEmail": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "subject": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "bodyPreview": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "body": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "sentAt": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "mailInstant": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string())
});

export type SentMailSummary = zod.input<typeof SentMailSummary>;
export type SentMailSummaryOutput = zod.output<typeof SentMailSummary>;

export const sentMailPageTotalElementsMin = 0;

export const sentMailPageContentMax = 100;



export const SentMailPage = /*#__PURE__*/ zod.object({
  "page": /*#__PURE__*/ zod.optional(PageInfo),
  "totalElements": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(sentMailPageTotalElementsMin))),
  "content": /*#__PURE__*/ zod.array(SentMailSummary).check(/*#__PURE__*/ zod.maxLength(sentMailPageContentMax))
});

export type SentMailPage = zod.input<typeof SentMailPage>;
export type SentMailPageOutput = zod.output<typeof SentMailPage>;

export const mailAttachmentInfoIdMin = 1;

export const mailAttachmentInfoSizeMin = 0;



export const MailAttachmentInfo = /*#__PURE__*/ zod.object({
  "id": /*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(mailAttachmentInfoIdMin)),
  "filename": /*#__PURE__*/ zod.string(),
  "contentType": /*#__PURE__*/ zod.string(),
  "size": /*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(mailAttachmentInfoSizeMin)),
  "contentId": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string())
});

export type MailAttachmentInfo = zod.input<typeof MailAttachmentInfo>;
export type MailAttachmentInfoOutput = zod.output<typeof MailAttachmentInfo>;

export const mailThreadMessageIdMin = 1;



export const MailThreadMessage = /*#__PURE__*/ zod.object({
  "id": /*#__PURE__*/ zod.nullable(/*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(mailThreadMessageIdMin))),
  "received": /*#__PURE__*/ zod.boolean(),
  "subject": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "email": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "at": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "mailInstant": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "text": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "html": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "status": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.union([/*#__PURE__*/ zod.literal('PENDING'),/*#__PURE__*/ zod.literal('ANSWERED'),/*#__PURE__*/ zod.literal(null)])),
  "replySubject": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "inboundEmail": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean()),
  "originalAvailable": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean()),
  "attachments": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.array(MailAttachmentInfo)),
  "messageId": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "referencesHeader": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.string()),
  "reconstructedHtml": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean()),
  "rawAvailable": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean())
});

export type MailThreadMessage = zod.input<typeof MailThreadMessage>;
export type MailThreadMessageOutput = zod.output<typeof MailThreadMessage>;

export const mailThreadPageOlderCursorMin = 1;

export const mailThreadPageNewerCursorMin = 1;



export const MailThreadPage = /*#__PURE__*/ zod.object({
  "messages": /*#__PURE__*/ zod.array(MailThreadMessage),
  "hasMore": /*#__PURE__*/ zod.optional(/*#__PURE__*/ zod.boolean()),
  "olderCursor": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(mailThreadPageOlderCursorMin))),
  "newerCursor": /*#__PURE__*/ zod.nullish(/*#__PURE__*/ zod.int().check(/*#__PURE__*/ zod.gte(mailThreadPageNewerCursorMin)))
});

export type MailThreadPage = zod.input<typeof MailThreadPage>;
export type MailThreadPageOutput = zod.output<typeof MailThreadPage>;
export const ReadInboxResponse = /*#__PURE__*/ zod.object({
  "success": /*#__PURE__*/ zod.literal(true),
  "data": InquiryPage
})


export const ReadAiHandoffsResponse = /*#__PURE__*/ zod.object({
  "success": /*#__PURE__*/ zod.literal(true),
  "data": InquiryPage
})


export const ReadSentMailResponse = /*#__PURE__*/ zod.object({
  "success": /*#__PURE__*/ zod.literal(true),
  "data": SentMailPage
})


export const ReadMailThreadResponse = /*#__PURE__*/ zod.object({
  "success": /*#__PURE__*/ zod.literal(true),
  "data": MailThreadPage
})
