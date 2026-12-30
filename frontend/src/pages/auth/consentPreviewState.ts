export type Age = 'under14' | '14plus';
export type Purpose = 'join' | 'location';
export type LocationSource = 'device' | 'saved';
export type Agreements = { terms: boolean; privacy: boolean; marketing: boolean };

type StopReason = 'declined' | 'expired' | 'unverified' | 'withdrawn';
type Stage = 'age' | 'agreements' | 'letter' | 'review' | 'verify' | 'member' | 'location' | 'notice' | 'settings' | StopReason;

export interface Preview {
    stage: Stage;
    age?: Age;
    social: boolean;
    choices: Agreements;
    marketing: boolean;
    location: boolean;
    locationReason?: StopReason;
    source: LocationSource;
    optedOut: boolean;
    purpose: Purpose;
    request: number;
    deadline: number;
}

export const initialPreview: Preview = {
    stage: 'age', social: false, choices: { terms: false, privacy: false, marketing: false },
    marketing: false, location: false, source: 'device', optedOut: false, purpose: 'join', request: 0, deadline: 0,
};

export type PreviewAction =
    | { type: 'age'; age: Age }
    | { type: 'method'; social: boolean }
    | { type: 'choices'; value: Agreements }
    | { type: 'reply'; consent: boolean; marketing: boolean }
    | { type: 'approve'; identity: boolean; relationship: boolean }
    | { type: 'source'; source: LocationSource }
    | { type: 'openNotice' | 'openSettings' | 'back' | 'unsubscribe' }
    | { type: 'continue' | 'decline' | 'requestLocation' | 'expire' | 'withdraw' | 'reset' | 'clock' };

type Event = PreviewAction & { request: number; now: number };

// 로컬 시연용 유효시간이에요. 실제 회원 데이터와 연결하지 않아요.
const lifetime = 30 * 60 * 1000;

// 앞 화면에서 시작한 클릭·회신·타이머가 다음 단계의 동의로 처리되지 않게 해요.
function move(state: Preview, stage: Stage, changes: Partial<Preview> = {}): Preview {
    return { ...state, ...changes, stage, request: state.request + 1 };
}

function challenge(state: Preview, now: number): Preview {
    return move(state, 'letter', { deadline: now + lifetime });
}

function stop(state: Preview, reason: StopReason): Preview {
    if (state.purpose === 'location') {
        return move(state, 'member', { location: false, source: 'device', deadline: 0, locationReason: reason });
    }
    return { ...initialPreview, stage: reason, request: state.request + 1 };
}

export function advance(state: Preview, event: Event): Preview {
    if (event.request !== state.request) return state;
    if (event.type === 'reset') return { ...initialPreview, request: state.request + 1 };
    if (state.deadline && (event.now >= state.deadline || event.type === 'expire')) return stop(state, 'expired');
    if (event.type === 'withdraw' && (state.deadline || (state.stage === 'member' && state.location))) {
        return stop(state, 'withdrawn');
    }
    switch (state.stage) {
        case 'age':
            if (event.type === 'method') return { ...state, social: event.social };
            if (event.type === 'age') return move(state, 'agreements', { age: event.age });
            break;
        case 'agreements':
            if (event.type === 'choices') return { ...state, choices: event.value };
            if (event.type === 'continue' && state.choices.terms && state.choices.privacy) {
                if (state.age === 'under14') return challenge(state, event.now);
                if (state.age === '14plus') return move(state, 'verify', { marketing: state.choices.marketing });
            }
            break;
        case 'letter':
            if (event.type === 'decline') return stop(state, 'declined');
            if (event.type === 'reply' && event.consent) {
                return move(state, 'review', { marketing: state.purpose === 'join'
                    ? state.choices.marketing && event.marketing : state.marketing });
            }
            break;
        case 'review':
            if (event.type === 'decline') return stop(state, 'unverified');
            if (event.type === 'approve' && event.identity && event.relationship) {
                return state.purpose === 'join' ? move(state, 'verify')
                    : move(state, 'member', { location: true, deadline: 0 });
            }
            break;
        case 'verify':
            if (event.type === 'continue') return move(state, 'member', { deadline: 0 });
            break;
        case 'notice':
            if (event.type === 'back') return move(state, 'member');
            if (event.type === 'openSettings' && state.marketing) return move(state, 'settings');
            break;
        case 'settings':
            if (event.type === 'back') return move(state, 'member');
            if (event.type === 'unsubscribe' && state.marketing) {
                return move(state, 'member', { marketing: false, optedOut: true });
            }
            break;
        case 'member':
            if (event.type === 'openNotice' && state.marketing) return move(state, 'notice');
            if (event.type === 'openSettings' && state.marketing) return move(state, 'settings');
            if (event.type === 'requestLocation' && !state.location) {
                return move(state, 'location', { purpose: 'location', locationReason: undefined });
            }
            break;
        case 'location':
            if (event.type === 'source') return { ...state, source: event.source };
            if (event.type === 'decline') return move(state, 'member', { source: 'device' });
            if (event.type === 'continue') return state.age === 'under14' ? challenge(state, event.now)
                : move(state, 'member', { location: true });
            break;
    }
    return state;
}
