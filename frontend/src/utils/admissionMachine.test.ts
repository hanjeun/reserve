import { describe, expect, it } from 'vitest';
import { createAdmissionLifecycle } from './admissionMachine';

describe('예약·서비스 입장 전이', () => {
    it('입장이 확인되고 마감 전 직접 계속하기를 눌러야 한 번만 진행해요', () => {
        const flow = createAdmissionLifecycle();
        expect(flow.confirm(1)).toBe(false);
        expect(flow.accept('ADMITTED', 100)).toBe(false);
        expect(flow.start('join')).toBe(true);
        expect(flow.start('join')).toBe(false);
        expect(flow.start('cancel')).toBe(false);
        expect(flow.accept('WAITING')).toBe(true);
        expect(flow.confirm(1)).toBe(false);
        expect(flow.start('status')).toBe(true);
        expect(flow.accept('ADMITTED', 100)).toBe(true);
        expect(flow.confirm(-1)).toBe(false);
        expect(flow.confirm(100)).toBe(false);
        expect(flow.start('status')).toBe(true);
        expect(flow.confirm(101)).toBe(false);
        expect(flow.accept('ADMITTED', 200)).toBe(true);
        expect(flow.confirm(199)).toBe(true);
        expect(flow.confirm(199)).toBe(false);
        expect(flow.start('join')).toBe(false);
    });

    it('오류와 중단 뒤에는 이전 입장 권한으로 진행할 수 없어요', () => {
        const flow = createAdmissionLifecycle();
        flow.start('status');
        flow.accept('ADMITTED', 100);
        flow.start('status');
        flow.fail();
        expect(flow.failures).toBe(1);
        expect(flow.confirm(1)).toBe(false);
        flow.start('status');
        flow.fail();
        expect(flow.failures).toBe(2);
        flow.start('status');
        flow.accept('ADMITTED', 200);
        expect(flow.failures).toBe(0);
        flow.start('status');
        flow.interrupt();
        expect(flow.busy).toBe(false);
        expect(flow.confirm(2)).toBe(false);
        flow.stop();
        expect(flow.accept('ADMITTED', 300)).toBe(false);
        expect(flow.start('status')).toBe(false);
    });

    it('공통 입장 주기 조회를 취소할 수 있지만 중복 취소·참여는 막아요', () => {
        const flow = createAdmissionLifecycle();
        flow.start('restore');
        flow.accept('WAITING');
        expect(flow.start('poll')).toBe(true);
        expect(flow.start('poll')).toBe(false);
        expect(flow.start('cancel')).toBe(true);
        expect(flow.step).toBe('cancel');
        expect(flow.start('cancel')).toBe(false);
        expect(flow.start('join')).toBe(false);
        flow.accept('CANCELLED');
        expect(flow.confirm(0)).toBe(false);
        expect(flow.start('join')).toBe(true);
    });
});
