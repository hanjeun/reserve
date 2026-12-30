import { useMemo } from 'react';
import { skipToken, useQueries, useQuery } from '@tanstack/react-query';
import api from '../../api/axios';
import { API_ENDPOINTS } from '../../constants';
import { adminKeys } from '../../hooks/queryKeys';
import useAuthStore from '../../store/useAuthStore';
import { loadMailImage, loadOriginalMail, mailFileRecord, type MailAttachmentSource } from '../../services/mailAttachmentService';
import { mailDocument } from './mailDocument';

const PRIVATE_FILE_QUERY = { gcTime: 0, staleTime: Infinity, retry: false, refetchOnWindowFocus: false };

type MailAttachmentOptions = {
    received: boolean;
    id: number | null;
    ownerId?: number | string | null;
    enabled?: boolean;
    files?: readonly MailAttachmentSource[];
    originalHtml?: string | null;
    originalAvailable?: boolean;
};
export type MailAttachmentsState = ReturnType<typeof useMailAttachments>;

export default function useMailAttachments({
    received, id, ownerId, enabled = true, files, originalHtml, originalAvailable = false,
}: MailAttachmentOptions) {
    const revision = useAuthStore(state => state.sessionRevision);
    const queryKey = [...adminKeys.mailAttachments(received, id), revision, ownerId];
    const active = enabled && id !== null && Number.isSafeInteger(id) && id > 0;
    const list = useQuery({
        ...PRIVATE_FILE_QUERY, queryKey, enabled: active && files == null,
        queryFn: !active ? skipToken : ({ signal }) =>
            api.get<MailAttachmentSource[]>(API_ENDPOINTS.MAIL.ATTACHMENTS(received, id), { signal }),
    });
    const input = files ?? list.data;
    const entries: readonly MailAttachmentSource[] | undefined = Array.isArray(input) ? input : undefined;
    const stored = useMemo(() => !active || !entries ? []
        : entries.map(file => mailFileRecord(file, received, id)).filter(file => file !== null), [active, entries, received, id]);
    const savedDocument = useMemo(() => mailDocument(originalHtml), [originalHtml]);
    // 아직 전송 중인 저장 사진을 누락으로 판단하지 않도록 데이터 대신 첨부 목록의 CID를 대조해요.
    const recover = active && received === true && originalAvailable === true && entries !== undefined && (!savedDocument ||
        Array.from(savedDocument.inlineIds).some(cid => !stored.some(file => file.kind === 'image' && file.contentId === cid)));
    const original = useQuery({
        ...PRIVATE_FILE_QUERY, queryKey: ['admin', 'mailOriginal', ownerId, revision, received, id],
        queryFn: !recover ? skipToken : ({ signal }) => loadOriginalMail(id, signal),
        enabled: recover, refetchOnReconnect: false,
    });
    const recovered = recover ? original.data : null;
    const html = savedDocument ? originalHtml : recovered?.html;
    const document = useMemo(() => savedDocument ?? mailDocument(recovered?.html), [savedDocument, recovered?.html]);
    const items = useMemo(() => {
        if (!recovered || !entries) return stored;
        const combined = entries.filter(Boolean).map(file => {
            const cid = file.original ? undefined : recovered.storedContentIds?.[file.id];
            return !file.contentId && cid ? { ...file, contentId: cid } : file;
        }).concat(recovered.attachments ?? []);
        return combined.map(file => mailFileRecord(file, received, id)).filter(file => file !== null);
    }, [stored, entries, recovered, received, id]);
    // 원본의 일반 첨부는 클릭할 때만 요청하고, 본문 사진만 자동으로 연결해요.
    const photos = items.filter(file => file.kind === 'image'
        && (!file.original || (file.contentId && document?.inlineIds.has(file.contentId))));
    const images = useQueries({
        queries: photos.map(file => ({
            ...PRIVATE_FILE_QUERY, queryKey: [...queryKey, file.uid],
            queryFn: ({ signal }) => loadMailImage(file, signal),
        })),
        combine: results => ({
            pairs: results.flatMap(({ data }, index) => {
                const cid = photos[index].contentId;
                return data && cid ? [[cid, data] as const] : [];
            }),
            previews: results.map(({ data, isFetching }, index) =>
                [photos[index].uid, { url: data, preparing: isFetching }] as const),
        }),
    });
    const cidImages = useMemo(() => new Map(images.pairs), [images.pairs]);
    const previews = new Map(images.previews);
    // 본문 첨부가 도착할 때마다 프레임이 바뀌어 외부 이미지까지 거듭 요청하지 않게 해요.
    const inlineLoading = !!document?.inlineIds.size && (original.isFetching || photos.some(file =>
        file.contentId && document.inlineIds.has(file.contentId) && previews.get(file.uid)?.preparing));
    return {
        files: items.map(file => ({ ...file, ...previews.get(file.uid) })), cidImages, html, document, inlineLoading,
        scope: queryKey.join('/'), loading: files == null && list.isLoading,
        error: files == null ? list.error : null, retry: list.refetch, retrying: list.isFetching,
    };
}
