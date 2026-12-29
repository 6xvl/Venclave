// Moving pictures behind something in Claude's page, drawn by the graphics card. It looks after what is the same for all of
// them, so a new one only says what to draw. Nothing moves while nobody looks, for those who turned that off, or on a PC
// that can't keep up: those see one still picture. Without a real graphics card there is none, and `live(false)` says so.
//   const stage = Stage.run(box, { build, live, moving, watch, opening })
//     build(s)          makes the scene for s.W x s.H and gives { draw(t, open, all), measure() }. s has `mesh`, `texture` and
//                       `target` (below), `mouse` (-1 to 1, it follows softly), `px` (sharpness), `gl` and `rest`: with
//                       `await rest()` between its parts the page goes on meanwhile
//     draw(t, open, all)  t in seconds; open goes from 0 to 1 once, in `opening` seconds; all: draw every part anew
//     live(on)          whether there is a picture now          moving()   whether the user wants it to move
//     watch             elements whose size matters: measure() is called when it changes
//   stage.again()       builds it anew, for other colours; the old picture stays until then
//   stage.go()          after moving() changed      stage.stop()   the end      stage.at(t)   one moment, for tests
//   mesh(vertex, fragment, values, { index, copies, blend, ...buffers })   gives a function that draws it, on a target or the
//                       canvas. `copies` draws many in one call. values: name -> { value }, read at each call
//   texture(canvas)     a picture with smaller copies of itself; reading those blurs it
//   target(w, h)        a surface to draw on, with .texture to read it again
var Stage = (function () {
  function kit(gl) {
    const made = [], FLOATS = { [gl.FLOAT]: 'uniform1f', [gl.FLOAT_VEC2]: 'uniform2fv', [gl.FLOAT_VEC3]: 'uniform3fv', [gl.FLOAT_VEC4]: 'uniform4fv' };

    function program(vertex, fragment) {
      const p = gl.createProgram();
      for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) { const s = gl.createShader(type); gl.shaderSource(s, 'precision highp float;' + text); gl.compileShader(s); gl.attachShader(p, s); }
      gl.linkProgram(p);
      return p;
    }

    // buffers: name -> { size, data, each } with each: one entry per copy instead of per corner.
    function mesh(vertex, fragment, values, { index, copies = 0, blend = true, ...buffers }) {
      const p = program(vertex, fragment), vao = gl.createVertexArray();
      let uniforms = null;
      const ready = () => {
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || gl.getAttachedShaders(p).map(s => gl.getShaderInfoLog(s)).join(' '));
        gl.bindVertexArray(vao);
        for (const [name, { size, data, each }] of Object.entries(buffers)) {
          const at = gl.getAttribLocation(p, name);
          if (at < 0) continue;
          gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data), gl.STATIC_DRAW);
          gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0); if (each) gl.vertexAttribDivisor(at, 1);
        }
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(index), gl.STATIC_DRAW);
        let unit = 0; uniforms = [];
        for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
          const { name, type } = gl.getActiveUniform(p, i), at = gl.getUniformLocation(p, name);
          if (!values[name]) throw new Error('no value for ' + name);
          uniforms.push({ at, value: values[name], set: FLOATS[type], unit: FLOATS[type] ? 0 : unit++ });
        }
      };
      made.push({ p, ready });
      return target => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.frame : null); gl.viewport(0, 0, target ? target.w : gl.drawingBufferWidth, target ? target.h : gl.drawingBufferHeight);
        gl.useProgram(p); gl.bindVertexArray(vao);
        for (const u of uniforms) if (u.set) gl[u.set](u.at, u.value.value); else { gl.activeTexture(gl.TEXTURE0 + u.unit); gl.bindTexture(gl.TEXTURE_2D, u.value.value); gl.uniform1i(u.at, u.unit); }
        if (blend) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
        if (copies) gl.drawElementsInstanced(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0, copies); else gl.drawElements(gl.TRIANGLES, index.length, gl.UNSIGNED_SHORT, 0);
      };
    }

    const picture = small => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_MIN_FILTER, small ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); return t; };
    function texture(canvas) {   // with smaller copies of itself: reading one of those is what blurs
      const t = picture(true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas); gl.generateMipmap(gl.TEXTURE_2D);
      return t;
    }
    function target(w, h) {
      const t = picture(false); w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const frame = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      return { frame, w, h, texture: t };
    }
    // The driver compiles on its own threads. Asking for a result before it is there would stop the page.
    async function settle(rest) {
      const side = gl.getExtension('KHR_parallel_shader_compile');
      for (const m of made) {
        while (side && !gl.isContextLost() && !gl.getProgramParameter(m.p, side.COMPLETION_STATUS_KHR)) await rest();
        m.ready(); await rest();
      }
    }
    return { mesh, texture, target, settle };
  }

  function run(box, { build, live = () => {}, moving = () => true, watch = [], opening = 1.5 }) {
    const quiet = matchMedia('(prefers-reduced-motion: reduce)'), aim = [0, 0];
    let canvas = null, making = null, scene = null, frame = 0, last = 0, clock = 0, heavy = 0, tired = false, ended = false, size = '', wait = 0;
    const software = /swiftshader|basic render|llvmpipe|software/i;
    const mayMove = () => moving() && !quiet.matches && !document.querySelector('[data-reduce-motion="true"]') && !tired;
    // One error ends the picture: it would come back with every frame.
    const draw = (t, all) => { try { scene.draw(t, Math.min(1, t / opening), all); return true; } catch (e) { fail(e); return false; } };
    const still = () => { clock = Math.max(clock, opening); draw(clock, true); };

    function tick(now) {
      frame = requestAnimationFrame(tick);
      if (last && now - last < 14) return;   // about 60 a second, on faster screens too
      const gap = last ? now - last : 16; last = now;
      heavy = Math.max(0, heavy + (gap > 40 && gap < 1000 ? 1 : -.5));
      if (heavy > 30) { tired = true; go(); return; }
      const dt = Math.min(.05, gap / 1000); clock += dt;
      for (const i of [0, 1]) scene.mouse[i] += (aim[i] - scene.mouse[i]) * (1 - Math.exp(-dt * 5));
      draw(clock, false);
    }
    function go() {
      cancelAnimationFrame(frame); frame = 0; last = 0;
      if (ended || !scene) return;
      if (mayMove() && !document.hidden && document.hasFocus()) frame = requestAnimationFrame(tick); else still();
    }
    // A build that is not wanted any more stops at its next rest.
    async function set(on, job) {
      const W = box.clientWidth, H = box.clientHeight, px = Math.min(devicePixelRatio || 1, 1.5);
      on.width = Math.round(W * px); on.height = Math.round(H * px);
      const gl = on.getContext('webgl2', { alpha: false, depth: false, antialias: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
      if (!gl) throw new Error('no WebGL');
      job.gl = gl;
      const rest = () => new Promise((done, no) => setTimeout(() => job.off ? no(new Error('not wanted any more')) : done(), 0));
      const info = gl.getExtension('WEBGL_debug_renderer_info');
      if (software.test(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER))) throw new Error('no graphics card');
      const s = { box, W, H, px, gl, mouse: [0, 0], rest, ...kit(gl) };
      Object.assign(s, await build(s)); await s.settle(rest);
      return s;
    }
    async function make() {
      if (ended) return;
      const now = box.clientWidth + ' ' + box.clientHeight;
      if (!box.clientWidth || !box.clientHeight) return;
      if (size === now) { if (scene) { scene.measure?.(); if (!frame) go(); } return; }
      size = now;
      if (making) making.off = true;
      const job = making = { off: false, gl: null }, next = document.createElement('canvas');
      next.className = 'v-stage'; next.setAttribute('aria-hidden', 'true');
      let made = null;
      try { made = await set(next, job); if (job.off) throw new Error('not wanted any more'); }
      catch (e) { free(job); if (!job.off) { making = null; fail(e); } return; }
      making = null;
      const old = canvas, before = scene;
      scene = made; canvas = next;
      next.addEventListener('webglcontextlost', () => { if (canvas === next && !ended) fail(new Error('the graphics card is gone')); });
      if (draw(clock, true)) { box.prepend(next); live(true); go(); }
      if (old) { old.remove(); free(before); }
    }
    const free = s => { if (s && s.gl && !s.gl.isContextLost()) s.gl.getExtension('WEBGL_lose_context')?.loseContext(); };
    function fail(e) {
      const gone = scene;
      cancelAnimationFrame(frame); frame = 0; if (canvas) canvas.remove();
      canvas = scene = null; free(gone); live(false);
      console.warn('Venclave: no moving picture.', e);
    }

    const sizes = new ResizeObserver(() => { clearTimeout(wait); wait = setTimeout(make, canvas ? 150 : 0); });
    for (const n of [box, ...watch]) sizes.observe(n);
    const side = (at, from, long) => Math.max(-1, Math.min(1, (at - from) / long * 2 - 1));
    const look = e => { const r = box.getBoundingClientRect(); aim[0] = side(e.clientX, r.left, r.width); aim[1] = side(e.clientY, r.top, r.height); };
    const heard = [[window, 'focus', go], [window, 'blur', go], [document, 'visibilitychange', go], [quiet, 'change', go], [window, 'pointermove', look]];
    for (const [on, name, fn] of heard) on.addEventListener(name, fn, { passive: true });
    return {
      go() { tired = false; heavy = 0; go(); },
      again() { size = ''; make(); },
      at(t, all = true) { cancelAnimationFrame(frame); frame = 0; if (scene) draw(t, all); return scene && scene.gl; },
      state: () => ({ picture: !!scene, moves: !!frame, tired }),
      stop() { ended = true; if (making) making.off = true; cancelAnimationFrame(frame); clearTimeout(wait); sizes.disconnect(); for (const [on, name, fn] of heard) on.removeEventListener(name, fn); free(scene); },
    };
  }

  return { run };
})();
