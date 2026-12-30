import { act, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import { beforeEach, expect, it, vi } from 'vitest';
import api from '../../api/axios';
import downloadBlob from '../../utils/downloadBlob';
import { advanceSession } from '../../api/sessionScope';
import { drawMailPdf, openMailPdf } from '../../utils/mailPdfPreview';
import MailAttachments from './MailAttachments';
import useMailAttachments from './useMailAttachments';

vi.mock('../../api/axios', () => ({ default: { get: vi.fn() } }));
vi.mock('../../utils/downloadBlob', () => ({ default: vi.fn() }));
vi.mock('../../utils/mailPdfPreview', () => ({
    openMailPdf: vi.fn(async () => ({ numPages: 2 })), drawMailPdf: vi.fn(async () => {}),
}));

const image = { id: 5, filename: '가게.png', contentType: 'image/png', size: 3, contentId: '<logo@local>' };
const originalPhoto = { ...image, original: true, id: '0e896658-74e4-486a-9ede-380f68238354' };
const report = { id: 2, filename: '안내.pdf', contentType: 'application/pdf', size: 3 };
const metadata = { id: 7, received: true, files: [image] };
const photoBlob = () => new Blob(['png'], { type: 'image/png' });
const pdfBlob = () => new Blob(['pdf'], { type: 'application/pdf' });
const route = '/api/admin/mail/received/7/attachments';
function pendingFile() {
    let resolve, reject;
    const promise = new Promise((done, fail) => { resolve = done; reject = fail; });
    return { promise, resolve, reject };
}
function wrapper() {
    const client = new QueryClient();
    return function QueryBoundary({ children }) {
        return <QueryClientProvider client={client}><ConfigProvider theme={{ token: { motion: false } }}>
            {children}
        </ConfigProvider></QueryClientProvider>;
    };
}
function Attached(props) {
    const attachments = useMailAttachments(props);
    return <MailAttachments {...attachments} detail={props.detail} />;
}
beforeEach(() => {
    vi.clearAllMocks();
    api.get.mockReset();
});

it('열린 메일만 조회하고 사진을 본문과 썸네일에 재사용하며 송수신 캐시를 구분해요', async () => {
    api.get.mockImplementation(photoBlob);
    const { result, rerender } = renderHook(useMailAttachments, {
        wrapper: wrapper(), initialProps: { ...metadata, enabled: false },
    });
    rerender({ ...metadata, files: [] });
    expect(api.get).not.toHaveBeenCalled();
    rerender(metadata);
    await waitFor(() => expect(result.current.cidImages.get('logo@local')).toContain('data:image/png;base64,'));
    const cid = result.current.cidImages;
    expect(result.current.files[0].url).toBe(cid.get('logo@local'));
    rerender({ ...metadata, files: [{ ...image }] });
    expect(result.current.cidImages).toBe(cid);
    expect(api.get).toHaveBeenCalledExactlyOnceWith(route + '/5?preview=true', expect.objectContaining({ responseType: 'blob' }));
    rerender({ ...metadata, received: false });
    await waitFor(() => expect(api.get).toHaveBeenCalledWith('/api/admin/mail/sent/7/attachments/5?preview=true', expect.anything()));
});

it('본문이 없어도 비활성 메일·발신 메일·원본 조회 권한이 없는 메일은 복구 요청을 보내지 않아요', () => {
    const props = { id: 7, ownerId: 5, files: [], received: true, originalAvailable: true, originalHtml: null };
    const { rerender } = renderHook(useMailAttachments, { wrapper: wrapper(), initialProps: { ...props, enabled: false } });
    rerender({ ...props, received: false });
    rerender({ ...props, originalAvailable: false });
    rerender({ ...props, id: null });
    expect(api.get).not.toHaveBeenCalled();
});

it.each([['가게.png', originalPhoto, '첨부 사진 크게 보기'], ['안내.pdf', report, '미리보기']])(
    '상세의 %s 미리보기 아이콘은 파일을 받지 않고 동작을 안내해요', async (filename, file, label) => {
        render(<Attached {...metadata} files={[file]} detail />, { wrapper: wrapper() });
        const button = screen.getByRole('button', { name: file === originalPhoto ? label : `${filename} 미리보기` });
        expect(button).not.toHaveAttribute('title');
        await userEvent.hover(button);
        expect(await screen.findByRole('tooltip')).toHaveTextContent(label);
        expect(api.get).not.toHaveBeenCalled();
    },
);

it('상세에서 파일 이름과 다운로드 도구는 파일을 저장하고 미리보기만 문서를 열어요', async () => {
    api.get.mockResolvedValue(pdfBlob());
    render(<Attached {...metadata} files={[report]} detail />, { wrapper: wrapper() });
    const name = screen.getByRole('button', { name: '안내.pdf' });
    expect(name).toHaveClass('reserve-text-link');
    expect(name).toHaveAttribute('aria-description', '다운로드');
    await userEvent.click(name);
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledExactlyOnceWith('안내.pdf', expect.any(Blob)));
    expect(api.get).toHaveBeenCalledExactlyOnceWith(route + '/2', expect.anything());
    expect(openMailPdf).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '안내.pdf 다운로드' }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(2));
    await userEvent.click(screen.getByRole('button', { name: '안내.pdf 미리보기' }));
    expect(await screen.findByRole('img', { name: 'PDF 1쪽' })).toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith(route + '/2?preview=true', expect.anything());
    expect(downloadBlob).toHaveBeenCalledTimes(2);
});

it('미리보기에서 내려받으면 목록에는 진행 표시와 오류가 중복되지 않아요', async () => {
    const pending = pendingFile();
    api.get.mockResolvedValueOnce(pdfBlob()).mockReturnValueOnce(pending.promise);
    const view = id => <Attached id={id} received files={[report]} detail />;
    const { rerender } = render(view(7), { wrapper: wrapper() });
    const tool = screen.getByRole('button', { name: '안내.pdf 다운로드' });
    await userEvent.click(screen.getByRole('button', { name: '안내.pdf 미리보기' }));
    await screen.findByRole('img', { name: 'PDF 1쪽' });
    const modal = within(screen.getByRole('dialog'));
    const download = modal.getByRole('button', { name: '다운로드' });
    await userEvent.click(download);
    expect(download).toHaveAttribute('aria-busy', 'true');
    expect(tool).toBeDisabled();
    expect(tool).not.toHaveAttribute('aria-busy');
    await userEvent.click(download);
    expect(api.get).toHaveBeenCalledTimes(2);
    await act(async () => { pending.reject(new Error('synthetic')); });
    expect(download).toHaveAttribute('aria-describedby', modal.getByRole('alert').id);
    expect(tool.closest('li').querySelector('[role="alert"]')).toBeNull();
    rerender(view(8));
    rerender(view(7));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['안내.pdf', '안내.pdf 다운로드'])('%s 버튼에서 시작한 요청을 다른 문서에 표시하지 않아요', async label => {
    const pending = pendingFile();
    api.get.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(pdfBlob());
    const files = [report, { ...report, id: 3, filename: '추가.pdf' }];
    render(<Attached {...metadata} files={files} detail />, { wrapper: wrapper() });
    const source = screen.getByRole('button', { name: label });
    const row = source.closest('li');
    await userEvent.click(source);
    expect(source).toHaveAttribute('aria-busy', 'true');
    expect(row.querySelectorAll('button[aria-busy="true"]')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: '추가.pdf 미리보기' }));
    await screen.findByRole('img', { name: 'PDF 1쪽' });
    const modal = within(screen.getByRole('dialog'));
    const download = modal.getByRole('button', { name: '다운로드' });
    expect(download).toBeDisabled();
    expect(download).not.toHaveAttribute('aria-busy');
    await act(async () => { pending.reject(new Error('synthetic')); });
    expect(source).toHaveAttribute('aria-describedby', row.querySelector('[role="alert"]').id);
    expect(modal.queryByRole('alert')).toBeNull();
    expect(download).toBeEnabled();
});

it('아직 받지 않은 첨부 사진을 확대하면 확대 버튼만 진행 상태와 오류를 알려요', async () => {
    const pending = pendingFile();
    api.get.mockReturnValueOnce(pending.promise);
    render(<Attached {...metadata} files={[originalPhoto]} originalHtml="<p>본문</p>" detail />, { wrapper: wrapper() });
    const preview = screen.getByRole('button', { name: '첨부 사진 크게 보기' });
    const tool = screen.getByRole('button', { name: '가게.png 다운로드' });
    expect(api.get).not.toHaveBeenCalled();
    await userEvent.click(preview);
    expect(preview).toHaveAttribute('aria-busy', 'true');
    expect(tool).toBeDisabled();
    expect(tool).not.toHaveAttribute('aria-busy');
    expect(api.get).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('?preview=true'), expect.anything());
    await act(async () => { pending.reject(new Error('synthetic')); });
    expect(preview).toHaveAttribute('aria-describedby', screen.getByRole('alert').id);
    expect(tool).toBeEnabled();
    expect(downloadBlob).not.toHaveBeenCalled();
});

it('다른 메일을 거쳐 돌아오면 이전 요청의 늦은 응답과 이전 오류를 폐기해요', async () => {
    const old = pendingFile();
    const current = pendingFile();
    api.get.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
    const view = id => <Attached id={id} received files={[report]} detail />;
    const { rerender } = render(view(7), { wrapper: wrapper() });
    const button = () => screen.getByRole('button', { name: '안내.pdf 다운로드' });
    await userEvent.click(button());
    const signal = api.get.mock.calls[0][1].signal;
    rerender(view(8));
    expect(signal.aborted).toBe(true);
    rerender(view(7));
    expect(button()).toBeEnabled();
    await userEvent.click(button());
    await act(async () => { old.resolve(pdfBlob()); });
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(button()).toHaveAttribute('aria-busy', 'true');
    await act(async () => { current.reject(new Error('synthetic')); });
    expect(screen.getByRole('alert')).toBeVisible();
    rerender(view(8));
    rerender(view(7));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button()).toBeEnabled();
});

it('작성과 발송 전 미리보기에서는 기존 첨부 카드와 삭제 도구를 유지해요', async () => {
    const onRemove = vi.fn();
    const file = { ...report, uid: 'draft-pdf', kind: 'pdf', originFileObj: new File(['pdf'], report.filename) };
    const { rerender } = render(<MailAttachments files={[file]} onRemove={onRemove} />, { wrapper: wrapper() });
    expect(screen.getByRole('button', { name: '안내.pdf 미리보기' })).toHaveTextContent('안내.pdf');
    expect(screen.queryByRole('button', { name: '안내.pdf' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '안내.pdf 삭제' }));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(file);
    rerender(<MailAttachments files={[file]} />);
    expect(screen.getByText('첨부 파일 1개')).toBeVisible();
    expect(screen.getByRole('button', { name: '안내.pdf 미리보기' })).toHaveTextContent('안내.pdf');
    expect(screen.queryByRole('button', { name: '안내.pdf' })).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
});

it('원본에서 실제로 참조하는 사진만 요청하고 다른 파일은 클릭할 때 내려받아요', async () => {
    api.get.mockImplementation(photoBlob);
    const id = '0e896658-74e4-486a-9ede-380f68238354';
    const another = 'f1604cb3-404c-4e7a-9c10-b96523963d94';
    const files = [
        { ...image, original: true, id },
        { ...image, original: true, id: another, contentId: 'another', filename: '기타.png' },
    ];
    render(<Attached {...metadata} files={files} originalHtml={'<img src="cid:logo%40local">'} />, { wrapper: wrapper() });
    const base = '/api/admin/mail/received/7/original/attachments/';
    await waitFor(() => expect(api.get).toHaveBeenCalledExactlyOnceWith(base + id + '?preview=true', expect.anything()));
    await userEvent.click(screen.getByRole('button', { name: '기타.png 다운로드' }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledWith('기타.png', expect.any(Blob)));
    expect(api.get).toHaveBeenLastCalledWith(base + another, expect.anything());
});

it('메타데이터를 직접 불러오고 글은 마크업을 실행하지 않고 표시해요', async () => {
    const body = '<a href="#">example</a>';
    const blob = new Blob([body], { type: 'text/plain' });
    api.get.mockResolvedValueOnce([{ id: 1, contentType: 'text/plain', size: blob.size, filename: '본문.txt' }])
        .mockResolvedValueOnce(blob);
    render(<Attached id={7} received />, { wrapper: wrapper() });
    await userEvent.click(await screen.findByRole('button', { name: '본문.txt 미리보기' }));
    expect(await screen.findByText(body)).toHaveProperty('tagName', 'PRE');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(api.get).toHaveBeenLastCalledWith(route + '/1?preview=true', expect.anything());
});

it('PDF는 첨부를 선택할 때만 읽고 캔버스에 그린 뒤 닫을 때 작업을 중지해요', async () => {
    api.get.mockResolvedValue(pdfBlob());
    const { unmount } = render(<Attached {...metadata} files={[report]} />, { wrapper: wrapper() });
    expect(api.get).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '안내.pdf 미리보기' }));
    expect(await screen.findByRole('img', { name: 'PDF 1쪽' })).toHaveProperty('tagName', 'CANVAS');
    expect(drawMailPdf).toHaveBeenCalledTimes(1);
    expect(document.querySelector('iframe,embed,object')).toBeNull();
    const signal = openMailPdf.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    unmount();
    expect(signal.aborted).toBe(true);
});

it('잘못된 응답과 계정 변경 후 도착한 파일은 저장하지 않아요', async () => {
    let resolve;
    api.get.mockResolvedValueOnce(new Blob(['abc'], { type: 'text/html' }))
        .mockImplementationOnce(() => new Promise(done => { resolve = done; }));
    render(<Attached {...metadata} files={[report]} />, { wrapper: wrapper() });
    const button = screen.getByRole('button', { name: '안내.pdf 다운로드' });
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('파일을 불러오지 못했어요.');
    await userEvent.click(button);
    act(() => { advanceSession(); });
    await act(async () => resolve(new Blob(['pdf'], { type: 'application/octet-stream' })));
    expect(downloadBlob).not.toHaveBeenCalled();
});
