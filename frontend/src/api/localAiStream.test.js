import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from './axios';
import { advanceSession } from './sessionScope';
import { streamLocalAiTurn } from './localAiStream';
import { readAiResult } from './localAiResponse';

const record = data => JSON.stringify(data) + '\n';
const headers = { 'Content-Type': 'application/x-ndjson; charset=utf-8' };
const question = { requestId: '55cb54ce-a01a-489a-8ac7-3aea1b4951b5', question: '로컬 확인', shareWithAi: true };
const start = (signal, onDelta = vi.fn(), onPhase = vi.fn()) => streamLocalAiTurn(question, { signal, onDelta, onPhase });
let server;
let previousUrl;
let controller;

beforeEach(async () => {
    previousUrl = api.defaults.baseURL;
    server = createServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    api.defaults.baseURL = 'http://127.0.0.1:' + server.address().port;
    controller = new AbortController();
});

afterEach(async () => {
    controller.abort();
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    api.defaults.baseURL = previousUrl;
});

describe('로컬 AI 응답 스트림', () => {
    it.each([['v1', '/api/v1/ai/turns/stream'], ['', '/api/ai/turns/stream']])('버전 %s에서 일반 질문은 한 번만 보내고 HTTP 200 안의 공급사 거절을 구분해요', async (version, path) => {
        const requests = [];
        const payload = { ...question, question: '내용을 설명해줘', reasoningEffort: 'medium' };
        const error = { type: 'error', status: 503, code: 'PROVIDER_REQUEST', message: 'AI 공급사에서 요청을 받아들이지 않았어요.' };
        server.on('request', async (request, reply) => {
            let body = '';
            request.setEncoding('utf8');
            for await (const chunk of request) body += chunk;
            requests.push({ method: request.method, path: request.url, body: JSON.parse(body) });
            reply.writeHead(200, headers);
            reply.end(record(error));
        });
        vi.stubEnv('DEV', false);
        vi.stubEnv('VITE_API_VERSION', version);
        try {
            await expect(streamLocalAiTurn(payload, { signal: controller.signal })).rejects.toMatchObject({
                status: 503, data: { code: error.code }, message: error.message,
            });
            expect(requests).toEqual([{ method: 'POST', path, body: { ...payload, supportsChatPreferences: true } }]);
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('선택한 로컬 모델은 전용 경로로만 보내고 일반 전송으로 재시도하지 않아요', async () => {
        const paths = [];
        let body = '';
        const result = { message: '얼음은 물에서 떠요.', localExplanation: true, privateData: true };
        server.on('request', async (request, reply) => {
            paths.push(request.url);
            request.setEncoding('utf8');
            for await (const chunk of request) body += chunk;
            reply.writeHead(200, headers);
            reply.end(record(paths.length === 1 ? { type: 'done', result } : { type: 'error', status: 503 }));
        });
        const local = () => streamLocalAiTurn({ ...question, localOnly: true }, { signal: controller.signal });
        await expect(local()).resolves.toEqual(result);
        expect(JSON.parse(body)).toEqual({ ...question, supportsChatPreferences: true });
        await expect(local()).rejects.toMatchObject({ status: 503 });
        expect(paths).toEqual(['/api/ai/turns/local/stream', '/api/ai/turns/local/stream']);
        for (const extra of [{ privateData: false }, { reservations: [{}] }, { controls: {} }, { deviceExplanation: true },
            { stores: [{}] }, { bookingDraft: {} }, { supportOffer: {} }, { searchContext: {} }]) {
            expect(readAiResult({ ...result, ...extra })).toBeUndefined();
        }
    });

    it('운영에서는 로컬 전용 요청이 복원돼도 네트워크를 호출하지 않아요', async () => {
        const sent = vi.fn();
        server.on('request', sent);
        vi.stubEnv('DEV', false);
        try {
            await expect(streamLocalAiTurn({ ...question, localOnly: true }, { signal: controller.signal }))
                .rejects.toThrow('로컬 모델을 사용할 수 없어요.');
            expect(sent).not.toHaveBeenCalled();
        } finally {
            vi.unstubAllEnvs();
        }
    });

    it('기기 설명은 개인 응답에만 허용하고 실행 요청과 섞지 않아요', () => {
        const value = { message: '기기 모델이 필요해요.', deviceExplanation: true, privateData: true };
        expect(readAiResult(value)).toEqual(value);
        expect(readAiResult({ ...value, privateData: false })).toBeUndefined();
        for (const field of ['bookingDraft', 'controls', 'reservationAction', 'supportOffer']) {
            expect(readAiResult({ ...value, [field]: {} })).toBeUndefined();
        }
    });

    it('채팅 설정 지원 여부만 보내고 새 설정은 허용한 항목과 값으로만 받아요', async () => {
        let body = '';
        const result = { message: '이 브라우저의 설정이에요.', privateData: true, controls: { kind: 'read', setting: 'chat' } };
        server.once('request', async (request, reply) => {
            request.setEncoding('utf8');
            for await (const chunk of request) body += chunk;
            reply.writeHead(200, headers);
            reply.end(record({ type: 'done', result }));
        });
        await expect(start(controller.signal)).resolves.toEqual(result);
        expect(JSON.parse(body)).toEqual({ ...question, supportsChatPreferences: true });
        const change = (setting, value) => ({ ...result, controls: { kind: 'change', setting, value, expiresAt: Date.now() + 300000 } });
        for (const [setting, value] of [['background', 'lavender'], ['font', 'largest'], ['preview', 'off']]) {
            const answer = change(setting, value);
            expect(readAiResult(answer)).toEqual(answer);
        }
        for (const [setting, value] of [['chat', 'on'], ['background', 'blue'], ['font', 'off'], ['preview', 'large']]) {
            expect(readAiResult(change(setting, value))).toBeUndefined();
        }
    });

    it('기기 설정 변경 단계와 확인 전 제안을 분리해서 전달해요', async () => {
        const controls = { kind: 'change', setting: 'theme', value: 'dark', expiresAt: Date.now() + 300000 };
        const result = { message: '바꿀까요?', privateData: true, controls };
        server.once('request', (_request, reply) => {
            reply.writeHead(200, headers);
            reply.end(record({ type: 'phase', phase: 'prepare_preference_change' }) + record({ type: 'done', result }));
        });
        const onPhase = vi.fn();
        await expect(start(controller.signal, vi.fn(), onPhase)).resolves.toEqual(result);
        expect(onPhase).toHaveBeenCalledWith('prepare_preference_change');
        for (const invalid of [
            { privateData: false }, { bookingDraft: {} }, { reservationAction: {} }, { supportOffer: {} },
            ...[{ value: 'admin' }, { setting: 'all' }, { setting: '__proto__' }, { kind: 'send' },
                { expiresAt: Date.now() + 3600000 }].map(fields => ({ controls: { ...controls, ...fields } })),
        ]) expect(readAiResult({ ...result, ...invalid })).toBeUndefined();
    });

    it('실제 조회 상태와 한글 조각을 완료 전에 전달하고 연결 종료를 기다리지 않아요', async () => {
        let response;
        const bytes = Buffer.from(record({ type: 'delta', text: '서울 공방' }));
        const cut = bytes.indexOf(Buffer.from('서')) + 1;
        server.once('request', (request, reply) => {
            response = reply;
            reply.writeHead(200, headers);
            reply.write('\r\n' + record({ type: 'phase', phase: 'search_stores' }));
            reply.write(bytes.subarray(0, cut));
        });
        const seen = [];
        const waiting = start(controller.signal, text => seen.push(text), phase => seen.push(phase));
        await vi.waitFor(() => expect(seen).toEqual(['search_stores']));
        response.write(bytes.subarray(cut));
        await vi.waitFor(() => expect(seen).toEqual(['search_stores', '서울 공방']));
        response.write(record({ type: 'done', result: { message: '서울 공방', stores: [] } }));
        await expect(waiting).resolves.toEqual({ message: '서울 공방', stores: [] });
    });

    it('가게 검색 뒤에 실제 빈 시간 조회 단계를 도착 순서대로 전달해요', async () => {
        let response;
        server.once('request', (_request, reply) => {
            response = reply;
            reply.writeHead(200, headers);
            reply.write(record({ type: 'phase', phase: 'search_available_stores' }));
        });
        const phase = vi.fn();
        const waiting = start(controller.signal, vi.fn(), phase);
        await vi.waitFor(() => expect(phase).toHaveBeenCalledWith('search_available_stores'));
        response.write(record({ type: 'phase', phase: 'get_store_availability' }));
        await vi.waitFor(() => expect(phase.mock.calls).toEqual([['search_available_stores'], ['get_store_availability']]));
        response.end(record({ type: 'done', result: { message: '빈 시간을 확인했어요.', stores: [] } }));
        await expect(waiting).resolves.toMatchObject({ message: '빈 시간을 확인했어요.' });
    });

    it('중간에 끊긴 응답은 완료로 처리하지 않고 이미 받은 텍스트를 재전송하지 않아요', async () => {
        const delta = vi.fn();
        server.once('request', (_request, reply) => {
            reply.writeHead(200, headers);
            reply.end(record({ type: 'delta', text: '첫 문장' }) + '{"type":"done"');
        });
        await expect(start(controller.signal, delta)).rejects.toMatchObject({ isResponseUnconfirmed: true });
        expect(delta.mock.calls).toEqual([['첫 문장']]);
    });

    it('잘못된 결과 행은 제외하고 본문, 정상 행과 개인 정보 표시를 보존해요', async () => {
        const store = { publicId: 'c2120ed1-9cc4-4508-affd-9af34120bcb9', name: '확인용 공방' };
        const reservation = { storeName: '확인용 공방', date: '2026-12-10', time: '14:00', status: 'CONFIRMED' };
        const source = { title: '이용 안내', path: '/guide/user#reserve' };
        server.once('request', (_request, reply) => {
            reply.writeHead(200, headers);
            reply.end(record({ type: 'done', result: {
                message: '확인된 결과예요.', stores: [null, store], posts: 'invalid',
                reservations: [null, { date: '2026-12-10' }, reservation], sources: [{ title: [] }, source],
                bookingDraft: 'invalid',
            } }));
        });

        const result = await start(controller.signal);
        expect(result).toMatchObject({
            message: '확인된 결과예요.', stores: [store], reservations: [reservation], sources: [source], privateData: true,
        });
        expect(result).not.toHaveProperty('posts');
        expect(result).not.toHaveProperty('bookingDraft');
    });

    it('HTTP 거절과 스트림 도중의 한도 오류를 각각 원래 상태 코드로 전달해요', async () => {
        server.once('request', (_request, reply) => {
            reply.writeHead(429, { 'Content-Type': 'application/json' });
            reply.end(JSON.stringify({ success: false, message: 'RESERVE의 분당 한도예요.', data: { code: 'LOCAL_MINUTE' } }));
        });
        await expect(start(controller.signal)).rejects.toMatchObject({
            status: 429, message: 'RESERVE의 분당 한도예요.', data: { code: 'LOCAL_MINUTE' },
        });
        server.once('request', (_request, reply) => {
            reply.writeHead(200, headers);
            reply.end(record({ type: 'error', status: 429, code: 'PROVIDER_MINUTE', retryAfterSeconds: 17, message: '17초 뒤에 다시 보낼 수 있어요.' }));
        });
        await expect(start(controller.signal)).rejects.toMatchObject({
            status: 429, message: '17초 뒤에 다시 보낼 수 있어요.', data: { code: 'PROVIDER_MINUTE', retryAfterSeconds: 17 },
        });
    });

    it.each(['중지', '회원 변경'])('%s 뒤에는 소켓을 닫고 늦은 이벤트를 표시하지 않아요', async reason => {
        const first = vi.fn();
        let reply;
        let closed = false;
        server.once('request', (_request, response) => {
            reply = response;
            reply.on('close', () => { closed = true; });
            reply.writeHead(200, headers);
            reply.write(record({ type: 'delta', text: '여기까지' }));
        });
        const pending = start(controller.signal, first).catch(error => error);
        await vi.waitFor(() => expect(first).toHaveBeenCalledWith('여기까지'));
        if (reason === '중지') controller.abort();
        else advanceSession();
        expect((await pending).name).toBe('AbortError');
        await vi.waitFor(() => expect(closed).toBe(true));
        expect(first).toHaveBeenCalledTimes(1);
    });
});
