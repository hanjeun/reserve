import { appUrl } from '../config/siteUrls';

export const QR_LOGIN_APPROVAL_PATH = '/qr/approve';
export const QR_LOGIN_REQUESTS = '/api/auth/qr-login/requests';
export const QR_LOGIN_EXCHANGE = '/api/auth/qr-login/exchange';
export const QR_LOGIN_APPROVE = '/api/auth/qr-login/approve';
export const isQrLoginId = (value: unknown) => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
export const qrLoginUrl = (id: string) => appUrl(`${QR_LOGIN_APPROVAL_PATH}#request=${id}`);
