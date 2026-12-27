import type { CSSProperties } from 'react';
import AnimatedContent from './AnimatedContent';
import AdmissionRank from './AdmissionRank';

type Props = {
    position: number;
    caption: string;
    description: string;
    appearance: Record<'container' | 'caption' | 'position' | 'description', CSSProperties>;
};

/* 순번의 숫자만 전환하고 임박 상태는 안내 문구만 바꾼다. */
export default function AdmissionWaitingStatus({ position, caption, description, appearance }: Props) {
    const near = Number.isFinite(position) && position >= 1 && position <= 3;
    return <div aria-live="polite" aria-atomic="true" style={appearance.container}>
        <p style={appearance.caption}>{caption}</p>
        <strong style={appearance.position}><AdmissionRank position={position} /></strong>
        <AnimatedContent motionKey={near ? 'waiting:near' : 'waiting:normal'} direction="down" style={appearance.description}>
            {near ? '곧 입장할 차례예요.' : description}
        </AnimatedContent>
    </div>;
}
