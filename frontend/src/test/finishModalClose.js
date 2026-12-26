import { transitionEndName } from '@rc-component/motion/es/util/motion';
import { fireEvent, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

// jsdom은 CSS 닫힘 모션이 끝나도 브라우저의 종료 이벤트를 보내지 않아요.
export async function finishModalClose(dialog) {
    await waitFor(() => expect(dialog.className).toMatch(/-leave-active/));
    fireEvent(dialog, new dialog.ownerDocument.defaultView.Event(transitionEndName));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
}
