"use client";

import { useEffect, useRef, useState } from "react";

const FRAME_MS = 1000 / 30;
const TAU = Math.PI * 2;

function startWind(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  let width = 0, height = 0, count = 0;
  let particles: { x: number; y: number; speed: number }[] = [];
  const vortex = () => ({
    x: width * (0.12 + Math.random() * 0.76), y: height * (0.12 + Math.random() * 0.76),
    radius: Math.min(width, height, 700) * (0.15 + Math.random() * 0.13),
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
    ctx.strokeStyle = getComputedStyle(canvas).color;
    ctx.globalAlpha = 0.58;
    ctx.lineWidth = 0.85;
    count = Math.min(1200, Math.max(250, Math.round(width * height / 1400)));
    particles = Array.from({ length: count }, () => ({
      x: Math.random() * width, y: Math.random() * height, speed: 0.7 + Math.random() * 0.6,
    }));
    eddies = Array.from({ length: width < 600 ? 2 : 4 }, () => {
      const e = vortex();
      e.age = e.life * (0.15 + Math.random() * 0.65);
      return e;
    });
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  let frame = 0, previous = 0, due = 0, time = 0, slowFrames = 0;
  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    if (!width || !height || now < due) return;
    const elapsed = previous ? now - previous : FRAME_MS;
    previous = now;
    // Keep the 30 Hz cadence even when display refreshes don't divide evenly.
    due = now + FRAME_MS - ((now - due) % FRAME_MS);
    const dt = Math.min(elapsed, 65) / 1000;
    time += dt;
    slowFrames = elapsed > 48 ? slowFrames + 1 : 0;
    if (slowFrames >= 10) {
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
    ctx.beginPath();
    for (let i = 0; i < count; i++) {
      const p = particles[i];
      const bend = Math.sin(p.x / 170 + p.y / 180 - time * 0.35);
      const lane = (p.y - 32 * bend) / 130 * TAU;
      let vx = 90 + 22 * Math.cos(lane);
      let vy = 13 * bend - 18 * Math.sin(lane);
      for (const e of eddies) {
        const dx = (p.x - e.x) / e.radius, dy = (p.y - e.y) / e.radius;
        const influence = 1 - dx * dx - dy * dy;
        if (influence <= 0) continue;
        const turn = e.strength * influence * influence;
        vx -= dy * turn;
        vy += dx * turn;
      }
      vx *= p.speed;
      vy *= p.speed;
      ctx.moveTo(p.x - vx * 0.065, p.y - vy * 0.065);
      ctx.lineTo(p.x, p.y);
      p.x += vx * dt;
      p.y += vy * dt;
      if (p.x > width + 10 || p.x < -12) { p.x = -8; p.y = Math.random() * height; }
      if (p.y < 0) p.y += height;
      else if (p.y > height) p.y -= height;
    }
    ctx.stroke();
  };
  frame = requestAnimationFrame(draw);
  return () => { cancelAnimationFrame(frame); observer.disconnect(); };
}

export function InsightsWind() {
  const ref = useRef<HTMLCanvasElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: number;
    let stop: (() => void) | undefined;
    const pause = () => { clearTimeout(timer); stop?.(); stop = undefined; };
    const sync = () => {
      pause();
      if (motion.matches || document.hidden) return;
      timer = window.setTimeout(() => {
        const ctx = canvas.getContext("2d");
        if (ctx) stop = startWind(canvas, ctx);
        else setUnavailable(true);
      }, 200);
    };
    sync();
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      pause();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);
  return <>
    <canvas ref={ref} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full text-[var(--brand)] motion-reduce:hidden" />
    <div role="status" className={`p-8 text-center text-[13px] text-[var(--text-3)] ${unavailable ? "" : "motion-safe:sr-only"}`}>Loading insights…</div>
  </>;
}
