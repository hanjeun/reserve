import { describe, expect, it } from 'vitest';
import { advance, initialPreview, type Preview, type PreviewAction } from './consentPreviewState';

const next = (state: Preview, event: PreviewAction, now = 10) => advance(state, { ...event, request: state.request, now });
const again = (state: Preview) => next(state, { type: 'continue' });
const approved = { type: 'approve', identity: true, relationship: true } as const;
const reply = { type: 'reply', consent: true, marketing: true } as const;
function request(marketing = true) {
    const choice = next(initialPreview, { type: 'age', age: 'under14' });
    const selected = next(choice, { type: 'choices', value: { terms: true, privacy: true, marketing } });
    return again(selected);
}

describe('로컬 가입 동의 시연', () => {
    it('연령 미선택과 필수 항목 누락은 이메일과 소셜에서 모두 다음 단계로 넘기지 않아요', () => {
        for (const social of [false, true]) {
            const start = next(initialPreview, { type: 'method', social });
            expect(again(start)).toEqual(start);
            const choice = next(start, { type: 'age', age: '14plus' });
            expect(again(choice)).toEqual(choice);
            const required = next(choice, { type: 'choices', value: { terms: true, privacy: true, marketing: false } });
            expect(again(required)).toMatchObject({ stage: 'verify', deadline: 0, social });
            expect(again(again(required))).toMatchObject({ stage: 'member', marketing: false, location: false });
        }
    });

    it('보호자 이메일 회신만으로 가입하거나 미확인 관계를 건너뛸 수 없어요', () => {
        const letter = request();
        expect(letter).toMatchObject({ stage: 'letter', marketing: false });
        expect(next(letter, approved)).toBe(letter);
        expect(next(letter, { ...reply, consent: false })).toBe(letter);
        const review = next(letter, reply);
        expect(again(review)).toBe(review);
        expect(next(review, { ...approved, identity: false })).toBe(review);
        expect(next(review, { ...approved, relationship: false })).toBe(review);
        expect(next(review, approved).stage).toBe('verify');
        expect(next(review, { type: 'decline' }).stage).toBe('unverified');
    });

    it.each([[true, true], [true, false], [false, true], [false, false]])(
        '광고 메일에는 신청자 %s, 보호자 %s 모두 명시적으로 동의해야 해요', (child, guardian) => {
            const reviewed = next(request(child), { ...reply, marketing: guardian });
            const verified = next(reviewed, approved);
            const member = again(verified);
            expect(member).toMatchObject({ stage: 'member', marketing: child && guardian, location: false });
            expect(next(member, { type: 'openNotice' }).stage).toBe(child && guardian ? 'notice' : 'member');
        });

    it('재발행 전에 온 회신과 기한 경계, 탭 복귀와 검토 이후 만료를 처리해요', () => {
        const first = request();
        const stopped = next(first, { type: 'decline' });
        expect(stopped).toMatchObject({ stage: 'declined', deadline: 0, marketing: false });
        const start = next(stopped, { type: 'reset' });
        const second = again(next(next(start, { type: 'age', age: 'under14' }), { type: 'choices', value: first.choices }));
        expect(advance(second, { ...reply, request: first.request, now: 20 })).toBe(second);
        expect(next(first, reply, first.deadline).stage).toBe('expired');
        const review = next(first, reply, first.deadline - 1);
        expect(next(review, { type: 'clock' }, first.deadline + 1).stage).toBe('expired');
        const ready = next(review, approved, first.deadline - 1);
        expect(next(ready, { type: 'continue' }, first.deadline).stage).toBe('expired');
        expect(next(ready, { type: 'withdraw' })).toMatchObject({ stage: 'withdrawn', marketing: false, location: false });
    });

    it('저장 위치를 선택해도 별도 동의를 거친 뒤에만 사용하고 거절 시 자동으로 전환하지 않아요', () => {
        const member = again(next(next(request(), reply), approved));
        const ask = next(member, { type: 'requestLocation' });
        const saved = next(ask, { type: 'source', source: 'saved' });
        expect(saved.location).toBe(false);
        const letter = again(saved);
        expect(next(letter, { type: 'source', source: 'device' })).toBe(letter);
        expect(next(letter, { type: 'decline' })).toMatchObject({ stage: 'member', location: false, source: 'device' });
        const reviewed = next(next(letter, reply), approved);
        expect(reviewed).toMatchObject({ stage: 'member', location: true, source: 'saved' });
        expect(next(reviewed, { type: 'withdraw' })).toMatchObject({ location: false, source: 'device', marketing: true });
    });

    it('정기 안내를 읽거나 닫아도 수신 선택은 그대로이고 설정에서만 철회해요', () => {
        const join = (ad: boolean) => again(next(next(request(ad), reply), approved));
        const optedOut = join(false);
        expect(next(optedOut, { type: 'openNotice' })).toBe(optedOut);
        expect(next(optedOut, { type: 'openSettings' })).toBe(optedOut);
        const letter = again(next(join(true), { type: 'requestLocation' }));
        const member = next(next(letter, reply), approved);
        expect(next(member, { type: 'unsubscribe' })).toBe(member);
        const mail = next(member, { type: 'openNotice' });
        expect(mail.stage).toBe('notice');
        expect(next(mail, { type: 'unsubscribe' })).toBe(mail);
        expect(next(mail, { type: 'clock' }, 86_400_000)).toBe(mail);
        const back = next(mail, { type: 'back' });
        expect(back).toEqual({ ...member, request: mail.request + 1 });
        const settings = next(next(back, { type: 'openNotice' }), { type: 'openSettings' });
        expect(settings.stage).toBe('settings');
        const returned = next(settings, { type: 'back' });
        expect(returned).toEqual({ ...member, request: settings.request + 1 });
        const reopened = next(returned, { type: 'openSettings' });
        expect(advance(reopened, { type: 'unsubscribe', request: settings.request, now: 10 })).toBe(reopened);
        const blocked = next(reopened, { type: 'unsubscribe' });
        expect(blocked).toMatchObject({ stage: 'member', marketing: false, location: true, optedOut: true });
        expect(next(blocked, { type: 'openNotice' })).toBe(blocked);
        expect(next(blocked, { type: 'openSettings' })).toBe(blocked);
        expect(next(blocked, { type: 'unsubscribe' })).toBe(blocked);
        expect(next(blocked, { type: 'withdraw' })).toMatchObject({ location: false, marketing: false });
        expect(next(blocked, { type: 'reset' })).toMatchObject({ stage: 'age', marketing: false, optedOut: false });
    });

    it('만 14세 이상 회원이 위치 이용을 먼저 철회해도 정기 안내와 수신 설정은 유지해요', () => {
        const adult = next(initialPreview, { type: 'age', age: '14plus' });
        const member = again(again(next(adult, { type: 'choices', value: { terms: true, privacy: true, marketing: true } })));
        const located = again(next(member, { type: 'requestLocation' }));
        const withdrawn = next(located, { type: 'withdraw' });
        expect(withdrawn).toMatchObject({ stage: 'member', location: false, marketing: true, locationReason: 'withdrawn' });
        const mail = next(withdrawn, { type: 'openNotice' });
        const blocked = next(next(mail, { type: 'openSettings' }), { type: 'unsubscribe' });
        expect(blocked).toMatchObject({ stage: 'member', age: '14plus', location: false, marketing: false, optedOut: true });
        const retry = again(next(blocked, { type: 'requestLocation' }));
        expect(retry).toMatchObject({ stage: 'member', location: true, marketing: false });
        expect(next(retry, { type: 'openNotice' })).toBe(retry);
    });

    it('위치는 별도 신청과 회신·관계 검토가 필요하며 거절·철회해도 가입 상태는 유지해요', () => {
        const first = request();
        const member = again(next(next(first, reply), approved));
        const ask = next(member, { type: 'requestLocation' });
        expect(next(ask, { type: 'decline' })).toMatchObject({ stage: 'member', location: false, marketing: true });
        const letter = again(ask);
        expect(letter.request).not.toBe(first.request);
        expect(advance(letter, { ...reply, request: first.request, now: 10 })).toBe(letter);
        expect(next(letter, { type: 'expire' })).toMatchObject({ stage: 'member', location: false });
        const consented = next(next(letter, { ...reply, marketing: false }), approved);
        expect(consented).toMatchObject({ stage: 'member', location: true, marketing: true });
        expect(next(consented, { type: 'withdraw' })).toMatchObject({ stage: 'member', location: false, marketing: true });
    });

    it('앞 단계의 중복 클릭이나 늦게 온 철회로 가입 인증을 건너뛰거나 가입을 취소하지 않아요', () => {
        const choice = next(initialPreview, { type: 'age', age: '14plus' });
        const ready = next(choice, { type: 'choices', value: { terms: true, privacy: true, marketing: false } });
        const verify = again(ready);
        expect(advance(verify, { type: 'continue', request: ready.request, now: 10 })).toBe(verify);
        expect(verify.stage).toBe('verify');
        const letter = request();
        const review = next(letter, reply);
        expect(advance(review, { type: 'decline', request: letter.request, now: 10 })).toBe(review);
        const confirmed = next(review, approved);
        const member = again(confirmed);
        expect(advance(member, { type: 'withdraw', request: confirmed.request, now: 10 })).toBe(member);
        expect(next(member, { type: 'withdraw' })).toBe(member);
    });

    it('위치 요청이 끝난 사유만 남기고 가입과 광고 선택을 유지한 채 다시 요청해요', () => {
        const member = again(next(next(request(), reply), approved));
        const select = next(member, { type: 'requestLocation' });
        expect(next(select, { type: 'decline' }).locationReason).toBeUndefined();
        const letter = again(next(select, { type: 'source', source: 'saved' }));
        const review = next(letter, reply);
        const completed = next(review, approved);
        expect(advance(completed, { type: 'expire', request: review.request, now: letter.deadline })).toBe(completed);
        for (const [reason, result] of [
            ['declined', next(letter, { type: 'decline' })],
            ['unverified', next(review, { type: 'decline' })],
            ['expired', next(review, approved, letter.deadline)],
            ['withdrawn', next(completed, { type: 'withdraw' })],
        ] as const) {
            expect(result).toMatchObject({ stage: 'member', locationReason: reason, location: false,
                source: 'device', marketing: true, choices: member.choices, age: member.age, deadline: 0 });
            const retry = next(result, { type: 'requestLocation' });
            expect(retry.locationReason).toBeUndefined();
            const second = again(retry);
            expect(advance(second, { ...reply, request: letter.request, now: 10 })).toBe(second);
            expect(next(next(second, reply), approved)).toMatchObject({ stage: 'member', location: true, marketing: true });
        }
    });
});
