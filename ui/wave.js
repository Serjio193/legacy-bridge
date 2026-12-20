(() => {
  "use strict";

  const columns = 256;
  const rows = 128;

  function vertexShader(webgl2) {
    return `${webgl2 ? "#version 300 es" : ""}
      precision highp float;
      ${webgl2 ? "in" : "attribute"} vec2 position;
      ${webgl2 ? "out" : "varying"} vec3 vPosition;
      ${webgl2 ? "out" : "varying"} float vBand;
      uniform float uTime;
      uniform float uInvAspect;

      float hash(float n) {
        return fract(sin(n) * 1e4);
      }

      float noise(vec3 x) {
        const vec3 stride = vec3(110., 241., 171.);
        float n = dot(floor(x), stride);
        vec3 f = fract(x);
        vec3 u = f * f * (3. - 2. * f);
        return mix(
          mix(
            mix(hash(n), hash(n + 110.), u.x),
            mix(hash(n + 241.), hash(n + 351.), u.x),
            u.y
          ),
          mix(
            mix(hash(n + 171.), hash(n + 281.), u.x),
            mix(hash(n + 412.), hash(n + 522.), u.x),
            u.y
          ),
          u.z
        );
      }

      void main() {
        vec3 p = vec3(position.x, 0., position.y);
        p.y = cos(p.z * 4.) * cos(p.z + uTime / 10. + p.x) / 8.;
        vec3 sampleAt = p;
        sampleAt.x = (sampleAt.x - uTime / 5.) / 4.;
        sampleAt.y -= uTime / 100.;
        sampleAt.z -= uTime / 10.;
        float displacement = noise(sampleAt * 8.) / 12.;
        p.y -= displacement + cos(p.x * 2. - uTime / 2.) / 5. - .3;
        p.z -= displacement;

        // Orthographic projection with the cloth offset slightly above center.
        gl_Position = vec4(p.x * uInvAspect, p.y + .02, 0., 1.);
        vPosition = p;
        vBand = position.y / 3. + .5;
      }
    `;
  }

  function fragmentShader(webgl2) {
    return `${webgl2 ? "#version 300 es" : "#extension GL_OES_standard_derivatives : enable"}
      precision mediump float;
      ${webgl2 ? "in" : "varying"} vec3 vPosition;
      ${webgl2 ? "in" : "varying"} float vBand;
      ${webgl2 ? "out highp vec4 pixel;" : ""}
      uniform vec3 uTint;
      uniform float uAlpha;

      void main() {
        vec3 normal = normalize(cross(dFdx(vPosition), dFdy(vPosition)));
        float fresnel = .5 * pow(1. - normal.z, 4.);
        float rim = pow(fresnel, 1.25);
        float band = smoothstep(0., 1., 1. - abs(vBand - .5) * 2.);
        float alpha = clamp((rim * .85 + band * .35) * uAlpha, 0., 1.);
        ${webgl2 ? "pixel" : "gl_FragColor"} = vec4(uTint, alpha);
      }
    `;
  }

  function attachShader(gl, program, type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error("Cannot allocate wave shader");
    try {
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(shader));
      }
      gl.attachShader(program, shader);
    } finally {
      gl.deleteShader(shader);
    }
  }

  function uploadGrid(gl, vertices, elements) {
    const positions = new Float32Array((columns + 1) * (rows + 1) * 2);
    const indices = new Uint16Array(columns * rows * 6);
    let vertex = 0;
    let index = 0;
    for (let row = 0; row <= rows; row++) {
      for (let col = 0; col <= columns; col++) {
        positions[vertex++] = (col / columns - 0.5) * 20;
        positions[vertex++] = (0.5 - row / rows) * 3;
        if (row === rows || col === columns) continue;

        // Preserve triangle order where transparent folds overlap.
        const top = row * (columns + 1) + col;
        const bottom = top + columns + 1;
        indices[index++] = top;
        indices[index++] = bottom;
        indices[index++] = top + 1;
        indices[index++] = bottom;
        indices[index++] = bottom + 1;
        indices[index++] = top + 1;
      }
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    return indices.length;
  }

  function createWave(canvas) {
    const options = {
      alpha: true,
      antialias: true,
      depth: false,
      powerPreference: "high-performance",
    };
    const webgl2 = canvas.getContext("webgl2", options);
    const gl = webgl2 || canvas.getContext("webgl", options);
    if (!gl) return null;

    const loseContext = gl.getExtension("WEBGL_lose_context");
    const program = gl.createProgram();
    const vertices = gl.createBuffer();
    const elements = gl.createBuffer();

    function dispose() {
      if (gl.isContextLost()) return;
      gl.useProgram(null);
      gl.deleteProgram(program);
      gl.deleteBuffer(vertices);
      gl.deleteBuffer(elements);
      if (loseContext) {
        loseContext.loseContext();
      } else {
        canvas.width = 1;
        canvas.height = 1;
      }
    }

    try {
      if (!webgl2 && !gl.getExtension("OES_standard_derivatives")) {
        dispose();
        return null;
      }
      if (!program || !vertices || !elements) throw new Error("Cannot allocate wave resources");
      attachShader(gl, program, gl.VERTEX_SHADER, vertexShader(webgl2));
      attachShader(gl, program, gl.FRAGMENT_SHADER, fragmentShader(webgl2));
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program));
      }
      gl.useProgram(program);
      const count = uploadGrid(gl, vertices, elements);
      const position = gl.getAttribLocation(program, "position");
      gl.enableVertexAttribArray(position);
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

      const time = gl.getUniformLocation(program, "uTime");
      const invAspect = gl.getUniformLocation(program, "uInvAspect");
      const tint = gl.getUniformLocation(program, "uTint");
      const alpha = gl.getUniformLocation(program, "uAlpha");

      function resize() {
        const width = window.innerWidth || 1;
        const height = window.innerHeight || 1;
        const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
        canvas.width = Math.floor(width * ratio);
        canvas.height = Math.floor(height * ratio);
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        gl.uniform1f(invAspect, height / width);
      }

      function updateTheme() {
        const style = getComputedStyle(document.documentElement);
        const hex = style.getPropertyValue("--wave-tint").trim() || "#dfe6ee";
        const color = parseInt(hex.replace(/^#/, ""), 16);
        const opacity = parseFloat(style.getPropertyValue("--wave-alpha"));
        gl.uniform3f(tint, ((color >> 16) & 255) / 255, ((color >> 8) & 255) / 255, (color & 255) / 255);
        gl.uniform1f(alpha, Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 0.55);
      }

      function draw(seconds) {
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform1f(time, seconds);
        gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
      }

      resize();
      updateTheme();
      return { resize, updateTheme, draw, dispose };
    } catch (error) {
      dispose();
      console.warn("Wave background unavailable", error);
      return null;
    }
  }

  const placeholder = document.getElementById("bg3d");
  if (!placeholder) return;
  const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
  const start = performance.now();
  let canvas = null;
  let wave = null;
  let frame = null;
  let pageHidden = false;

  function draw(now) {
    if (!wave) return;
    wave.draw(reducedMotion?.matches ? 0 : (now - start) * 0.001);
    if (!reducedMotion?.matches && frame === null) {
      frame = requestAnimationFrame(animate);
    }
  }

  function animate(now) {
    frame = null;
    draw(now);
  }

  function stopAnimation() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  function onContextLost(event) {
    event.preventDefault();
    stopAnimation();
    wave = null;
  }

  function initialize() {
    wave = createWave(canvas);
    draw(performance.now());
  }

  function release() {
    if (!canvas) return;
    stopAnimation();
    canvas.removeEventListener("webglcontextlost", onContextLost);
    canvas.removeEventListener("webglcontextrestored", initialize);
    wave?.dispose();
    wave = null;
    canvas.replaceWith(placeholder);
    canvas = null;
  }

  function show() {
    if (document.hidden || pageHidden || canvas) return;
    // A fresh canvas avoids waiting for asynchronous loss events on a quick return.
    canvas = placeholder.cloneNode(false);
    placeholder.replaceWith(canvas);
    canvas.addEventListener("webglcontextlost", onContextLost);
    canvas.addEventListener("webglcontextrestored", initialize);
    initialize();
  }

  document.addEventListener("visibilitychange", () => document.hidden ? release() : show());
  window.addEventListener("pagehide", () => {
    pageHidden = true;
    release();
  });
  window.addEventListener("pageshow", () => {
    pageHidden = false;
    show();
  });
  window.addEventListener("resize", () => {
    wave?.resize();
    draw(performance.now());
  }, { passive: true });
  window.addEventListener("alb-theme", () => {
    wave?.updateTheme();
    draw(performance.now());
  });
  reducedMotion?.addEventListener?.("change", () => {
    stopAnimation();
    draw(performance.now());
  });
  show();
})();
