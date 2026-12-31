import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import EditorDialog from '../common/EditorDialog';
import { photosChanged } from '../../hooks/useComposerChanges';
import FeedComposer from './FeedComposer';

const confirm = vi.hoisted(() => vi.fn());
vi.mock('../../hooks/useMessage', () => ({ default: () => ({ confirm, message: {} }) }));

it('게시물 초안의 변경을 보호하고 원문으로 되돌린 뒤에는 바로 닫아요', async () => {
    const close = vi.fn();
    const saved = vi.fn();
    const post = { id: 1, revision: 0, state: 'DRAFT', content: '저장한 초안', images: [] };
    render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
        <EditorDialog open title="게시물 수정" onClose={close}>
            <FeedComposer open config={{ imageEnabled: true }} profile={{ nickname: '합성 작성자' }}
                post={post} onClose={close} onSaved={saved} />
        </EditorDialog>
    </MemoryRouter></QueryClientProvider>);
    const input = await screen.findByRole('textbox', { name: '게시물 글' });
    const cancel = screen.getByRole('button', { name: '닫기', exact: true });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(cancel);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(close).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: post.content } });
    fireEvent.click(cancel);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalledTimes(1);
    expect(saved).not.toHaveBeenCalled();
});

it('사진의 식별자와 순서를 비교하고 새 사진이나 삭제를 변경으로 구분해요', () => {
    const saved = [{ id: 1 }, { id: 2 }];
    expect(photosChanged(saved, [{ id: 1, uid: 'saved:1' }, { id: 2 }])).toBe(false);
    expect(photosChanged(saved, [saved[1], saved[0]])).toBe(true);
    expect(photosChanged(saved, [saved[0], { uid: 'local' }])).toBe(true);
    expect(photosChanged(saved, [])).toBe(true);
    expect(photosChanged(null, [])).toBe(false);
});
