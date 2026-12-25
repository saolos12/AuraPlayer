import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { BackgroundStyle, PaletteColors, SpectrumFrame } from '../types';
import { FRAG_SHADER, VERT_SHADER } from '../shaders/atmosphere';

interface Props {
  palette: PaletteColors;
  isPlaying: boolean;
  spectrumRef: MutableRefObject<SpectrumFrame>;
  backgroundStyle: BackgroundStyle;
}

const STYLE_INDEX: Record<BackgroundStyle, number> = {
  silk: 0,
  magma: 1,
  crystal: 2,
  aurora: 3,
  nebula: 4,
  ocean: 5,
  eclipse: 6,
  velvet: 7,
};

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export function FluidCanvas({ palette, isPlaying, spectrumRef, backgroundStyle }: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetPaletteRef = useRef(palette.colors);
  const isPlayingRef = useRef(isPlaying);
  const targetStyleRef = useRef<number>(STYLE_INDEX[backgroundStyle] ?? 0);

  useEffect(() => {
    targetPaletteRef.current = palette.colors;
  }, [palette]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    targetStyleRef.current = STYLE_INDEX[backgroundStyle] ?? 0;
  }, [backgroundStyle]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const gl = canvas.getContext('webgl2', { antialias: false, powerPreference: 'low-power' });
    if (!gl) return;

    const vs = compile(gl, gl.VERTEX_SHADER, VERT_SHADER);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SHADER);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return;

    gl.useProgram(prog);

    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    const uRes = gl.getUniformLocation(prog, 'uResolution');
    const uPhase = gl.getUniformLocation(prog, 'uPhase');
    const uBass = gl.getUniformLocation(prog, 'uBass');
    const uMid = gl.getUniformLocation(prog, 'uMid');
    const uTreble = gl.getUniformLocation(prog, 'uTreble');
    const uEnergy = gl.getUniformLocation(prog, 'uEnergy');
    const uColors = [
      gl.getUniformLocation(prog, 'uColor0'),
      gl.getUniformLocation(prog, 'uColor1'),
      gl.getUniformLocation(prog, 'uColor2'),
      gl.getUniformLocation(prog, 'uColor3'),
    ];
    const uStyleA = gl.getUniformLocation(prog, 'uStyleA');
    const uStyleB = gl.getUniformLocation(prog, 'uStyleB');
    const uStyleMix = gl.getUniformLocation(prog, 'uStyleMix');

    const curColors = targetPaletteRef.current.map((c) => [...c]) as number[][];
    let curBass = 0;
    let curMid = 0;
    let curTreble = 0;
    let curEnergy = 0;
    let curPlaying = isPlayingRef.current ? 1 : 0;
    let styleA = targetStyleRef.current;
    let styleB = targetStyleRef.current;
    let styleMix = 1;
    let phase = 0;
    let lastTs = performance.now();
    let rafId = 0;

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.floor(window.innerWidth * dpr * 0.85));
      const h = Math.max(1, Math.floor(window.innerHeight * dpr * 0.85));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };
    resize();
    window.addEventListener('resize', resize);

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const sp = spectrumRef.current;
      const playTarget = isPlayingRef.current ? 1 : 0;
      curPlaying += (playTarget - curPlaying) * Math.min(1, dt * 3.0);
      curBass += (sp.bass - curBass) * Math.min(1, dt * 4.2);
      curMid += (sp.mid - curMid) * Math.min(1, dt * 3.6);
      curTreble += (sp.treble - curTreble) * Math.min(1, dt * 4.4);
      curEnergy += (sp.energy - curEnergy) * Math.min(1, dt * 3.4);

      // Strictly monotonic phase integration — silky flow that never jumps backwards on beats.
      phase += dt * (0.20 + curPlaying * 0.34 + curEnergy * 0.42);

      const target = targetPaletteRef.current;
      const lerpC = Math.min(1, dt * 1.85);
      for (let i = 0; i < 4; i++) {
        curColors[i][0] += (target[i][0] - curColors[i][0]) * lerpC;
        curColors[i][1] += (target[i][1] - curColors[i][1]) * lerpC;
        curColors[i][2] += (target[i][2] - curColors[i][2]) * lerpC;
      }

      // Smooth ~0.65s shader style crossfade without recreating WebGL2 context.
      const desiredStyle = targetStyleRef.current;
      if (desiredStyle !== styleB) {
        styleA = styleMix >= 0.5 ? styleB : styleA;
        styleB = desiredStyle;
        styleMix = 0;
      } else if (styleMix < 1) {
        styleMix = Math.min(1, styleMix + dt / 0.65);
      }

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uPhase, phase);
      gl.uniform1f(uBass, curBass);
      gl.uniform1f(uMid, curMid);
      gl.uniform1f(uTreble, curTreble);
      gl.uniform1f(uEnergy, curEnergy);
      gl.uniform1i(uStyleA, styleA);
      gl.uniform1i(uStyleB, styleB);
      gl.uniform1f(uStyleMix, styleMix);
      for (let i = 0; i < 4; i++) {
        gl.uniform3f(uColors[i], curColors[i][0], curColors[i][1], curColors[i][2]);
      }

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(prog);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
    };
  }, [spectrumRef]);

  return (
    <canvas
      ref={canvasRef}
      className="fixed inset-0 w-full h-full pointer-events-none"
      style={{ zIndex: 0 }}
      aria-hidden="true"
    />
  );
}
