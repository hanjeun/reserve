import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import StoreOnboardingSkeleton from './StoreOnboardingSkeleton';
import questionSource from './onboarding/IndustryQuestion.jsx?raw';
import selectionSource from './StoreEditSelection.jsx?raw';
import { STORE_EDIT_SELECTION_HELP } from '../../utils/storeOnboarding';

const originalWidth = window.innerWidth;
const setWidth = width => Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });

describe('StoreOnboardingSkeleton used by registration and editing', () => {
    afterEach(() => setWidth(originalWidth));

    it('mirrors the first industry question in order without exposing later questions or inputs', () => {
        const { container } = render(<StoreOnboardingSkeleton />);
        expect(container.querySelector('h1')).toHaveTextContent('어떤 가게를 운영하시나요?');
        const labels = Array.from(container.querySelectorAll('.reserve-store-form-skeleton-label'), field => field.textContent);
        expect(labels).toEqual(['서비스 분야', '업종']);
        const form = container.querySelector('.reserve-store-form-skeleton');
        expect(Array.from(form.children, child => child.className)).toEqual([
            'reserve-store-form-skeleton-label',
            'reserve-service-domain-picker',
            'reserve-store-form-skeleton-label',
            'reserve-skeleton-block',
            'reserve-onboarding-help',
            'reserve-store-form-actions',
        ]);
        expect(container.querySelectorAll('.reserve-service-domain-option')).toHaveLength(6);
        expect(container.querySelector('[data-skeleton-section="settings"], [data-skeleton-section="images"]')).toBeNull();
        expect(container.querySelector('input,button,select,textarea,a,img')).toBeNull();
    });

    it('일반 회원은 예약 방식 세 개와 수정 항목 네 개의 자리를 먼저 보여줘요', () => {
        const { container, rerender } = render(<StoreOnboardingSkeleton personalRegistration />);
        expect(container.querySelector('h1')).toHaveTextContent('손님이 무엇을 선택하면 되나요?');
        expect(container.querySelectorAll('.reserve-service-domain-option')).toHaveLength(3);
        expect(container.querySelector('.reserve-service-domain-picker').style.getPropertyValue('--reserve-choice-columns')).toBe('3');
        expect(container.querySelector('.reserve-onboarding-help')).toHaveTextContent('무료 예약');
        expect(container.querySelector('.reserve-onboarding-choice-description .reserve-skeleton-text')).toHaveTextContent('영업시간을 일정한 간격으로 나눠요.');
        expect(container.querySelector('.reserve-store-draft-toggle .reserve-skeleton-text')).toHaveTextContent('자동 임시저장');
        rerender(<StoreOnboardingSkeleton personalRegistration mode="edit" />);
        expect(container.querySelectorAll('.reserve-service-domain-option')).toHaveLength(4);
        expect(container.querySelector('input,button,select,textarea,a,img')).toBeNull();
    });

    it('일정 수정으로 진입하면 예약 방식에 맞는 일정 입력칸만 표시해요', () => {
        const { container, rerender } = render(<StoreOnboardingSkeleton personalRegistration mode="edit" scheduleType="SLOT" />);
        expect(container.querySelector('h1')).toHaveTextContent('언제 공간을 운영하시나요?');
        expect(container.querySelector('.reserve-onboarding-edit-selection')).toBeNull();
        expect(container.querySelectorAll('.reserve-store-form-skeleton-check')).toHaveLength(7);
        expect(container.querySelector('[data-label="브레이크 타임"]')).toBeInTheDocument();
        rerender(<StoreOnboardingSkeleton personalRegistration mode="edit" scheduleType="DAY" />);
        expect(container.querySelector('[data-label="브레이크 타임"]')).toBeNull();
        expect(container.querySelector('[data-label="운영 기간"]')).toBeInTheDocument();
    });

    it('reserves the nine editing choices instead of presenting an already-open full form', () => {
        const { container } = render(<StoreOnboardingSkeleton mode="edit" />);
        expect(container.querySelector('h1')).toHaveTextContent('무엇을 수정하시겠어요?');
        expect(container.querySelector('.reserve-onboarding-edit-selection')).toBeInTheDocument();
        expect(container.querySelectorAll('.reserve-service-domain-option')).toHaveLength(9);
        expect(container.querySelector('.reserve-store-form-skeleton-label')).toBeNull();
        expect(container.querySelector('input,button,select,textarea,a,img')).toBeNull();
    });

    it.each(['create', 'edit'])('matches the choice media and label slots for %s', mode => {
        const { container } = render(<StoreOnboardingSkeleton mode={mode} />);
        const picker = container.querySelector('.reserve-service-domain-picker');
        expect(picker).toHaveAttribute('aria-hidden', 'true');
        const choices = picker.querySelectorAll('.reserve-service-domain-option');
        expect(choices).toHaveLength(mode === 'edit' ? 9 : 6);
        choices.forEach(choice => {
            expect(choice.querySelector('.reserve-service-domain-option__media > .reserve-skeleton-block'))
                .toHaveStyle({ width: '56px', height: '56px', borderRadius: '50%' });
            expect(choice.querySelector('.reserve-service-domain-option__label > .reserve-skeleton-block'))
                .toHaveStyle({ height: '20px' });
        });
    });

    it.each([
        [1280, '1000px', '48px 24px 80px', '54px', '56px', '16px'],
        [820, '700px', '48px 24px 80px', '54px', '56px', '16px'],
        [390, '420px', '20px 16px 40px', 'var(--reserve-store-form-control-height, 44px)', 'var(--reserve-store-form-control-height, 44px)', 'var(--reserve-store-form-control-radius, 10px)'],
    ])('keeps the real question frame, control and paired action geometry at %ipx', (width, maxWidth, padding, inputHeight, buttonHeight, buttonRadius) => {
        setWidth(width);
        const { container, unmount } = render(<StoreOnboardingSkeleton />);
        const frame = container.querySelector('.reserve-page-container');
        expect(frame).toHaveStyle({ maxWidth, padding, width: '100%', boxSizing: 'border-box' });
        expect(frame).toHaveStyle({ minHeight: 'calc(100svh - 64px)' });
        expect(frame.style.getPropertyValue('--reserve-store-form-control-height')).toBe('44px');
        expect(frame.style.getPropertyValue('--reserve-store-form-control-radius')).toBe('10px');
        const form = container.querySelector('.reserve-store-form-skeleton');
        expect(form.children[3].style.height).toBe(inputHeight);
        const verifyActions = skeleton => {
            const footer = skeleton.querySelector('.reserve-store-form-skeleton').lastElementChild;
            expect(footer).toHaveClass('reserve-store-form-actions');
            expect(footer).toHaveAttribute('aria-hidden', 'true');
            expect(footer.firstElementChild).toHaveClass('reserve-store-draft-toggle');
            expect(footer.firstElementChild.querySelector('.reserve-skeleton-text')).toHaveTextContent('자동 임시저장');
            const actions = footer.lastElementChild;
            expect(actions).toHaveStyle({ display: 'flex', gap: '12px' });
            expect(actions.children).toHaveLength(2);
            Array.from(actions.children).forEach(button => {
                expect(button).toHaveClass('reserve-skeleton-block');
                expect(button.style.height).toBe(buttonHeight);
                expect(button.style.borderRadius).toBe(buttonRadius);
                expect(button).toHaveStyle({ flexGrow: '1', flexShrink: '1', flexBasis: '0px', minWidth: '0px' });
            });
            expect(skeleton.querySelector('input,button,select,textarea,a')).toBeNull();
        };
        verifyActions(container);
        unmount();
        const edit = render(<StoreOnboardingSkeleton mode="edit" />);
        expect(edit.container.querySelector('.reserve-page-container')).toHaveStyle({ maxWidth, padding });
        expect(edit.container.querySelector('h1')).toHaveTextContent('무엇을 수정하시겠어요?');
        verifyActions(edit.container);
    });

    it('keeps the fixed question and editing help identical to their real consumers', () => {
        const industryHelp = '필라테스, 네일샵, 한식 등';
        const { container, rerender } = render(<StoreOnboardingSkeleton />);
        expect(container.querySelector('.reserve-onboarding-help')).toHaveTextContent(industryHelp);
        expect(questionSource).toContain(industryHelp);
        rerender(<StoreOnboardingSkeleton mode="edit" />);
        expect(container.querySelector('.reserve-onboarding-help')).toHaveTextContent(STORE_EDIT_SELECTION_HELP);
        expect(selectionSource).toContain('{STORE_EDIT_SELECTION_HELP}');
    });
});
