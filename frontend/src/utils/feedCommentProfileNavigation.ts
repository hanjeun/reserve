import useAuthStore from '../store/useAuthStore';
import { postCommentsPath } from './feed';
import { currentSession, isCurrentSession } from '../api/sessionScope';
import type { Comment } from '../services/feedInteractionService';

type Session = { user?: { id: number; role: string } | null; sessionRevision: number };
type DraftImage = { uid: string; id?: number; file?: File; url?: string };
type CommentDraft = {
    postId: number; content: string; images: DraftImage[]; nonce: string | null;
    target: { edit?: Comment; parent?: Comment } | null;
};
type SavedDraft = CommentDraft & { key: string; memberId: number; session: number; path: string };

// 계정 설정 방문 중 작성기 하나를 현재 탭 메모리에 보존한다.
// 파일은 메모리에 두고 미리보기 URL은 댓글 컴포넌트에서 해제한다.
let draft: SavedDraft | null = null;

export const rememberFeedCommentForProfile = ({ postId, postPublicId, content, images, target, nonce }: CommentDraft & { postPublicId: string }) => {
    const memberId: number | undefined = useAuthStore.getState().user?.id;
    const path = postCommentsPath(postPublicId);
    if (!memberId || !path || !Number.isSafeInteger(postId) || postId <= 0) return null;
    draft = {
        key: crypto.randomUUID(), memberId, session: currentSession().epoch, postId, path, content, target, nonce,
        images: images.map(({ url, ...image }) => image.file ? image : { ...image, url }),
    };
    return draft.key;
};

export const readFeedCommentForProfile = (postId?: number | null) => {
    if (!draft || !isCurrentSession(draft.session) || draft.memberId !== useAuthStore.getState().user?.id) return null;
    return postId == null || draft.postId === postId ? draft : null;
};

export const forgetFeedCommentForProfile = (key?: string | null) => { if (draft?.key === key) draft = null; };

const unsubscribe = useAuthStore.subscribe((current: Session, previous: Session) => {
    if (current.user?.id !== previous.user?.id || current.user?.role !== previous.user?.role
        || current.sessionRevision !== previous.sessionRevision) draft = null;
});
const hot = import.meta.hot;
hot?.dispose(() => { unsubscribe(); draft = null; });
