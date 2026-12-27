import { expect } from '@playwright/test';

// 늘어난 버튼이나 글래스 선택 면 대신 실제 아이콘과 글자 양끝에서 테두리까지 재요.
export async function expectChoiceSpacing(choices, minimum) {
    await expect.poll(() => choices.evaluateAll((buttons, inset) => {
        const issues = [];
        const first = buttons[0]?.getBoundingClientRect();
        if (!first) return ['선택 항목 없음'];
        for (const button of buttons) {
            const box = button.getBoundingClientRect();
            const rects = [...button.querySelectorAll('svg')].map(icon => icon.getBoundingClientRect());
            const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT);
            const range = document.createRange();
            while (text.nextNode()) {
                if (!text.currentNode.textContent.trim()) continue;
                range.selectNodeContents(text.currentNode);
                rects.push(...range.getClientRects());
            }
            const style = getComputedStyle(button);
            const left = Math.min(...rects.map(rect => rect.left)) - box.left - parseFloat(style.borderLeftWidth);
            const right = box.right - Math.max(...rects.map(rect => rect.right)) - parseFloat(style.borderRightWidth);
            if (!rects.length || Math.min(left, right) < inset - 0.5 || box.height < 44 || box.width < 44
                || Math.abs(first.top - box.top) > 1 || button.scrollWidth > button.clientWidth + 1) {
                issues.push({ label: button.textContent.trim(), left, right, width: box.width, height: box.height });
            }
        }
        return issues;
    }, minimum)).toEqual([]);
}
