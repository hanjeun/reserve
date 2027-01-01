import type { ComponentProps } from 'react';
import LoadingImage from './LoadingImage';

type Props = Pick<ComponentProps<typeof LoadingImage>, 'src' | 'alt' | 'onLoad' | 'onError'> & { compact?: boolean };

export default function ListPhoto({ compact = true, ...image }: Props) {
    return <LoadingImage {...image} className={compact ? 'reserve-list-photo' : 'reserve-list-photo reserve-list-photo--large'} />;
}
