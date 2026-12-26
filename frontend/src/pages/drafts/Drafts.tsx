import { useState } from 'react';
import { useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import TextLink from '../../components/common/TextLink';
import { PageDescription } from '../../components/common/PageTypography';
import WorkspaceLayout from '../../components/layout/WorkspaceLayout';
import WorkspacePanels from '../../components/layout/WorkspacePanels';
import StoreListViewToggle from '../../components/store/StoreListViewToggle';
import FeedEditor from '../../components/feed/FeedEditor';
import StoreNewsEditor from '../../components/store-news/StoreNewsEditor';
import { hasAdminAccess, hasOwnerAccess } from '../../constants/roles';
import { feedKeys, invalidateFeed, useFeedConfig } from '../../hooks/feedQueries';
import { isReadAccessDenied } from '../../hooks/liveUpdateQueries';
import { invalidateStoreNews, storeNewsKeys, useStoreNewsConfig } from '../../hooks/storeNewsQueries';
import useWorkspaceNavigate from '../../hooks/useWorkspaceNavigate';
import useMailDrafts from '../../hooks/useMailDrafts';
import useQueryParamsState from '../../hooks/useQueryParamState';
import feedService from '../../services/feedService';
import storeNewsService from '../../services/storeNewsService';
import useAuthStore from '../../store/useAuthStore';
import { FEED_PAGE_SIZE, feedPage, feedTotal } from '../../utils/feed';
import { LOCAL_DRAFT_TTL_MS } from '../../utils/localDraftDatabase';
import { deleteMailDraft } from '../../utils/mailDraftStorage';
import StoreDrafts from '../store/StoreDrafts';
import DraftList, { type DraftPanelProps } from './DraftList';
import { DRAFTS_TITLE, draftPath, draftView, draftWorkspace, type DraftTab, type DraftView } from './draftWorkspace';

type RemoteDraft = {
    id: number;
    state: string;
    revision?: number;
    content?: string | null;
    images?: readonly unknown[];
    title?: string | null;
    storeName?: string;
    updatedAt?: string;
    createdAt?: string;
};
type DraftPage = { content: RemoteDraft[]; totalElements?: number; page?: { totalElements: number } };
type RemotePanelProps = DraftPanelProps & {
    source: keyof typeof remoteSources;
    config: UseQueryResult<{ enabled: boolean }>;
};

const remoteSources = {
    posts: { queryKey: feedKeys.mine, read: feedService.myPosts, remove: feedService.remove, refresh: invalidateFeed,
        filter: { drafts: true }, kind: 'feed', label: '피드 초안',
        emptyTitle: '임시저장한 글이 없어요.', disabledTitle: '피드 작성을 준비하고 있어요.', to: '/feed', actionLabel: '피드 열기' },
    news: { queryKey: storeNewsKeys.mine, read: storeNewsService.mine, remove: storeNewsService.remove, refresh: invalidateStoreNews,
        filter: { state: 'DRAFT' }, kind: 'news', label: '가게 소식 초안',
        emptyTitle: '임시저장한 가게 소식이 없어요.', disabledTitle: '가게 소식 작성을 준비하고 있어요.',
        to: '/business?tab=news', actionLabel: '가게 소식 관리' },
} as const;

const postDraftName = (post: RemoteDraft) => {
    const text = post.content?.trim().replace(/\s+/g, ' ');
    if (!text) return post.images?.length ? '사진 게시글' : '내용 없는 게시글';
    return text.length > 64 ? `${text.slice(0, 64)}…` : text;
};

function RemoteDrafts({ source, config, overview, view, page, onPageChange }: RemotePanelProps) {
    const definition = remoteSources[source];
    const client = useQueryClient();
    const params = { page: page - 1, size: FEED_PAGE_SIZE, ...definition.filter };
    const settings = config.data;
    const enabled = settings?.enabled === true && !isReadAccessDenied(config.error);
    const query = useQuery<DraftPage>({ queryKey: definition.queryKey(params),
        queryFn: ({ signal }) => definition.read(params, signal), enabled, staleTime: 30_000,
        placeholderData: (previous, from) => isReadAccessDenied(from?.state.error) ? undefined : previous });
    const [editor, setEditor] = useState<{ id: number; open: boolean } | null>(null);
    const closeEditor = () => setEditor(current => current && ({ ...current, open: false }));
    const posts = source === 'posts';
    const rows = enabled && !query.isPlaceholderData ? (query.data?.content ?? []).filter(item => item.state === 'DRAFT').map(item => {
        const name = posts ? postDraftName(item) : item.title?.trim() || '제목 없는 가게 소식';
        return {
            key: item.id, name, detail: posts ? undefined : item.storeName, savedAt: item.updatedAt || item.createdAt,
            revision: item.revision, resume: () => setEditor({ id: item.id, open: true }),
        };
    }) : [];
    return <>
        <DraftList rows={rows} query={enabled ? query : config} total={enabled ? feedTotal(query.data) : 0} page={page}
            onPageChange={onPageChange} overview={overview} view={view} kind={definition.kind} label={definition.label}
            remove={row => {
                if (row.revision == null || !Number.isSafeInteger(row.revision) || row.revision < 0) return false;
                return posts ? remoteSources.posts.remove(row.key, row.revision)
                    : remoteSources.news.remove(row.key, row.revision, undefined);
            }}
            refresh={() => definition.refresh(client)}
            emptyTitle={enabled ? definition.emptyTitle : definition.disabledTitle}
            emptyAction={enabled ? <TextLink to={definition.to}>{definition.actionLabel}</TextLink> : undefined} />
        {enabled && editor && (posts
            ? <FeedEditor open={editor.open} post={{ id: editor.id }} config={settings} onClose={closeEditor} onSaved={closeEditor} />
            : <StoreNewsEditor open={editor.open} newsId={editor.id} onClose={closeEditor} onSaved={closeEditor} />)}
    </>;
}

function FeedDrafts(props: DraftPanelProps) {
    const config = useFeedConfig();
    return <RemoteDrafts {...props} source="posts" config={config} />;
}

function NewsDrafts(props: DraftPanelProps) {
    const config = useStoreNewsConfig(true);
    return <RemoteDrafts {...props} source="news" config={config} />;
}

function MailDrafts({ overview, view, page, onPageChange }: DraftPanelProps) {
    const { ownerId, query } = useMailDrafts();
    const drafts = query.data ?? [];
    const offset = (page - 1) * FEED_PAGE_SIZE;
    const mailboxUrl = '/admin?tab=mailbox&mailFolder=sent';
    const rows = drafts.slice(offset, offset + FEED_PAGE_SIZE).map(({ id, subject, toEmail, savedAt }) => {
        const name = subject.trim() || '제목 없는 메일';
        return { key: id, name, detail: toEmail, savedAt: new Date(savedAt).toISOString(), savedAtMs: savedAt,
            to: mailboxUrl, resumeState: { mailDraftResume: id } };
    });
    return <>
        {!overview && <PageDescription>메일 초안과 첨부 사진은 이 브라우저에 {LOCAL_DRAFT_TTL_MS / 86_400_000}일 동안 보관해요.</PageDescription>}
        <DraftList rows={rows} query={query} total={drafts.length} page={page} onPageChange={onPageChange} overview={overview} view={view}
            kind="mail" label="메일 초안" emptyTitle="임시저장한 메일이 없어요."
            remove={row => deleteMailDraft(ownerId, row.key, row.savedAtMs)} refresh={query.refetch}
            emptyAction={<TextLink to={mailboxUrl}>메일함 열기</TextLink>} />
    </>;
}

const panels = { posts: FeedDrafts, stores: StoreDrafts, news: NewsDrafts, mail: MailDrafts };

export default function Drafts() {
    const [{ tab, page: pageParam, view: viewParam }] = useQueryParamsState({ tab: '', page: '', view: 'list' });
    const role = useAuthStore(state => state.user?.role);
    const { groups, items, activeKey } = draftWorkspace(tab, hasOwnerAccess(role), hasAdminAccess(role), role === 'USER');
    const page = feedPage(pageParam);
    const view = draftView(viewParam);
    const navigate = useWorkspaceNavigate();
    const hrefFor = (key: DraftTab) => draftPath(key, 1, view);
    const onPageChange: DraftPanelProps['onPageChange'] = (value, options) => navigate(draftPath(activeKey, value, view), options);
    const draftItems = items.flatMap(({ key, label }) => key === 'all' ? [] : [{ key, label }]);
    const overview = <div className="reserve-draft-overview">
        {draftItems.map(({ key, label }) => {
            const Panel = panels[key];
            return <section className="reserve-draft-section" key={key} aria-labelledby={`drafts-${key}`}>
                <header className="reserve-draft-section-heading">
                    <h2 id={`drafts-${key}`}>{label}</h2>
                    <TextLink to={hrefFor(key)} aria-label={`${label} 모두 보기`}>모두 보기</TextLink>
                </header>
                <Panel overview view={view} page={1} onPageChange={onPageChange} />
            </section>;
        })}
    </div>;
    const content = [{ key: 'all', label: DRAFTS_TITLE, children: overview }, ...draftItems.map(({ key, label }) => {
        const Panel = panels[key];
        return { key, label, children: <Panel overview={false} view={view} page={page} onPageChange={onPageChange} /> };
    })];
    return <WorkspaceLayout title={DRAFTS_TITLE} groups={groups} activeKey={activeKey}
        hrefFor={hrefFor} onSelect={(key: DraftTab) => navigate(hrefFor(key))}>
        <div className="reserve-explore-filters">
            <StoreListViewToggle view={view} cardsLabel="카드형 보기로 전환"
                onChange={(next: DraftView) => navigate(draftPath(activeKey, page, next), { replace: true })} />
        </div>
        <WorkspacePanels activeKey={activeKey} items={content} />
    </WorkspaceLayout>;
}
