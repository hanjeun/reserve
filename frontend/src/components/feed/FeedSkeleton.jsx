import PropTypes from 'prop-types';
import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import Bone from '../common/Bone';
import IconToolSkeleton from '../common/IconToolSkeleton';
import SkeletonText from '../common/SkeletonText';
import PageContainer from '../common/PageContainer';
import StoreCardSkeleton from '../common/StoreCardSkeleton';
import StoreListRowSkeleton from '../store/StoreListRowSkeleton';
import { PageTitle } from '../common/PageTypography';
import FilterToolbarSkeleton from '../common/FilterToolbarSkeleton';
import { StateIllustrationSkeleton } from '../common/StateIllustration';
import { fontSize } from '../../styles/tokens';
import ManagementListToolbar from '../common/ManagementListToolbar';
import { FEED_NOTIFICATION_RETENTION_NOTE } from '../../constants/feedNotifications';
import { PROFILE_TAB_LABELS } from '../../utils/feed';
import { readFeedMediaHint } from '../../utils/feedMediaHint';

function FeedPreparationSkeleton({ title = '피드를 준비하고 있어요.', description = '글·사진을 나눌 수 있도록 준비 중이에요.' }) {
    return <section className="reserve-data-state" aria-hidden="true" style={{
        '--data-state-title-size': fontSize['2xl'], '--data-state-description-size': fontSize.base,
    }}>
        <span className="reserve-data-state__illustration"><StateIllustrationSkeleton size="md" /></span>
        <div className="reserve-data-state__body"><div className="reserve-data-state__copy">
            <p className="reserve-data-state__title"><SkeletonText>{title}</SkeletonText></p>
            {description && <p className="reserve-data-state__description"><SkeletonText>{description}</SkeletonText></p>}</div></div>
    </section>;
}
FeedPreparationSkeleton.propTypes = { title: PropTypes.string, description: PropTypes.string };

export function ProfileStoreToolsSkeleton({ hasFilter = false }) {
    return <div className="reserve-favorites-toolbar">
        <IconToolSkeleton />
        {hasFilter && <IconToolSkeleton />}
    </div>;
}
ProfileStoreToolsSkeleton.propTypes = { hasFilter: PropTypes.bool };

export function ProfileStoreResultsSkeleton({ list = false, favorites = false }) {
    const grid = favorites ? 'rsv-fav-grid' : 'rsv-store-grid';
    return <div className={list ? 'reserve-store-list-rows' : grid} aria-hidden="true">
        {list ? <StoreListRowSkeleton count={favorites ? 8 : 4} /> : <StoreCardSkeleton count={favorites ? 8 : 4} />}
    </div>;
}
ProfileStoreResultsSkeleton.propTypes = { list: PropTypes.bool, favorites: PropTypes.bool };

export function ProfileStoreSkeleton({ list = false, favorites = false, hasFilter = false }) {
    const tools = <ProfileStoreToolsSkeleton hasFilter={hasFilter} />;
    return <div className={favorites ? 'reserve-profile-favorites' : 'reserve-profile-stores'} aria-hidden="true">
        {favorites ? <FilterToolbarSkeleton extra={tools} extraSkeleton={tools} /> : tools}
        <ProfileStoreResultsSkeleton list={list} favorites={favorites} />
    </div>;
}
ProfileStoreSkeleton.propTypes = { list: PropTypes.bool, favorites: PropTypes.bool, hasFilter: PropTypes.bool };

export function ProfileTabsSkeleton({ tabs, profileTab }) {
    const active = tabs?.includes(profileTab) ? profileTab : tabs?.[0];
    return <div className="reserve-profile-tabs reserve-profile-tabs-skeleton" aria-hidden="true">
        <div className="reserve-route-panel-tabs">
            {tabs ? <div className="reserve-route-panel-tabs-list">
                {tabs.map(key => <span key={key} className={`reserve-route-panel-tab${key === active ? ' is-active' : ''}`}>
                    <SkeletonText>{PROFILE_TAB_LABELS[key]}</SkeletonText>
                </span>)}
            </div> : <Bone width="min(100%, 240px)" height={44} borderRadius={22} />}
        </div>
    </div>;
}
ProfileTabsSkeleton.propTypes = { tabs: PropTypes.arrayOf(PropTypes.string), profileTab: PropTypes.string };

// 댓글과 리뷰에는 게시물의 큰 사진 자리를 미리 잡지 않아요.
export function ProfileActivitySkeleton({ tab }) {
    if (tab !== 'comments' && tab !== 'reviews') return <FeedSkeleton />;
    const comment = tab === 'comments';
    const size = comment ? 32 : 36;
    return <div className={comment ? 'reserve-feed-comments' : 'reserve-feed-list reserve-review-list'}
        aria-label={comment ? '댓글을 불러오는 중' : '리뷰를 불러오는 중'} aria-busy="true" data-feed-loading="true">
        {[0, 1, 2].map(key => <div key={key} className={comment ? 'reserve-feed-comment-block' : 'reserve-review-list-row'} aria-hidden="true">
            <div className={comment ? 'reserve-feed-comment is-thread-comment' : 'reserve-feed-post'}>
                <div className="reserve-feed-post-avatar"><Bone width={size} height={size} borderRadius="50%" /></div>
                <div className={comment ? 'reserve-feed-comment-content' : 'reserve-feed-post-content'}>
                    <header className="reserve-feed-post-header">
                        <div className="reserve-feed-post-byline"><Bone width={100} height={16} /><Bone width={48} height={14} /></div>
                        {!comment && <Bone width={88} height={15} style={{ marginBlock: 6 }} />}
                    </header>
                    <Bone width="70%" height={16} style={{ marginBlock: 4 }} />
                    <div className={comment ? 'reserve-feed-comment-actions' : 'reserve-feed-interactions'}><IconToolSkeleton /><IconToolSkeleton /></div>
                </div>
            </div>
        </div>)}
    </div>;
}
ProfileActivitySkeleton.propTypes = { tab: PropTypes.string };

export function FeedPageSkeleton({ kind = 'feed', view = 'all', enabled = true, signedIn = false, authPending = false, notificationsEnabled = false, postId, ownProfile, profileTabs, profileTab, profileList, profileFilter }) {
    const detail = kind === 'feed-detail';
    const profile = kind === 'feed-author';
    if (!detail && !profile) return <section className="reserve-benefits-page reserve-feed-page reserve-feed-directory" aria-label="피드를 불러오는 중" aria-busy="true">
        {enabled && <div className="reserve-feed-directory-tools" aria-hidden="true">
            <div className="reserve-feed-write-tools"><IconToolSkeleton />
                {(signedIn || authPending) && <IconToolSkeleton />}{(signedIn || authPending) && notificationsEnabled && <IconToolSkeleton />}</div>
            <div className="reserve-feed-column-tools">
                {view !== 'mine' && view !== 'drafts' && <IconToolSkeleton kind="navigation" />}
                <IconToolSkeleton />
            </div>
        </div>}
        {enabled ? <FeedSkeleton /> : <FeedPreparationSkeleton />}
    </section>;
    const activeTab = profileTabs && !profileTabs.includes(profileTab) ? profileTabs[0] : profileTab;
    const stores = profile && activeTab === 'stores';
    const favorites = profile && activeTab === 'favorites';
    return <PageContainer size="md" paddingTop="12px" paddingX="0px" paddingBottom="40px"
        style={{ maxWidth: 640, backgroundColor: 'transparent' }}
        className="reserve-feed-page" aria-label={profile ? '프로필을 불러오는 중' : '피드를 불러오는 중'} aria-busy="true">
        <div className={profile ? 'reserve-profile-heading' : undefined}>
            <header className="reserve-feed-heading"><IconToolSkeleton kind="navigation" /><PageTitle level={1} loading>{detail ? '게시물' : '프로필'}</PageTitle></header>
            {profile && <div className="reserve-feed-profile"><Bone width={64} height={64} borderRadius={50} />
                <div><h2 className="reserve-identity-name"><SkeletonText>공개 닉네임</SkeletonText></h2><p><SkeletonText>소개가 없어요.</SkeletonText></p></div>
                {ownProfile && <IconToolSkeleton />}
            </div>}
            {profile && ownProfile && <ProfileTabsSkeleton tabs={profileTabs} profileTab={profileTab} />}
        </div>
        {stores || favorites ? <ProfileStoreSkeleton list={profileList} favorites={favorites} hasFilter={profileFilter} />
            : profile ? <ProfileActivitySkeleton tab={activeTab} /> : <FeedSkeleton detail={detail} postId={postId} />}
    </PageContainer>;
}
FeedPageSkeleton.propTypes = { kind: PropTypes.string, ownView: PropTypes.bool, signedIn: PropTypes.bool, authPending: PropTypes.bool, view: PropTypes.string, region: PropTypes.string, enabled: PropTypes.bool, notificationsEnabled: PropTypes.bool, postId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]), ownProfile: PropTypes.bool, profileTabs: PropTypes.arrayOf(PropTypes.string), profileTab: PropTypes.string, profileList: PropTypes.bool, profileFilter: PropTypes.bool };

export function FeedReportListSkeleton({ label = '피드·가게 소식 신고를 불러오는 중' }) {
    return <ul className="reserve-feed-report-list" aria-label={label} aria-busy="true">
        {['first', 'second', 'third', 'fourth'].map(key => <li key={key}><div><Bone width={110} height={22} />
            <Bone width={150} height={13} style={{ marginTop: 8 }} /></div><Bone width={68} height={36} /></li>)}
    </ul>;
}
FeedReportListSkeleton.propTypes = { label: PropTypes.string };

export function FeedNotificationsSkeleton() {
    return <ul className="reserve-feed-notification-list" aria-label="피드 알림을 불러오는 중" aria-busy="true">
        {['first', 'second', 'third', 'fourth'].map(key => <li key={key}><div className="reserve-feed-notification-skeleton" aria-hidden="true">
            <Bone width={36} height={36} borderRadius={50} />
            <div><Bone width={90} height={18} /><Bone width={190} height={16} style={{ marginTop: 6 }} /><Bone width={50} height={13} style={{ marginTop: 6 }} /></div>
        </div></li>)}
    </ul>;
}

export function FeedNotificationsPageSkeleton({ enabled = true }) {
    return <PageContainer size="md" className="reserve-feed-page reserve-feed-notifications-page" style={{ maxWidth: 640 }} aria-label="피드 알림을 불러오는 중" aria-busy="true">
        <PageTitle level={1} loading>피드 알림</PageTitle>
        <div className="reserve-feed-notification-tools" aria-hidden="true">
            <div className="reserve-feed-notification-back"><IconToolSkeleton kind="navigation" /></div>
            <IconToolSkeleton />
            <IconToolSkeleton />
        </div>
        {enabled ? <FeedNotificationsSkeleton /> : <FeedPreparationSkeleton title="피드 알림을 준비하고 있어요." description={null} />}
        <p className="reserve-feed-note"><SkeletonText>{FEED_NOTIFICATION_RETENTION_NOTE}</SkeletonText></p>
    </PageContainer>;
}
FeedNotificationsPageSkeleton.propTypes = { enabled: PropTypes.bool };

export function FeedReportsSkeleton({ mode = 'reports' }) {
    return <div><ManagementListToolbar leading={<div className="reserve-segmented"><Bone width="100%" height={44} /></div>}
        trailing={<IconToolSkeleton />} />
        <FeedReportListSkeleton label={mode === 'comments' ? '댓글 신고를 불러오는 중' : mode === 'audit' ? '처리 기록을 불러오는 중' : undefined} /></div>;
}
FeedReportsSkeleton.propTypes = { mode: PropTypes.string };

function FeedMediaSkeleton({ images }) {
    if (!images) return <div className="reserve-feed-gallery"><Bone width="100%" height={260} borderRadius={12} /></div>;
    if (!images.length) return null;
    return <div className="reserve-feed-gallery" aria-hidden="true">
        <div className={`reserve-feed-media-strip${images.length === 1 ? ' is-single' : ''}`}>
            {images.map((image, index) => <div key={index} className="reserve-feed-media-item"
                style={{ '--feed-media-ratio': image.width > 0 && image.height > 0 ? image.width / image.height : 4 / 3 }}>
                <Bone height="100%" borderRadius="inherit" />
            </div>)}
        </div>
    </div>;
}
FeedMediaSkeleton.propTypes = { images: PropTypes.arrayOf(PropTypes.object) };

export default function FeedSkeleton({ detail = false, postId }) {
    const client = useContext(QueryClientContext);
    const images = detail ? readFeedMediaHint(client, postId) : undefined;
    return <div className="reserve-feed-skeleton" aria-label="피드를 불러오는 중" aria-busy="true" data-feed-loading="true">
        {Array.from({ length: detail ? 1 : 3 }, (_, index) => <div className="reserve-feed-post" key={index}>
            <div className="reserve-feed-post-avatar"><Bone width={36} height={36} borderRadius={50} /></div>
            <div className="reserve-feed-post-content">
                <header className="reserve-feed-post-header"><div className="reserve-feed-post-byline"><Bone width={100} height={16} /><Bone width={48} height={14} /></div></header>
                <div className={`reserve-feed-post-text${detail ? '' : ' is-summary'}`}><Bone width="85%" height={16} /><Bone width="62%" height={16} style={{ marginTop: 6 }} /></div>
                <FeedMediaSkeleton images={images} />
                <div className="reserve-feed-interactions" aria-hidden="true">{[0, 1, 2].map(action => <div key={action} style={{ display: 'grid', placeItems: 'center', width: 44, height: 44 }}><Bone width={20} height={20} borderRadius={6} /></div>)}</div>
            </div>
        </div>)}
    </div>;
}
FeedSkeleton.propTypes = { detail: PropTypes.bool, postId: PropTypes.oneOfType([PropTypes.number, PropTypes.string]) };
