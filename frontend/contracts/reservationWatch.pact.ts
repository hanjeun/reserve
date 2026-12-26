import { resolve } from 'node:path';
import { PactV4 } from '@pact-foundation/pact';
import { expect, test, vi } from 'vitest';
import api from '../src/api/axios';
import { getReserve } from '../src/api/reservationWatch.gen';
import { advanceSession, currentSession } from '../src/api/sessionScope';
import { checkedWatch } from '../src/utils/assistantWatchContract';

vi.mock('../src/api/axios', () => ({ default: { get: vi.fn() } }));

test('로그인 세대가 바뀌면 이전 요청은 Pact 서버에도 보내지 않아요', async () => {
    const pact = new PactV4({
        consumer: 'reserve-web', provider: 'reserve-local-watch', host: '127.0.0.1',
        dir: resolve('node_modules/.cache/reserve-pacts'), logLevel: 'error',
    });
    await pact.addInteraction().given('no active watch').uponReceiving('read a watch')
        .withRequest('GET', '/api/ai/reservation-watch', req => req.headers({ 'API-Version': '1.0' }))
        .willRespondWith(200, res => res.jsonBody({ success: true, data: { state: 'IDLE' } }))
        .executeTest(async server => {
            expect(new URL(server.url).hostname).toBe('127.0.0.1');
            vi.mocked(api.get).mockImplementationOnce(async (path, config) => {
                const version = config?.headers?.['API-Version'];
                expect(version).toBe('1.0');
                const response = await fetch(server.url + path, {
                    redirect: 'error', headers: { 'API-Version': String(version) },
                });
                expect(response.status).toBe(200);
                const body = await response.json();
                expect(body.success).toBe(true);
                return body.data;
            });
            const options = { signal: new AbortController().signal, _sessionEpoch: currentSession().epoch };
            const { readReservationWatch } = getReserve();
            expect(checkedWatch(await readReservationWatch(options))).toEqual({ state: 'IDLE' });
            advanceSession();
            await expect(readReservationWatch(options)).rejects.toMatchObject({ isStaleSession: true });
            expect(api.get).toHaveBeenCalledTimes(1);
        });
});
