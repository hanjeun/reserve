package kr.it.reserve.feed;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.feed.repository.FeedCommentRepository;
import kr.it.reserve.feed.service.FeedCommentRetentionService;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** 실제 HTTP 관문·서비스·JPA를 함께 확인하며 운영/개발 계정과 DB를 사용하지 않는다. */
@SpringBootTest(properties = {"FEED_ENABLED=true", "FEED_INTERACTIONS_ENABLED=true", "STORE_NEWS_ENABLED=true",
        "reserve.profile.activity-controls-enabled=true",
        "spring.datasource.url=jdbc:h2:mem:feed_api_lifecycle;MODE=MySQL;DB_CLOSE_DELAY=-1"})
@AutoConfigureMockMvc @Transactional
class FeedApiLifecycleTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;
    @Autowired MemberRepository members;
    @Autowired kr.it.reserve.store.repository.StoreRepository stores;
    @Autowired kr.it.reserve.feed.repository.FeedMediaRepository media;
    @Autowired FeedCommentRepository comments;
    @Autowired FeedCommentRetentionService commentRetention;

    @Test void deletesOnlyThePublishedRevisionThatWasReviewed() throws Exception {
        Member owner = actor(Role.USER);
        var created = success(owner, post("/api/feed/posts"), postBody("확인한 글", false, 0));
        var path = "/api/feed/posts/" + created.path("id").asLong();
        var reviewed = created.path("revision").asLong();
        var updated = success(owner, put(path), postBody("수정된 글", false, reviewed));
        mvc.perform(as(owner, delete(path).param("expectedRevision", String.valueOf(reviewed)))).andExpect(status().isConflict());
        mvc.perform(as(owner, get(path))).andExpect(status().isOk()).andExpect(jsonPath("$.data.content").value("수정된 글"));
        success(owner, delete(path).param("expectedRevision", updated.path("revision").asText()), null);
        mvc.perform(get(path)).andExpect(status().isNotFound());
    }

    @Test void aDraftSurvivesRepeatedReadsAndEditingAndStaysPrivate() throws Exception {
        Member owner = actor(Role.USER), other = actor(Role.USER);
        var created = success(owner, post("/api/feed/posts"), postBody("첫 초안", true, 0));
        long id = created.path("id").asLong();
        String shared = "/api/v1/feed/posts/" + created.path("publicId").asText();
        mvc.perform(get(shared)).andExpect(status().isNotFound());
        mvc.perform(as(other, get(shared))).andExpect(status().isNotFound());
        mvc.perform(as(owner, get(shared))).andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(id));
        for (int i = 0; i < 2; i++) {
            mvc.perform(as(owner, get("/api/feed/posts/" + id))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.state").value("DRAFT")).andExpect(jsonPath("$.data.content").value("첫 초안"));
            mvc.perform(as(owner, get("/api/feed/me/posts?drafts=true"))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.content[0].id").value(id));
        }
        mvc.perform(get("/api/feed/posts/" + id)).andExpect(status().isNotFound());
        mvc.perform(as(other, get("/api/feed/posts/" + id))).andExpect(status().isNotFound());
        success(owner, put("/api/feed/posts/" + id), postBody("수정한 초안", true, 0));
        mvc.perform(as(owner, get("/api/feed/posts/" + id))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content").value("수정한 초안")).andExpect(jsonPath("$.data.revision").value(1));
        mvc.perform(as(owner, put("/api/feed/posts/" + id)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(postBody("오래된 초안", true, 0)))).andExpect(status().isConflict());
    }

    @Test void commentsSupportOwnEditDeleteAndOneReplyLevelWithoutAllowingOtherUsersEdits() throws Exception {
        Member owner = actor(Role.USER), other = actor(Role.USER);
        var published = success(owner, post("/api/feed/posts"), postBody("공개 글", false, 0));
        long postId = published.path("id").asLong();
        String postPublicId = published.path("publicId").asText();
        String sharedPost = "/api/v1/feed/posts/" + postPublicId.toUpperCase(java.util.Locale.ROOT);
        mvc.perform(get(sharedPost)).andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(postId));
        mvc.perform(as(other, put(sharedPost)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(postBody("다른 회원 수정", false, 0)))).andExpect(status().isMethodNotAllowed());
        var first = success(owner, post("/api/feed/posts/" + postId + "/comments"), comment("첫 댓글", null, 0));
        long root = first.path("id").asLong();
        String sharedComment = "/api/v1/feed/comments/" + first.path("publicId").asText();
        mvc.perform(get(sharedComment)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.postPublicId").value(postPublicId))
                .andExpect(jsonPath("$.data.id").value(root));
        var firstReplyBody = comment("답글", root, 0);
        firstReplyBody.put("replyToId", root);
        var firstReply = success(other, post("/api/feed/posts/" + postId + "/comments"), firstReplyBody);
        org.assertj.core.api.Assertions.assertThat(firstReply.path("replyMention").path("profilePublicId").asText())
                .isEqualTo(first.path("author").path("publicId").asText());
        long reply = firstReply.path("id").asLong();
        mvc.perform(as(other, put("/api/feed/comments/" + root)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(comment("다른 회원 수정", null, 0)))).andExpect(status().isNotFound());
        mvc.perform(as(other, delete("/api/feed/comments/" + root))).andExpect(status().isNotFound());
        mvc.perform(get("/api/feed/posts/" + postId + "/comments")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].content").value("첫 댓글"));
        mvc.perform(as(other, post("/api/feed/posts/" + postId + "/comments")).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(comment("2단계 답글", reply, 0)))).andExpect(status().isBadRequest());
        var addressed = comment("답글 작성자에게 답글", root, 0);
        addressed.put("replyToId", reply);
        String createPath = "/api/feed/posts/" + postId + "/comments";
        var addressedReply = success(owner, post(createPath), addressed);
        org.assertj.core.api.Assertions.assertThat(addressedReply.path("parentId").asLong()).isEqualTo(root);
        org.assertj.core.api.Assertions.assertThat(addressedReply.path("replyMention").path("profilePublicId").asText())
                .isEqualTo(firstReply.path("author").path("publicId").asText());
        org.assertj.core.api.Assertions.assertThat(success(owner, post(createPath), addressed).path("id")).isEqualTo(addressedReply.path("id"));
        mvc.perform(as(other, get("/api/feed/notifications"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].commentId").value(addressedReply.path("id").asLong()));
        long anotherRoot = success(owner, post(createPath), comment("다른 댓글 묶음", null, 0)).path("id").asLong();
        var unrelated = comment("다른 묶음의 답글", anotherRoot, 0);
        unrelated.put("replyToId", reply);
        mvc.perform(as(owner, post(createPath)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(unrelated))).andExpect(status().isBadRequest());
        success(owner, put("/api/feed/comments/" + root), comment("수정한 댓글", null, 0));
        mvc.perform(as(owner, delete("/api/feed/comments/" + root))).andExpect(status().isOk());
        mvc.perform(get(sharedComment)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content").value(""))
                .andExpect(jsonPath("$.data.author").doesNotExist());
        mvc.perform(get("/api/feed/comments/" + root + "/replies")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].content").value("답글"))
                .andExpect(jsonPath("$.data.content[0].replyMention.nickname").value(first.path("author").path("nickname").asText()))
                .andExpect(jsonPath("$.data.content[1].parentId").value(root))
                .andExpect(jsonPath("$.data.content[1].replyMention.nickname").value(firstReply.path("author").path("nickname").asText()));
        mvc.perform(get("/api/feed/posts/" + postId + "/comments")).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].content").value(""))
                .andExpect(jsonPath("$.data.content[0].author").doesNotExist());
        success(owner, delete("/api/feed/posts/" + postId), null);
        mvc.perform(get(sharedPost)).andExpect(status().isNotFound());
        mvc.perform(get("/api/v1/feed/comments/" + addressedReply.path("publicId").asText())).andExpect(status().isNotFound());
        mvc.perform(as(other, get("/api/profiles/" + firstReply.path("author").path("publicId").asText() + "/comments")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
        mvc.perform(as(other, get("/api/feed/notifications")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
    }

    @Test void profileCommentCardsRespectViewerLikesAndActivityVisibility() throws Exception {
        Member author = actor(Role.USER), reader = actor(Role.USER);
        var profile = success(author, put("/api/feed/me/profile"), Map.of("nickname", "댓글 작성자", "bio", "",
                "visibility", "PUBLIC", "useAccountAvatar", false));
        String path = "/api/profiles/" + profile.path("publicId").asText() + "/comments";
        long postId = success(author, post("/api/feed/posts"), postBody("공개 글", false, 0)).path("id").asLong();
        String create = "/api/feed/posts/" + postId + "/comments";
        var photo = media.saveAndFlush(kr.it.reserve.feed.entity.FeedMedia.create(author,
                kr.it.reserve.file.util.FileStoragePaths.feedImage(author.getId()) + "comment.jpg", "image/jpeg",
                240, 160, 100, LocalDateTime.now(ZoneOffset.UTC)));
        var body = comment("사진 댓글", null, 0);
        body.put("mediaIds", List.of(photo.getId()));
        long id = success(author, post(create), body).path("id").asLong();
        success(reader, post(create), comment("답글", id, 0));
        success(reader, put("/api/feed/likes/COMMENT/" + id), Map.of("liked", true));
        mvc.perform(as(reader, get(path))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].comment.id").value(id))
                .andExpect(jsonPath("$.data.content[0].comment.images[0].id").value(photo.getId()))
                .andExpect(jsonPath("$.data.content[0].comment.replyCount").value(1))
                .andExpect(jsonPath("$.data.content[0].comment.likeCount").value(1))
                .andExpect(jsonPath("$.data.content[0].comment.liked").value(true));
        mvc.perform(get(path)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].comment.liked").value(false));
        success(author, put("/api/feed/me/profile"), Map.of("nickname", "댓글 작성자", "bio", "",
                "visibility", "PUBLIC", "useAccountAvatar", false, "activityVisibility", Map.of("comments", "PRIVATE")));
        mvc.perform(as(reader, get(path))).andExpect(status().isNotFound());
        mvc.perform(as(author, get(path))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].comment.mine").value(true));
    }

    @Test void aReplyMentionSurvivesDeletionAndOriginalErasureUntilItsLastReferenceIsPurged() throws Exception {
        Member author = actor(Role.USER), targetAuthor = actor(Role.USER);
        long postId = success(author, post("/api/feed/posts"), postBody("멘션 점검 글", false, 0)).path("id").asLong();
        String createPath = "/api/feed/posts/" + postId + "/comments";
        long rootId = success(author, post(createPath), comment("원댓글", null, 0)).path("id").asLong();
        var target = success(targetAuthor, post(createPath), comment("삭제할 답글", rootId, 0));
        long targetId = target.path("id").asLong();
        String targetProfileId = target.path("author").path("publicId").asText();
        String nickname = target.path("author").path("nickname").asText();
        var answerBody = comment("남아 있는 답글", rootId, 0);
        answerBody.put("replyToId", targetId);
        var answer = success(author, post(createPath), answerBody);
        long answerId = answer.path("id").asLong();
        String sharedAnswer = "/api/v1/feed/comments/" + answer.path("publicId").asText();
        String replies = "/api/feed/comments/" + rootId + "/replies";

        success(targetAuthor, delete("/api/feed/comments/" + targetId), null);
        mvc.perform(get("/api/v1/feed/comments/" + target.path("publicId").asText())).andExpect(status().isNotFound());
        mvc.perform(get(replies)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].replyMention.nickname").value(nickname));

        var pastRetention = LocalDateTime.now(ZoneOffset.UTC).minusDays(31);
        comments.findById(targetId).orElseThrow().delete(pastRetention);
        comments.flush();
        commentRetention.run();
        var erased = comments.findById(targetId).orElseThrow();
        assertThat(erased.getContent()).isEmpty();
        assertThat(erased.getDeletedAt()).isNull();
        mvc.perform(get(sharedAnswer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replyMention.profilePublicId").value(targetProfileId));
        String authorComments = "/api/profiles/" + answer.path("author").path("publicId").asText() + "/comments";
        mvc.perform(as(author, get(authorComments))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].replyMention.nickname").value(nickname))
                .andExpect(jsonPath("$.data.content[0].replyMention.profilePublicId").value(targetProfileId))
                .andExpect(jsonPath("$.data.content[0].comment.replyMention.profilePublicId").value(targetProfileId))
                .andExpect(jsonPath("$.data.content[0].comment.replyMention.nickname").value(nickname));

        success(targetAuthor, put("/api/feed/me/profile"), Map.of("nickname", nickname, "bio", "",
                "visibility", "PRIVATE", "useAccountAvatar", false));
        mvc.perform(get(sharedAnswer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replyMention.nickname").value(nickname))
                .andExpect(jsonPath("$.data.replyMention.profilePublicId").doesNotExist());
        mvc.perform(as(author, get(authorComments))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.content[0].replyMention.nickname").value(nickname))
                .andExpect(jsonPath("$.data.content[0].replyMention.profilePublicId").doesNotExist())
                .andExpect(jsonPath("$.data.content[0].comment.replyMention.profilePublicId").doesNotExist());

        success(author, delete("/api/feed/comments/" + answerId), null);
        comments.findById(answerId).orElseThrow().delete(pastRetention);
        comments.flush();
        commentRetention.run();
        commentRetention.run();
        assertThat(comments.findById(answerId)).isEmpty();
        assertThat(comments.findById(targetId)).isEmpty();
    }

    @Test void reportApiRequiresAReasonAndCannotUndoANewerAdministratorsHold() throws Exception {
        Member author = actor(Role.USER), reporter = actor(Role.USER), admin = actor(Role.ADMIN);
        long postId = success(author, post("/api/feed/posts"), postBody("신고 대상 글", false, 0)).path("id").asLong();
        success(reporter, post("/api/feed/posts/" + postId + "/reports"), Map.of("reason", "SPAM", "detail", "점검 신고"));
        var list = success(admin, get("/api/admin/feed/reports"), null);
        long reportId = list.path("content").get(0).path("id").asLong();
        mvc.perform(as(admin, patch("/api/admin/feed/reports/" + reportId)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(Map.of("status", "RESOLVED", "hold", true, "note", " ", "revision", 0))))
                .andExpect(status().isBadRequest());
        success(admin, patch("/api/admin/feed/reports/" + reportId), Map.of("status", "RESOLVED", "hold", true, "note", "분쟁 보류", "revision", 0));
        mvc.perform(as(admin, patch("/api/admin/feed/reports/" + reportId)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(Map.of("status", "OPEN", "hold", false, "note", "이전 창", "revision", 0))))
                .andExpect(status().isConflict());
        mvc.perform(as(admin, get("/api/admin/feed/reports/" + reportId))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.hold").value(true)).andExpect(jsonPath("$.data.note").value("분쟁 보류"))
                .andExpect(jsonPath("$.data.revision").value(1));
    }

    @Test void aBenefitStaysOutOfTheFeedAndEditingAnApprovedBenefitRequiresReviewAgain() throws Exception {
        Member owner = actor(Role.BUSINESS), admin = actor(Role.ADMIN);
        var store = stores.saveAndFlush(kr.it.reserve.store.entity.Store.builder().owner(owner).name("점검 가게")
                .status(kr.it.reserve.store.entity.StoreStatus.ACTIVE).build());
        var photo = media.saveAndFlush(kr.it.reserve.feed.entity.FeedMedia.create(owner,
                kr.it.reserve.file.util.FileStoragePaths.feedImage(owner.getId()) + "fixture.bin", "image/jpeg", 1200, 800, 100,
                java.time.LocalDateTime.now(java.time.ZoneOffset.UTC)));
        var request = new java.util.HashMap<String, Object>();
        request.put("storeId", store.getId()); request.put("title", "첫 혜택"); request.put("content", "혜택 내용");
        request.put("newsType", "BENEFIT"); request.put("startsAt", java.time.OffsetDateTime.now(java.time.ZoneOffset.UTC).minusMinutes(1));
        request.put("endsAt", java.time.OffsetDateTime.now(java.time.ZoneOffset.UTC).plusDays(1));
        request.put("mediaIds", List.of(photo.getId())); request.put("draft", false); request.put("benefitRequested", true);
        request.put("clientRequestId", UUID.randomUUID().toString());
        var submitted = success(owner, post("/api/store-news"), request);
        long id = submitted.path("id").asLong();
        String publicId = submitted.path("publicId").asText();
        String shared = "/api/v1/promotions/public/" + publicId;
        mvc.perform(get(shared)).andExpect(status().isNotFound());
        org.assertj.core.api.Assertions.assertThat(submitted.path("benefitState").asText()).isEqualTo("PENDING");
        mvc.perform(get("/api/promotions/public/" + id)).andExpect(status().isNotFound());
        var approved = success(admin, patch("/api/admin/promotions/applications/" + id),
                Map.of("revision", submitted.path("revision").asLong(), "approved", true, "note", "사진과 조건 확인"));
        mvc.perform(get("/api/promotions/public/" + id)).andExpect(status().isOk());
        mvc.perform(get(shared)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.publicId").value(publicId))
                .andExpect(jsonPath("$.data.storePublicId").value(store.getPublicId()));
        mvc.perform(get("/api/feed/posts")).andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
        request.put("title", "수정한 혜택"); request.put("revision", approved.path("revision").asLong());
        var edited = success(owner, put("/api/store-news/" + id), request);
        org.assertj.core.api.Assertions.assertThat(edited.path("publicId").asText()).isEqualTo(publicId);
        mvc.perform(get(shared)).andExpect(status().isNotFound());
        org.assertj.core.api.Assertions.assertThat(edited.path("benefitState").asText()).isEqualTo("PENDING");
        mvc.perform(get("/api/promotions/public/" + id)).andExpect(status().isNotFound());
        mvc.perform(as(admin, patch("/api/admin/promotions/applications/" + id)).contentType(MediaType.APPLICATION_JSON)
                .content(mapper.writeValueAsBytes(Map.of("revision", approved.path("revision").asLong(), "approved", true, "note", "옛 심사"))))
                .andExpect(status().isConflict());
    }

    @Test void profileHeartsSurviveNewRequestsAndRoomNamesRespectRecipientSettings() throws Exception {
        Member reader = actor(Role.USER), author = actor(Role.USER);
        var target = success(author, put("/api/feed/me/profile"), Map.of("nickname", "프로필 시험", "bio", "",
                "visibility", "PUBLIC", "useAccountAvatar", false, "acceptsDirectMessages", true));
        String id = target.path("publicId").asText();
        String list = "/api/feed/me/profile-favorites", favorite = list + "/" + id;
        mvc.perform(get(list)).andExpect(status().isUnauthorized());
        success(reader, put(favorite), Map.of("liked", true));
        success(reader, put(favorite), Map.of("liked", true));
        mvc.perform(as(reader, get(list))).andExpect(status().isOk()).andExpect(jsonPath("$.data.content.length()").value(1))
                .andExpect(jsonPath("$.data.content[0].publicId").value(id));
        mvc.perform(as(author, get(list))).andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
        var room = success(reader, post("/api/chat/direct/profiles/" + id + "/open"), null);
        org.assertj.core.api.Assertions.assertThat(room.path("counterpartPublicProfileId").asText()).isEqualTo(id);
        mvc.perform(as(reader, get("/api/profiles/" + id))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.canMessage").value(true));
        success(author, put("/api/feed/me/profile"), Map.of("nickname", "프로필 시험", "bio", "",
                "visibility", "PRIVATE", "useAccountAvatar", false, "acceptsDirectMessages", false));
        mvc.perform(as(reader, get("/api/profiles/" + id))).andExpect(status().isNotFound());
        mvc.perform(as(reader, get(list))).andExpect(status().isOk()).andExpect(jsonPath("$.data.content").isEmpty());
        success(reader, put(favorite), Map.of("liked", false));
    }

    private Member actor(Role role) throws Exception {
        String key = UUID.randomUUID().toString().substring(0, 8);
        Member member = members.saveAndFlush(Member.builder().name("테스트 계정").email(key + "@example.test")
                .role(role).termsAgreed(true).emailNotificationEnabled(false).build());
        success(member, put("/api/feed/me/profile"), Map.of("nickname", "점검_" + key, "bio", "", "useAccountAvatar", false));
        return member;
    }
    private MockHttpServletRequestBuilder as(Member member, MockHttpServletRequestBuilder request) {
        return request.with(authentication(new UsernamePasswordAuthenticationToken(member, null,
                List.of(new SimpleGrantedAuthority("ROLE_" + member.getRole().name()))))).with(csrf());
    }
    private JsonNode success(Member member, MockHttpServletRequestBuilder request, Object body) throws Exception {
        as(member, request);
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(body));
        return mapper.readTree(mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("data");
    }
    private Map<String, Object> postBody(String text, boolean draft, long revision) {
        return Map.of("content", text, "draft", draft, "revision", revision, "mediaIds", List.of(), "clientRequestId", UUID.randomUUID().toString());
    }
    private Map<String, Object> comment(String text, Long parent, long revision) {
        var body = new java.util.HashMap<String, Object>();
        body.put("content", text); body.put("parentId", parent); body.put("revision", revision); body.put("clientRequestId", UUID.randomUUID().toString()); return body;
    }
}
