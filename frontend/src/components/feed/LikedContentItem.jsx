import PropTypes from 'prop-types';
import { Link } from 'react-router-dom';
import { Typography } from 'antd';
import Card from '../common/Card';
import LoadingImage from '../common/LoadingImage';
import IconTool from '../common/IconTool';
import { FileTextOutlined, InfoCircleOutlined } from '../common/icons';
import InterfaceIcon from '../common/InterfaceIcon';
import Tooltip from '../common/Tooltip';
import TextLink from '../common/TextLink';
import ContentLikeButton from './ContentLikeButton';
import { feedMediaUrl, postCommentsPath, postPath } from '../../utils/feed';
import { benefitPath } from '../../utils/publicAddress';
import { storeDetailPath } from '../../utils/storePublicAddress';
import { storeCoverUrl } from '../../utils/storeImages';
import { BENEFIT_IMAGE_FALLBACK, getBenefitImageUrl } from '../../pages/discovery/benefitPresentation';
import { fontSize } from '../../styles/tokens';

export default function LikedContentItem({ item, view, onReport }) {
    const value = item.post || item.comment || item.news;
    const news = item.type === 'NEWS';
    const comment = item.type === 'COMMENT';
    const kind = news ? '가게 소식' : comment ? '댓글' : '게시물';
    const title = news ? value.title || '제목 없는 소식' : value.author?.nickname || '프로필';
    const content = value.content || value.excerpt || (comment ? '사진 댓글 보기' : '내용 보기');
    const to = news ? benefitPath(value.publicId) ?? '/benefits'
        : (comment ? postCommentsPath(value.postPublicId, value.publicId) : postPath(value.publicId)) ?? '/feed';
    const image = value.images?.[0];
    const original = feedMediaUrl(image?.url) || (news ? getBenefitImageUrl(value.mainImageUrl) : BENEFIT_IMAGE_FALLBACK);
    const src = storeCoverUrl(original, view === 'list' ? 'compact' : 'card');
    const storeName = news ? value.storeName : value.store?.name;
    const meta = storeName && <span className="reserve-store-list-row-meta">{storeName}</span>;
    const storePath = storeDetailPath(news ? { publicId: value.storePublicId } : value.store);
    const openLabel = news ? '혜택 보기' : `${kind} 보기`;
    const openIcon = news ? <InfoCircleOutlined aria-hidden="true" /> : comment ? <InterfaceIcon name="comment" /> : <FileTextOutlined aria-hidden="true" />;
    const tools = <>
        <span className="reserve-liked-view-tools">
            <IconTool label={openLabel} icon={openIcon} to={to} />
            {storePath && <IconTool label="가게 보기" icon={<InterfaceIcon name="store" />} to={storePath} />}
        </span>
        <span className="reserve-liked-action-tools">
            <ContentLikeButton type={item.type} targetId={item.targetId} showCount={false} />
            {!value.mine && onReport && <IconTool label={news ? '소식 신고' : comment ? '댓글 신고' : '게시물 신고'}
                icon={<InterfaceIcon name="report" />} onClick={() => onReport(item)} />}
        </span>
    </>;
    if (view === 'list') return <article className="reserve-store-list-row reserve-liked-list-row" data-list-item-id={`liked:${item.id}`}>
        <Link to={to} className="reserve-store-card-hit" tabIndex={-1} aria-hidden="true" />
        <div className="reserve-store-list-row-link">
            <span className="reserve-store-list-row-image"><LoadingImage src={src} alt="" loading="lazy" width={160} height={160}
                onError={event => {
                    const photo = event.currentTarget;
                    if (photo.getAttribute('src') === src && src !== original) photo.src = original;
                    else if (!photo.src.endsWith(BENEFIT_IMAGE_FALLBACK)) photo.src = BENEFIT_IMAGE_FALLBACK;
                }} /></span>
            <div className="reserve-store-list-row-body"><div className="reserve-store-list-row-title-line reserve-liked-title-line">
                <Tooltip title={title}><TextLink to={to} className="reserve-liked-title-link" aria-label={`${title} ${kind} 보기`}>
                    <strong className="reserve-store-list-row-name">{title}</strong></TextLink></Tooltip>
                <div className="reserve-liked-title-tools">{tools}</div></div>
                <span className="reserve-store-list-row-description">{content}</span>{meta}</div>
        </div>
    </article>;
    return <Card hoverable className="reserve-liked-card" data-list-item-id={`liked:${item.id}`}>
        <div className="reserve-store-card-shell">
            <Link to={to} className="reserve-store-card-hit" tabIndex={-1} aria-hidden="true" />
            <Card.Cover src={src} alt="" width={image?.width ?? value.mainImageWidth} height={image?.height ?? value.mainImageHeight} fallbackSrc={src === original ? BENEFIT_IMAGE_FALLBACK : original} />
            <div className="reserve-store-card-info">
                <div className="reserve-liked-title-tools">{tools}</div>
                <div className="reserve-store-card-title-line reserve-liked-title-line">
                    <Tooltip title={title}><TextLink to={to} className="reserve-liked-title-link" aria-label={`${title} ${kind} 보기`}>
                        <Typography.Title level={5} className="reserve-store-card-name" style={{ margin: 0, fontSize: fontSize.xl }}>{title}</Typography.Title>
                    </TextLink></Tooltip>
                </div>
                <p>{content}</p>{meta}</div>
        </div>
    </Card>;
}
LikedContentItem.propTypes = { item: PropTypes.object.isRequired, view: PropTypes.oneOf(['cards', 'list']).isRequired, onReport: PropTypes.func };
