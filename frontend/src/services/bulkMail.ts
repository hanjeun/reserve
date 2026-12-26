import * as z from 'zod/mini';
import { EMAIL_REGEX } from '../utils/validation';

export const mailRecipients = (input: string) => input.split(/[,;]/).map(item => item.trim());

export function recipientError(input: string) {
    if (!input.trim()) return '받는 사람 이메일을 입력해주세요.';
    const addresses = mailRecipients(input);
    if (addresses.length > 500) return '받는 사람은 최대 500명이에요.';
    if (addresses.some(address => !EMAIL_REGEX.test(address) || /[<>]/.test(address) || address.length > 255)) {
        return '올바른 이메일 형식을 입력해주세요.';
    }
    if (new Set(addresses.map(email => email.toLowerCase())).size !== addresses.length) {
        return '중복된 받는 사람을 확인해주세요.';
    }
}

const count = z.int().check(z.gte(0), z.lte(500));
const schema = z.object({
    batchId: z.uuid(),
    localOnly: z.boolean(),
    total: count,
    pending: count,
    sent: count,
    simulated: count,
    blocked: count,
    review: count,
    issues: z.array(z.object({ position: count, state: z.string(), reason: z.string() })),
});
export type BulkMailReceipt = z.output<typeof schema>;

export function readBulkReceipt(value: unknown, expected?: number): BulkMailReceipt {
    const parsed = schema.safeParse(value);
    if (parsed.success) {
        const { total, pending, sent, simulated, blocked, review, localOnly } = parsed.data;
        if (total >= 2 && (expected == null || total === expected) && (localOnly ? !sent : !simulated)
                && total === pending + sent + simulated + blocked + review) return parsed.data;
    }
    throw new Error('일괄 발송 결과를 확인할 수 없어요.');
}
