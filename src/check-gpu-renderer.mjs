// Report which WebGL renderer the managed IWSDK browser is really using, plus a 3 s frame rate.
// Run: ./node_modules/.bin/iwsdk browser run scripts/check-gpu-renderer.mjs (needs --allow-browser-automation).
// "SwiftShader" in the renderer means software rendering: see
// docs/gpu-renderer.md for the per-platform fix. Read-only; changes no game state.
export default async function ({ frame }) {
  return frame.evaluate(() => new Promise(resolve => {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) throw new Error('WebGL2 context unavailable');
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : String(gl?.getParameter(gl.RENDERER));
    let frames = 0; const t0 = performance.now();
    const tick = () => { frames++; if (performance.now() - t0 < 3000) requestAnimationFrame(tick); else resolve({ renderer, software: /swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render/i.test(renderer), fps: Math.round(frames / ((performance.now() - t0) / 1000)) }); };
    requestAnimationFrame(tick);
  }));
}
