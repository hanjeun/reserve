import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import AiHelpSources from './AiHelpSources';
import { currentAiStorePublicId } from '../../utils/storePublicAddress';

const faq = 'https://reserve.it.kr/#section-faq';
const id = '663c0bf6-e4f5-4323-8568-fa3712d67ac6';

describe('public references available to the AI assistant', () => {
    it('links the cited public FAQ once and ignores other destinations in old or untrusted rows', () => {
        const { rerender } = render(<AiHelpSources sources={[
            { title: '예약은 어떻게 하나요?', path: faq }, { title: '예약은 어떻게 하나요?', path: faq },
            { title: '예약 취소는 가능한가요?', path: faq }, { title: '다른 문서', path: '/admin' },
        ]} />);
        const source = screen.getByRole('link', { name: '출처 · 예약은 어떻게 하나요? · 예약 취소는 가능한가요?' });
        expect(source).toHaveAttribute('href', faq);
        expect(source).toHaveAttribute('rel', 'noopener noreferrer');
        expect(screen.getAllByRole('link')).toHaveLength(1);
        rerender(<AiHelpSources sources={[{ title: '안내', path: faq + '?private=1' }]} />);
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
        rerender(<AiHelpSources />);
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('links the visible FAQ section when the marketing page switches between phone and desktop', () => {
        const media = Object.assign(new EventTarget(), { matches: true });
        const match = vi.spyOn(window, 'matchMedia').mockReturnValue(media);
        try {
            render(<AiHelpSources sources={[{ title: '예약은 어떻게 하나요?', path: faq }]} />);
            const source = screen.getByRole('link');
            expect(match).toHaveBeenCalledWith('(max-width: 768px)');
            expect(source).toHaveAttribute('href', 'https://reserve.it.kr/#mobile-section-faq');
            act(() => { media.matches = false; media.dispatchEvent(new Event('change')); });
            expect(source).toHaveAttribute('href', faq);
        } finally { match.mockRestore(); }
    });

    it('exposes just the normalized UUID on a public store detail page', () => {
        expect(currentAiStorePublicId('/store/' + id.toUpperCase() + '/')).toBe(id);
        for (const route of ['/my-reservations', '/store/register', '/store/123', '/store/' + id + '/edit',
            '/store/' + id + '?token=x', '/store/' + id + '#details', undefined]) {
            expect(currentAiStorePublicId(route)).toBeUndefined();
        }
    });

    it('links the exact public guide sections and ignores mismatched titles or unchecked anchors', () => {
        render(<AiHelpSources sources={[
            { title: '웨이팅 접수하기', path: '/guide/user#waiting' },
            { title: '계정 이용', path: '/guide/common#account' },
            { title: '예약 취소는 가능한가요?', path: '/guide/user#waiting' },
            { title: '계정 이용', path: '/guide/common#fake' },
        ]} />);
        expect(screen.getAllByRole('link')).toHaveLength(2);
        expect(screen.getByRole('link', { name: '출처 · 웨이팅 접수하기' })).toHaveAttribute('href', '/guide/user#waiting');
        expect(screen.getByRole('link', { name: '출처 · 계정 이용' })).toHaveAttribute('href', '/guide/common#account');
    });
});
