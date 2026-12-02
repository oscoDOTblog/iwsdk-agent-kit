// Page requestAnimationFrame cadence, NOT native XR compositor FPS.
export default async function ({ frame }) {
  return frame.evaluate(() => new Promise((resolve, reject) => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) { reject(new Error('WebGL2 unavailable')); return; }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const software = /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(renderer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const intervals = [];
    let start, previous;
    const tick = now => {
      if (start === undefined) { start = previous = now; requestAnimationFrame(tick); return; }
      intervals.push(now - previous); previous = now;
      if (now - start < 10000) { requestAnimationFrame(tick); return; }
      const sorted = [...intervals].sort((a,b) => a-b);
      resolve({ renderer, software, fps: intervals.length * 1000 / (now - start),
        p95Ms: sorted[Math.ceil(sorted.length * .95)-1], worstMs: sorted.at(-1),
        frames: intervals.length, durationMs: now - start,
        browser: navigator.userAgent, viewport: [innerWidth, innerHeight], dpr: devicePixelRatio });
    };
    requestAnimationFrame(tick);
  }));
}
