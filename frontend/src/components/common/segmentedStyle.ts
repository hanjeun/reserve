// 본문·골격·포털에 같은 선택 색을 적용해요.
export function segmentedClassName(...extra: string[]) {
    return ['reserve-segmented', 'reserve-segmented--filled', ...extra].filter(Boolean).join(' ');
}
