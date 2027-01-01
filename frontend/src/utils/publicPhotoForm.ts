import { assertCurrentSession, currentSession } from '../api/sessionScope';

// 공개 사진을 받는 서비스에서만 호출해요. 첨부 문서·사업자등록증·JSON 파트는 변경하지 않아요.
export async function publicPhotoForm(form: FormData) {
    const { epoch } = currentSession();
    const parts = Array.from(form.entries());
    const photos = new Set(['mainImage', 'detailImages', 'images', 'image', 'file', 'photos']);
    if (!parts.some(([key, part]) => photos.has(key) && typeof part !== 'string')) return form;
    const safe = new FormData();
    try {
        const { publicPhoto } = await import('./publicPhoto');
        for (const [key, part] of parts) {
            const value = photos.has(key) && typeof part !== 'string' ? await publicPhoto(part) : part;
            safe.append(key, value);
        }
    } catch {
        assertCurrentSession(epoch);
        throw new Error('사진의 위치 정보를 안전하게 제거할 수 없어요. 위치 정보를 끄고 사진을 다시 저장한 뒤 올려주세요.');
    }
    assertCurrentSession(epoch);
    return safe;
}
