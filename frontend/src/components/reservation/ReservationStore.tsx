import type { ReactNode } from 'react';
import useImagePreview from '../../hooks/useImagePreview';
import { getThumbnailUrl } from '../../utils';
import { storeDetailPath } from '../../utils/storePublicAddress';
import FittedTitle from '../common/FittedTitle';
import IdentityBadges from '../common/IdentityBadges';
import TextLink from '../common/TextLink';

type StoreTitleProps = { storeName: string; storePublicId?: string | null; verifiedBusiness?: boolean };

export function ReservationStoreTitle({ storeName, storePublicId, verifiedBusiness }: StoreTitleProps) {
    const path = storeDetailPath({ publicId: storePublicId });
    const title = <FittedTitle badge={verifiedBusiness ? <IdentityBadges verifiedStore /> : null}>{storeName}</FittedTitle>;
    return path ? <TextLink to={path} className="reserve-booking-store-link"
        aria-label={storeName + ' 가게 보기'}>{title}</TextLink> : title;
}

type PhotoProps = { imageUrl?: string | null; storeName: string; children: ReactNode; card?: boolean };

export function ReservationStorePhoto({ imageUrl, storeName, children, card = false }: PhotoProps) {
    const { handlePreview, previewNode } = useImagePreview({ showImageLoading: true });
    const Frame = card ? 'div' : 'span';
    // 원본은 확대할 때만 요청하고 같은 URL의 브라우저 캐시를 재사용해요.
    return <Frame className={card ? 'reserve-booking-cover' : 'reserve-store-list-row-image reserve-reservation-row-image'}>
        {children}
        {imageUrl?.trim() && <button type="button" className="reserve-booking-photo" aria-label={storeName + ' 사진 크게 보기'}
            onClick={() => handlePreview({ url: getThumbnailUrl(imageUrl) })} />}
        {previewNode}
    </Frame>;
}
