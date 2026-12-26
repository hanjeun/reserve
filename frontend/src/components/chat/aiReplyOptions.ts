export const EFFORT_OPTIONS = [
    { value: 'low', label: '간단히' },
    { value: 'medium', label: '기본' },
    { value: 'high', label: '깊게 생각하기', triggerLabel: '깊게' },
];

export function replyMode(effort: string, localOnly: boolean, localModel?: string) {
    const ready = import.meta.env.DEV && localModel === 'Qwen3.5 4B';
    const mode = localOnly ? 'local' : effort;
    const modes = import.meta.env.DEV && (ready || localOnly) ? [...EFFORT_OPTIONS, {
        value: 'local', label: ready ? `로컬 · ${localModel}` : '로컬 · 연결 안 됨', triggerLabel: '로컬', disabled: !ready,
    }] : EFFORT_OPTIONS;
    const label = modes.find(option => option.value === mode)?.label ?? '기본';
    return { ready, mode, modes, label };
}
