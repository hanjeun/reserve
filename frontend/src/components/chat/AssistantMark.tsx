import { useId } from 'react';
import { SparkleGlyph } from '../common/IconGlyphs';

export default function AssistantMark({ className }: { className: string }) {
    const gradient = useId();
    return <svg className={`reserve-ai-mark ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false"
        stroke={`url(#${gradient})`} strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
        <defs>
            <linearGradient id={gradient} x1="0%" y1="100%" x2="92%" y2="0%">
                <stop offset="0%" /><stop offset="50%" /><stop offset="100%" />
            </linearGradient>
        </defs>
        <SparkleGlyph />
    </svg>;
}
