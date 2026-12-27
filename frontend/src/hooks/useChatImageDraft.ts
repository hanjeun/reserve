import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { arrayMove } from '@dnd-kit/sortable';
import useAuthStore from '../store/useAuthStore';
import chatService from '../services/chatService';
import { chatAttachmentError, chatAttachmentKind, CHAT_DOCUMENT_MAX_BYTES, CHAT_PHOTO_MAX_BYTES } from '../utils/chatAttachments';

type DraftScope = { sessionRevision: number; threadKey: string | null };
type Draft = { scope: DraftScope; files: File[]; selectionError: string };
type PhotoPolicy = { enabled: boolean; maxTotalBytes: number };

const EMPTY_FILES: File[] = [];

const emptyDraft = (scope: DraftScope): Draft => ({ scope, files: EMPTY_FILES, selectionError: '' });

/* 초안 파일은 방과 로그인 세션의 메모리에서만 유지한다. */
export default function useChatImageDraft(threadKey: string | null, photoPolicy?: PhotoPolicy | null) {
    const sessionRevision: number = useAuthStore(state => state.sessionRevision);
    const isLoggedIn: boolean = useAuthStore(state => state.isLoggedIn);
    const scope = useMemo(() => ({ sessionRevision, threadKey }), [sessionRevision, threadKey]);
    const [draft, setDraft] = useState(() => emptyDraft(scope));
    if (draft.scope !== scope) setDraft(emptyDraft(scope));
    const { data, isLoading, error, isFetching, refetch } = useQuery({
        queryKey: ['chat', 'image-config', sessionRevision],
        queryFn: () => chatService.getImageConfig(),
        enabled: isLoggedIn && threadKey != null && photoPolicy == null,
        staleTime: 60_000,
        retry: false,
    });
    const enabled = photoPolicy ? isLoggedIn && photoPolicy.enabled : Boolean(data?.enabled);
    const documentsEnabled = !photoPolicy && enabled && data?.documentsEnabled === true;
    const photoMax = photoPolicy?.maxTotalBytes ?? data?.maxBytes ?? CHAT_PHOTO_MAX_BYTES;
    const documentMax = data?.maxDocumentBytes ?? CHAT_DOCUMENT_MAX_BYTES;
    const edit = (update: (current: Draft) => Draft) => {
        if (useAuthStore.getState().sessionRevision !== sessionRevision) return;
        setDraft(current => current.scope === scope ? update(current) : current);
    };
    return {
        files: draft.scope === scope ? draft.files : EMPTY_FILES,
        selectionError: draft.scope === scope ? draft.selectionError : '',
        scopeKey: `${sessionRevision}:${threadKey}`,
        enabled,
        documentsEnabled,
        loading: !photoPolicy && isLoading,
        error: photoPolicy ? null : error,
        refetching: isFetching,
        refetch,
        choose: (selected: readonly File[] | FileList) => {
            if (!enabled || (!photoPolicy && error) || threadKey == null || !selected.length) return;
            edit(current => {
                const additions = [...new Set(selected)].filter(file => !current.files.includes(file));
                const selectionError = chatAttachmentError(additions, current.files.length, { documentsEnabled, photoMax, documentMax });
                if (selectionError) return { ...current, selectionError };
                const files = [...current.files, ...additions];
                if (photoPolicy && files.reduce((bytes, file) => bytes + file.size, 0) > photoMax)
                    return { ...current, selectionError: '사진 합계가 7MB를 넘을 수 없어요.' };
                return { scope, selectionError: '', files };
            });
        },
        remove: (selected: File) => edit(current => ({ scope, selectionError: '', files: current.files.filter(file => file !== selected) })),
        movePhoto: (source: File, target: File) => {
            if (!enabled || (!photoPolicy && error) || threadKey == null || source === target
                || chatAttachmentKind(source) !== 'photo' || chatAttachmentKind(target) !== 'photo') return;
            edit(current => {
                const from = current.files.indexOf(source);
                const to = current.files.indexOf(target);
                if (from < 0 || to < 0) return current;
                return { ...current, files: arrayMove(current.files, from, to) };
            });
        },
        clear: () => edit(() => emptyDraft(scope)),
        restore: (selected: File[]) => edit(current => current.files.length ? current : { scope, selectionError: '', files: selected }),
    };
}
