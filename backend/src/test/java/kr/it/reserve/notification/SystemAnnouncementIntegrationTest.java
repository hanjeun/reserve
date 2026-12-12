package kr.it.reserve.notification;

import com.fasterxml.jackson.databind.ObjectMapper;
import kr.it.reserve.member.entity.Member;
import kr.it.reserve.member.entity.Role;
import kr.it.reserve.member.repository.MemberRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.jdbc.datasource.init.ResourceDatabasePopulator;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import javax.imageio.ImageIO;
import javax.sql.DataSource;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.UUID;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:system-announcement;MODE=MySQL;DB_CLOSE_DELAY=-1",
        "reserve.chat.announcements-enabled=true"
})
@AutoConfigureMockMvc
class SystemAnnouncementIntegrationTest {
    private static final String SEND = "/api/admin/chat/announcements";
    private static final String INBOX = "/api/chat/notifications";
    @Autowired DataSource db;
    @Autowired MemberRepository members;
    @Autowired MockMvc mvc;

    @Test
    void confirmsAudienceAndPersistsOneNoticeWithPrivatePhotosAndSeparateReadState() throws Exception {
        new ResourceDatabasePopulator(new ClassPathResource("db/manual/system-announcements.sql")).execute(db);
        var admin = member(Role.ADMIN, true);
        var reader = member(Role.USER, true);
        var pendingTerms = member(Role.USER, false);
        var photo = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(480, 360, BufferedImage.TYPE_INT_RGB), "png", photo);
        var original = photo.toByteArray();
        var part = new MockMultipartFile("photos", "notice.png", "image/png", original);
        String requestId = UUID.randomUUID().toString();

        mvc.perform(get(SEND + "/audience").param("audience", "ALL_MEMBERS").with(signedIn(admin)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.recipients").value(2));
        mvc.perform(multipart(SEND).file(part).param("requestId", requestId).param("audience", "ALL_MEMBERS")
                .param("expectedRecipients", "2").with(signedIn(reader)).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(multipart(SEND).file(part).param("requestId", requestId).param("audience", "ALL_MEMBERS")
                .param("expectedRecipients", "3").with(signedIn(admin)).with(csrf())).andExpect(status().isConflict());
        mvc.perform(get(INBOX).with(signedIn(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.announcements.items").isEmpty());

        var sent = mvc.perform(multipart(SEND).file(part).param("requestId", requestId).param("audience", "ALL_MEMBERS")
                .param("expectedRecipients", "2").param("content", "로컬 합성 공지").with(signedIn(admin)).with(csrf()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.recipients").value(2)).andReturn();
        long id = new ObjectMapper().readTree(sent.getResponse().getContentAsString()).at("/data/id").asLong();
        mvc.perform(multipart(SEND).file(part).param("requestId", requestId).param("audience", "ALL_MEMBERS")
                .param("expectedRecipients", "2").param("content", "로컬 합성 공지").with(signedIn(admin)).with(csrf()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(id));
        mvc.perform(multipart(SEND).param("requestId", UUID.randomUUID().toString()).param("audience", "SELF")
                .param("expectedRecipients", "1").param("content", "내게만 보이는 공지").with(signedIn(admin)).with(csrf()))
                .andExpect(status().isOk());

        String url = INBOX + "/announcements/" + id + "/photos/0";
        mvc.perform(get(INBOX).with(signedIn(reader))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.announcements.items.length()").value(1))
                .andExpect(jsonPath("$.data.announcements.items[0].content").value("로컬 합성 공지"))
                .andExpect(jsonPath("$.data.announcements.items[0].photos[0].url").value(url));
        mvc.perform(get(url)).andExpect(status().isUnauthorized());
        mvc.perform(get(url).with(signedIn(pendingTerms))).andExpect(status().isNotFound());
        mvc.perform(get(url).with(signedIn(reader))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store")).andExpect(content().bytes(original));
        mvc.perform(get(url + "/thumbnail").with(signedIn(reader))).andExpect(status().isOk())
                .andExpect(content().contentType(MediaType.IMAGE_JPEG));
        mvc.perform(post(INBOX + "/read").param("split", "true").with(signedIn(reader)).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"announcementIds\":[" + id + "]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.changed").value(1)).andExpect(jsonPath("$.data.unread").value(0));
        mvc.perform(get("/api/chat/unread").param("split", "true").with(signedIn(admin)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.notifications").value(2));
    }

    private Member member(Role role, boolean terms) {
        return members.save(Member.builder().name("합성 회원").email(UUID.randomUUID() + "@example.test").role(role).termsAgreed(terms).build());
    }

    private static RequestPostProcessor signedIn(Member member) {
        var authority = new SimpleGrantedAuthority("ROLE_" + member.getRole().name());
        return authentication(UsernamePasswordAuthenticationToken.authenticated(member, null, List.of(authority)));
    }
}
