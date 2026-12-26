import { createContext } from 'react';

/* 결과가 바뀌면 표시 여부만 재확인하고 로드한 그림을 자동 재생하지 않는다. */
export const IllustrationMotionScope = createContext<string | null>(null);
