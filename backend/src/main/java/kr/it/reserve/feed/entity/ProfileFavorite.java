package kr.it.reserve.feed.entity;

import jakarta.persistence.*;
import kr.it.reserve.member.entity.Member;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

@Entity
@Table(name = "profile_favorite", uniqueConstraints = @UniqueConstraint(name = "uk_profile_favorite", columnNames = {"member_id", "profile_id"}))
public class ProfileFavorite {
    @Id @GeneratedValue(strategy = GenerationType.IDENTITY) @Column(name = "favorite_id") private Long id;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "member_id") @OnDelete(action = OnDeleteAction.CASCADE)
    private Member member;
    @ManyToOne(fetch = FetchType.LAZY, optional = false) @JoinColumn(name = "profile_id") @OnDelete(action = OnDeleteAction.CASCADE)
    private FeedProfile profile;

    protected ProfileFavorite() {}

    public ProfileFavorite(Member member, FeedProfile profile) {
        this.member = member;
        this.profile = profile;
    }
}
