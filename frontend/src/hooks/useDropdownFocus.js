import useInputModality from './useInputModality';

// 닫힘 모션 뒤 이전 활성 항목을 비우고 키보드로 열 때만 메뉴 안에 초점을 둬요.
export default function useDropdownFocus({ manualFocus = false } = {}) {
    const keyboard = useInputModality() === 'keyboard';
    return { autoFocus: keyboard && !manualFocus, destroyOnHidden: true };
}
