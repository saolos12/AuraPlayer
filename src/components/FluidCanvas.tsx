import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';
import type { BackgroundStyle, PaletteColors, ReactivityLevel, SpectrumFrame } from '../types';
import { FRAG_SHADER, VERT_SHADER } from '../shaders/atmosphere';

interface Props {
  palette: PaletteColors;
  isPlaying: boolean;
  spectrumRef: MutableRefObject<SpectrumFrame>;
  backgroundStyle: BackgroundStyle;
  reactivityLevel: ReactivityLevel;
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

const REACTIVITY_GAIN: Record<ReactivityLevel, number> = {
  subtle: 0.65,
  dynamic: 1.25,
  intense: 1.85,
};

export function FluidCanvas({
  palette,
  isPlaying,
  spectrumRef,
  backgroundStyle,
  reactivityLevel,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const targetPaletteRef = useRef(palette.colors);
  const isPlayingRef = useRef(isPlaying);
  const targetStyleRef = useRef<number>(STYLE_INDEX[backgroundStyle] ?? 0);
  const targetReactivityRef = useRef<number>(REACTIVITY_GAIN[reactivityLevel] ?? 1.18);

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
    targetReactivityRef.current = REACTIVITY_GAIN[reactivityLevel] ?? 1.18;
  }, [reactivityLevel]);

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
    const uBeat = gl.getUniformLocation(prog, 'uBeat');
    const uReactivity = gl.getUniformLocation(prog, 'uReactivity');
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
    let curBeat = 0;
    let avgBass = 0.08;
    let curReactivity = targetReactivityRef.current;
    let silentPlayingSec = 0;
    let lastCssWrite = 0;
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
      curPlaying += (playTarget - curPlaying) * Math.min(1, dt * 3.5);
      curReactivity += (targetReactivityRef.current - curReactivity) * Math.min(1, dt * 4.0);

      let rawBass = sp.bass;
      let rawMid = sp.mid;
      let rawTreble = sp.treble;
      let rawEnergy = sp.energy;

      // Gentle rhythmic fallback when playing without live FFT permission (e.g. YouTube Android fallback).
      if (isPlayingRef.current && rawEnergy < 0.008) {
        silentPlayingSec += dt;
        if (silentPlayingSec > 0.8) {
          const tSec = now * 0.001;
          const pulse = Math.pow(0.5 + 0.5 * Math.sin(tSec * 2.0 * Math.PI * 1.92), 3.0);
          rawBass = 0.14 + 0.36 * pulse;
          rawMid = 0.16 + 0.22 * (0.5 + 0.5 * Math.sin(tSec * 3.1 + 0.7));
          rawTreble = 0.12 + 0.18 * (0.5 + 0.5 * Math.cos(tSec * 5.2));
          rawEnergy = 0.16 + 0.28 * pulse;
        }
      } else {
        silentPlayingSec = 0;
      }

      // Snappy, musical envelopes so beats feel alive without jitter.
      const follow = (cur: number, target: number, attack: number, release: number) =>
        cur + (target - cur) * Math.min(1, dt * (target > cur ? attack : release));

      curBass = follow(curBass, rawBass, 13.5, 4.2);
      curMid = follow(curMid, rawMid, 11.5, 3.8);
      curTreble = follow(curTreble, rawTreble, 13.0, 4.6);
      curEnergy = follow(curEnergy, rawEnergy, 10.5, 3.5);

      // Responsive bass onset detector that punches cleanly on kicks.
      avgBass += (rawBass - avgBass) * Math.min(1, dt * 2.5);
      const onset = Math.max(0, rawBass - avgBass * 1.15 - 0.032);
      const beatTarget = isPlayingRef.current ? Math.min(1, onset * 3.4) : 0;
      curBeat = follow(curBeat, beatTarget, 14.5, 4.8);
      if (curBeat < 0.002) curBeat = 0;

      // Strictly monotonic phase integration — fluid flow driven noticeably by energy & beats.
      phase +=
        dt *
        (0.20 + curPlaying * 0.30 + curEnergy * 0.56 * curReactivity + curBeat * 0.48 * curReactivity);

      // Push CSS vars for the album cover halo without triggering React re-renders.
      if (now - lastCssWrite > 32) {
        lastCssWrite = now;
        const rootStyle = document.documentElement.style;
        rootStyle.setProperty('--aura-bass', Math.min(1, curBass * curReactivity).toFixed(3));
        rootStyle.setProperty('--aura-beat', Math.min(1, curBeat * curReactivity).toFixed(3));
      }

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
      gl.uniform1f(uBeat, curBeat);
      gl.uniform1f(uReactivity, curReactivity);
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
