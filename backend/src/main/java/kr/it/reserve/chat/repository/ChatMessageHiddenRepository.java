package kr.it.reserve.chat.repository;

import kr.it.reserve.chat.entity.ChatMessageHidden;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Slice;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.Collection;
import java.util.List;

public interface ChatMessageHiddenRepository extends JpaRepository<ChatMessageHidden, Long> {
    boolean existsByMemberIdAndMessageId(Long memberId, Long messageId);

    // 방 잠금 아래에서 아직 보이는 메시지만 추가해 기존 개별 삭제의 커서를 보존해요.
    @Modifying(flushAutomatically = true)
    @Query(value = """
            INSERT INTO chat_message_hidden (message_id, member_id, hidden_at)
            SELECT m.id, :memberId, :hiddenAt
              FROM chat_message m
              LEFT JOIN chat_message_hidden h ON h.message_id = m.id AND h.member_id = :memberId
             WHERE m.room_id = :roomId AND h.id IS NULL
             ORDER BY m.id
            """, nativeQuery = true)
    int hideVisibleInRoom(@Param("roomId") Long roomId, @Param("memberId") Long memberId,
                          @Param("hiddenAt") LocalDateTime hiddenAt);

    @Query("SELECT hidden.message.id FROM ChatMessageHidden hidden WHERE hidden.member.id = :memberId AND hidden.message.id IN :messageIds")
    List<Long> findHiddenMessageIds(@Param("memberId") Long memberId, @Param("messageIds") Collection<Long> messageIds);

    @Query("SELECT DISTINCT hidden.message.room.id FROM ChatMessageHidden hidden WHERE hidden.member.id = :memberId AND hidden.message.room.id IN :roomIds")
    List<Long> findHiddenRoomIds(@Param("memberId") Long memberId, @Param("roomIds") Collection<Long> roomIds);

    Slice<ChatMessageHidden> findByMember_IdAndMessage_Room_IdAndIdGreaterThanOrderByIdAsc(
            Long memberId, Long roomId, Long afterId, Pageable pageable);

    void deleteByMemberId(Long memberId);
}
