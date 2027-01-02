import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import galaxyHardware from '../../assets/store-preview/galaxy-s26-ultra.png';
import iphoneHardware from '../../assets/store-preview/iphone18-pro.png';
import StoreDetailPreview from './StoreDetailPreview';

vi.mock('../../pages/store/StoreDetail', () => ({
    StoreDetailPCLayout: () => <div>PC 상세 화면<button type="button">상세 도구</button></div>,
    StoreDetailMobileLayout: () => <div>모바일 상세 화면<button type="button">상세 도구</button></div>,
}));
vi.mock('../layout/Header', () => ({ default: () => <header>RESERVE</header> }));

afterEach(() => vi.restoreAllMocks());

function openPreview(device, width, touch, personalRegistration = false) {
    const matchMedia = window.matchMedia.bind(window);
    vi.spyOn(window, 'matchMedia').mockImplementation(query => ({ ...matchMedia(query), matches: query === '(pointer: coarse)' && touch }));
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(width);
    const onDeviceChange = vi.fn();
    const renderPreview = value => <StoreDetailPreview device={value} store={{ name: '예시 가게', personalRegistration }} onDeviceChange={onDeviceChange}
        infoContent={<button type="button">수정</button>} />;
    const view = render(renderPreview(device));
    const frame = screen.getByTitle(`${device === 'pc' ? 'PC' : '모바일'} ${personalRegistration ? '공간' : '가게'} 상세 미리보기`);
    fireEvent.load(frame);
    const frameDocument = frame.contentDocument;
    const root = frameDocument.documentElement;
    root.scrollTo = ({ top }) => { root.scrollTop = top; };
    Object.defineProperty(frameDocument, 'scrollingElement', { value: root });
    return { view, frame, frameDocument, onDeviceChange, renderPreview, host: frame.closest('[data-zoomed]') };
}

function point(target, type, timeStamp, { clientX = 120, clientY = 200, pointerType = 'touch', pointerId = 1, isPrimary = true } = {}) {
    const event = new target.ownerDocument.defaultView.Event(type, { bubbles: true, cancelable: true });
    Object.entries({ timeStamp, clientX, clientY, pointerType, pointerId, isPrimary }).forEach(([key, value]) => {
        Object.defineProperty(event, key, { value });
    });
    fireEvent(target, event);
}

function tap(target, time, options) {
    point(target, 'pointerdown', time, options);
    point(target, 'pointerup', time + 30, options);
}

it('uses the available desktop width and keeps the same iframe when switching to the iPhone', () => {
    const { view, frame, frameDocument, onDeviceChange, renderPreview, host } = openPreview('pc', 1000, false);
    expect(frame).toHaveAttribute('width', '1000');
    expect(host).not.toHaveAttribute('aria-keyshortcuts');
    expect(screen.queryByRole('button', { name: /확대|화면 맞춤/ })).not.toBeInTheDocument();
    tap(frameDocument.body, 0);
    tap(frameDocument.body, 120);
    expect(host).toHaveAttribute('data-zoomed', 'false');

    fireEvent.click(screen.getByRole('radio', { name: '모바일' }));
    expect(onDeviceChange).toHaveBeenCalledWith('mobile');
    view.rerender(renderPreview('mobile'));
    expect(screen.getByTitle('모바일 가게 상세 미리보기')).toBe(frame);
    expect(frame).toHaveAttribute('width', '402');
    expect(frame).toHaveAttribute('height', '780');
    expect(frameDocument.documentElement).toHaveAttribute('data-store-preview-device', 'mobile');
    expect(view.container.querySelector('.reserve-onboarding-phone-hardware')).toHaveAttribute('width', '450');
    expect(view.container.querySelector('.reserve-onboarding-phone-hardware')).toHaveAttribute('src', iphoneHardware);
    expect(view.container.querySelector('.reserve-onboarding-preview-stage')).toHaveStyle({ width: '312px' });
    expect(frameDocument.body.querySelector('[inert] header')).toHaveTextContent('RESERVE');
    expect(frameDocument.body).not.toHaveTextContent('수정');
    fireEvent.click(screen.getByText('가게 설정 수정'));
    expect(screen.getByRole('button', { name: '수정', exact: true })).toBeVisible();
});

it.each(['mobile', 'pc'])('zooms a touch preview in both directions around the tapped content (%s)', device => {
    const { frameDocument, host } = openPreview(device, 360, true);
    const initialScroll = 100;
    frameDocument.scrollingElement.scrollTop = initialScroll;
    tap(frameDocument.body, 0);
    expect(host).toHaveAttribute('data-zoomed', 'false');
    tap(frameDocument.body, 120);
    expect(host).toHaveAttribute('data-zoomed', 'true');
    const fitScale = 360 / (device === 'mobile' ? 450 : 900);
    expect(frameDocument.scrollingElement.scrollTop).toBeCloseTo(initialScroll + 200 * (1 - fitScale));

    const fittedPoint = { clientX: 120 * fitScale, clientY: 200 * fitScale };
    tap(frameDocument.body, 500, fittedPoint);
    tap(frameDocument.body, 620, fittedPoint);
    expect(host).toHaveAttribute('data-zoomed', 'false');
    expect(frameDocument.scrollingElement.scrollTop).toBeCloseTo(initialScroll);
});

it('Android 휴대폰에서는 같은 미리보기 창을 유지하고 모바일 외형만 갤럭시로 바꿔요', () => {
    vi.spyOn(window.navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14) Mobile Safari/537.36');
    const { view, frame, renderPreview } = openPreview('mobile', 360, true);
    const hardware = () => view.container.querySelector('[data-galaxy] .reserve-onboarding-phone-hardware');
    expect(hardware()).toHaveAttribute('src', galaxyHardware);
    expect(frame).toHaveAttribute('width', '402');
    expect(frame).toHaveAttribute('height', '780');
    view.rerender(renderPreview('pc'));
    expect(hardware()).toBeNull();
    expect(screen.getByTitle('PC 가게 상세 미리보기')).toBe(frame);
    view.rerender(renderPreview('mobile'));
    expect(hardware()).toBeInTheDocument();
    expect(screen.getByTitle('모바일 가게 상세 미리보기')).toBe(frame);
});

it('leaves drags, multi-touch, mouse input and controls to the preview', () => {
    const { frameDocument, host } = openPreview('mobile', 360, true);
    const content = frameDocument.body;
    tap(content, 0);
    point(content, 'pointerdown', 90);
    point(content, 'pointermove', 100, { clientY: 240 });
    point(content, 'pointerup', 120, { clientY: 240 });
    tap(content, 140);
    point(content, 'pointerdown', 220);
    point(content, 'pointerdown', 240, { pointerId: 2, isPrimary: false });
    point(content, 'pointerup', 250);
    tap(content, 420, { pointerType: 'mouse' });
    tap(content, 540, { pointerType: 'mouse' });
    const button = content.querySelector('button');
    tap(button, 650);
    tap(button, 770);
    expect(host).toHaveAttribute('data-zoomed', 'false');

    act(() => host.focus());
    fireEvent.keyDown(host, { key: 'Enter' });
    expect(host).toHaveAttribute('data-zoomed', 'true');
});

it('공간 미리보기는 접근성 이름을 유지하고 설정을 접는 동안 조작을 막아요', async () => {
    openPreview('mobile', 360, false, true);
    expect(screen.getByRole('region', { name: '공간 상세 미리보기' })).toBeInTheDocument();
    expect(screen.queryByText('공간 상세 미리보기')).toBeNull();
    const trigger = screen.getByRole('button', { name: '공간 설정 수정' });
    const panel = document.getElementById(trigger.getAttribute('aria-controls'));
    expect(panel).toHaveAttribute('hidden');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(panel).not.toHaveAttribute('inert');
    expect(panel).toHaveTextContent('수정');
    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveAttribute('inert');
    expect(panel).toHaveAttribute('data-closing');
    expect(panel).toHaveTextContent('수정');
    await waitFor(() => expect(panel).toHaveAttribute('hidden'));
});

it('화면 아래쪽에서 설정을 펼칠 때만 첫 항목이 보이도록 이동해요', () => {
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    openPreview('mobile', 360, true, true);
    const toggle = screen.getByRole('button', { name: '공간 설정 수정' });
    vi.spyOn(toggle, 'getBoundingClientRect').mockReturnValue({ bottom: window.innerHeight - 6 });
    fireEvent.click(toggle);
    expect(scroll).toHaveBeenCalledWith({ top: 126, behavior: 'smooth' });
    fireEvent.click(toggle);
    expect(scroll).toHaveBeenCalledTimes(1);
});
