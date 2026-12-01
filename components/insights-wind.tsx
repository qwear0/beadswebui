"use client";

import { useEffect, useRef, useState } from "react";

const FRAME_MS = 1000 / 30;
const DEPTH_LAYERS = Array.from({ length: 6 }, (_, index) => {
  const depth = index / 5; // Far to near, all on the same canvas.
  return {
    size: 1 + 1.8 * depth, opacity: 0.26 + 0.46 * depth, speed: 0.54 + 0.95 * depth,
    offsetX: (depth - 0.5) * 200, offsetY: (0.5 - depth) * 120,
  };
});

function startWind(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D, onEmpty: () => void) {
  let width = 0, height = 0, count = 0;
  let particles: { x: number; y: number; speed: number; layer: (typeof DEPTH_LAYERS)[number] }[] = [];
  const vortex = () => ({
    x: width * (0.12 + Math.random() * 0.76), y: height * (0.12 + Math.random() * 0.76),
    radius: Math.min(width, height, 700) * (0.20 + Math.random() * 0.13),
    spin: Math.random() < 0.5 ? -1 : 1, strength: 0, age: 0, life: 5 + Math.random() * 4,
  });
  let eddies: ReturnType<typeof vortex>[] = [];
  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const scale = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(4_000_000 / (width * height)));
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    ctx.fillStyle = getComputedStyle(canvas).color;
    if (canvas.hasAttribute("data-departing")) return;
    count = Math.min(1200, Math.max(250, Math.round(width * height / 1400)));
    particles = Array.from({ length: count }, () => {
      const layer = DEPTH_LAYERS[Math.floor(Math.random() ** 1.35 * DEPTH_LAYERS.length)];
      return { x: Math.random() * width, y: Math.random() * height, layer, speed: layer.speed * (0.92 + Math.random() * 0.16) };
    });
    eddies = Array.from({ length: width < 600 ? 2 : 4 }, () => {
      const e = vortex();
      e.age = e.life * (0.15 + Math.random() * 0.65);
      return e;
    });
  };
  // The canvas stays click-through; listen on the region shared with the cards.
  const region = canvas.parentElement;
  const cursor = { x: 0, y: 0, over: false, strength: 0 };
  const listeners = new AbortController();
  const options = { signal: listeners.signal, passive: true };
  const leave = () => { cursor.over = false; };
  region?.addEventListener("pointermove", event => {
    if (event.pointerType === "touch") return;
    const rect = canvas.getBoundingClientRect();
    cursor.x = event.clientX - rect.left;
    cursor.y = event.clientY - rect.top;
    cursor.over = true;
  }, options);
  region?.addEventListener("pointerleave", leave, options);
  region?.addEventListener("pointercancel", leave, options);
  window.addEventListener("blur", leave, options);

  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  let frame = 0, previous = 0, due = 0, time = 0, slowFrames = 0, exitBlend = 0;
  const draw = (now: number) => {
    const departing = canvas.hasAttribute("data-departing");
    if (departing && (!count || !width || !height)) { onEmpty(); return; }
    frame = requestAnimationFrame(draw);
    if (!width || !height || now < due) return;
    const elapsed = previous ? now - previous : FRAME_MS;
    previous = now;
    // Keep the 30 Hz cadence even when display refreshes don't divide evenly.
    due = now + FRAME_MS - ((now - due) % FRAME_MS);
    const frameSeconds = Math.min(elapsed, 65) / 1000;
    const dt = frameSeconds * (departing ? 2 : 1);
    time += dt;
    const cursorRadius = Math.min(160, width / 3, height / 3);
    cursor.strength = Math.max(0, Math.min(1, cursor.strength + (cursor.over ? 1 : -1) * frameSeconds * 5));
    slowFrames = elapsed > 48 ? slowFrames + 1 : 0;
    if (departing) exitBlend = Math.min(1, exitBlend + dt / 2.5);
    const driftSpeed = Math.max(65, width / 6);
    if (!departing && slowFrames >= 10) {
      count = Math.max(Math.round(particles.length / 3), Math.floor(count * 0.8));
      slowFrames = 0;
    }
    for (let i = 0; i < eddies.length; i++) {
      const e = eddies[i];
      e.age += dt;
      e.x += 8 * dt;
      if (e.age >= e.life) eddies[i] = vortex();
      else e.strength = 520 * e.spin * Math.sin(Math.PI * e.age / e.life);
    }
    ctx.clearRect(0, 0, width, height);
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const { offsetX, offsetY, size, opacity } = p.layer;
      const x = p.x + offsetX, y = p.y + offsetY;
      // Crosswise waves bend the stream without pulling particles into lane centers.
      let vx = 90 + 20 * Math.cos(y / 150 + time * 0.21);
      let vy = 24 * Math.sin(x / 200 - time * 0.35);
      for (const e of eddies) {
        const dx = (x - e.x) / e.radius, dy = (y - e.y) / e.radius;
        const influence = 1 - dx * dx - dy * dy;
        if (influence <= 0) continue;
        const turn = e.strength * influence * influence;
        vx -= dy * turn;
        vy += dx * turn;
      }
      ctx.globalAlpha = opacity;
      ctx.fillRect(p.x, p.y, size, size);
      // Steer the existing flow right without a burst of speed at the reveal.
      vx += (driftSpeed - vx) * exitBlend;
      vy *= 1 - exitBlend;
      if (cursor.strength > 0) {
        // Use screen-space particle positions so all depth layers orbit the pointer.
        const dx = (p.x - cursor.x) / cursorRadius, dy = (p.y - cursor.y) / cursorRadius;
        const influence = 1 - dx * dx - dy * dy;
        if (influence > 0) {
          const turn = 1050 * cursor.strength * influence * influence;
          vx -= dy * turn;
          vy += dx * turn;
          // A stationary pointer must not trap the last departing particles.
          if (departing) vx = Math.max(vx, driftSpeed * exitBlend * 0.6);
        }
      }
      p.x += vx * p.speed * dt;
      p.y += vy * p.speed * dt;
      if (departing) {
        if (p.x > width) {
          particles[i] = particles[--count];
          i--; // Process the swapped-in particle before advancing.
        }
      } else {
        if (p.x > width + 10 || p.x < -12) { p.x = -8; p.y = Math.random() * height; }
        if (p.y < 0) p.y += height;
        else if (p.y > height) p.y -= height;
      }
    }
  };
  frame = requestAnimationFrame(draw);
  return () => { cancelAnimationFrame(frame); observer.disconnect(); listeners.abort(); };
}

export function InsightsWind({ loading }: { loading: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [running, setRunning] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const mounted = loading || running;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number;
    let stop: (() => void) | undefined;
    const pause = () => { clearTimeout(timer); stop?.(); stop = undefined; };
    const sync = () => {
      pause();
      if (motion.matches || document.hidden || canvas.hasAttribute("data-departing")) return;
      timer = window.setTimeout(() => {
        const ctx = canvas.getContext("2d");
        if (ctx) {
          stop = startWind(canvas, ctx, () => setRunning(false));
          setRunning(true);
        } else setUnavailable(true);
      }, 200);
    };
    const resync = () => { setRunning(false); sync(); };
    sync();
    motion.addEventListener("change", resync);
    document.addEventListener("visibilitychange", resync);
    return () => {
      pause();
      motion.removeEventListener("change", resync);
      document.removeEventListener("visibilitychange", resync);
    };
  }, [mounted]);
  if (!mounted) return null;
  return <>
    <canvas ref={ref} aria-hidden="true" data-departing={loading ? undefined : true} className="peer pointer-events-none absolute inset-0 z-0 h-full w-full text-[var(--brand)] motion-reduce:hidden" />
    {loading && <div role="status" className={`absolute inset-x-0 top-5 p-8 text-center text-[13px] text-[var(--text-3)] ${unavailable ? "" : "motion-safe:sr-only"}`}>Loading insights…</div>}
  </>;
}
