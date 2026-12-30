export const CODE_EXPIRED = '인증 코드가 만료됐어요. 새 코드를 받아주세요.';

export const remainingSeconds = (deadline: number) => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));

export { formatTimer } from '../../utils/verificationTime';
