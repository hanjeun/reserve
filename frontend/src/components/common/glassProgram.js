// 링크 직후 LINK_STATUS를 읽으면 GPU가 작업을 마칠 때까지 메인 스레드도 멈춘다.
export async function waitForGlassProgram(gl, program) {
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    if (!parallel) return;
    const deadline = performance.now() + 10_000;
    while (!gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) {
        if (gl.isContextLost() || performance.now() >= deadline) throw new Error('Glass program unavailable');
        await new Promise(resolve => requestAnimationFrame(resolve));
    }
}
