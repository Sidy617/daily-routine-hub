import { useEffect, useRef } from 'react';

type Flake = { x: number; y: number; radius: number; speed: number; drift: number; phase: number; alpha: number; blur: number };

/** Soft decorative snowfall; flakes are painted from the active theme token and never take input. */
export function SeasonalSnowfall() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;

    const root = document.documentElement;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    let flakes: Flake[] = [];
    let width = 0;
    let height = 0;
    let frame = 0;
    let last = 0;
    let active = false;
    let visible = document.visibilityState !== 'hidden';

    const paint = (now = 0) => {
      if (!active || !visible) return;
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);
      context.fillStyle = getComputedStyle(root).getPropertyValue('--snow-flake').trim() || 'white';
      const delta = last ? Math.min(0.04, (now - last) / 1000) : 0;
      last = now;

      for (const flake of flakes) {
        if (!reduced.matches) {
          flake.phase += delta * 0.8;
          flake.y += flake.speed * delta;
          flake.x += (flake.drift + Math.sin(flake.phase) * 7) * delta;
          if (flake.y > height + 5) {
            flake.y = -5;
            flake.x = Math.random() * width;
          }
          if (flake.x > width + 4) flake.x = -4;
          if (flake.x < -4) flake.x = width + 4;
        }
        context.globalAlpha = flake.alpha;
        context.filter = flake.blur ? `blur(${flake.blur}px)` : 'none';
        context.beginPath();
        context.arc(flake.x, flake.y, flake.radius, 0, Math.PI * 2);
        context.fill();
      }
      context.globalAlpha = 1;
      context.filter = 'none';
      if (!reduced.matches) frame = requestAnimationFrame(paint);
    };

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      const ratio = Math.min(1.5, window.devicePixelRatio || 1);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const count = Math.min(68, Math.max(28, Math.round((width * height) / 18000)));
      flakes = Array.from({ length: reduced.matches ? Math.round(count * 0.55) : count }, () => {
        const near = Math.random() > 0.84;
        return {
          x: Math.random() * width,
          y: Math.random() * height,
          radius: near ? 1.8 + Math.random() * 1.1 : 0.7 + Math.random() * 1.05,
          speed: near ? 18 + Math.random() * 18 : 10 + Math.random() * 16,
          drift: -3 + Math.random() * 6,
          phase: Math.random() * Math.PI * 2,
          alpha: near ? 0.12 + Math.random() * 0.08 : 0.18 + Math.random() * 0.13,
          blur: near ? 1.2 : 0,
        };
      });
      last = 0;
      if (active && visible) {
        cancelAnimationFrame(frame);
        paint();
      }
    };

    const update = () => {
      active = root.dataset.themeId === 'christmas';
      canvas.hidden = !active;
      cancelAnimationFrame(frame);
      last = 0;
      if (active && visible) paint();
    };
    const onVisibility = () => {
      visible = document.visibilityState !== 'hidden';
      cancelAnimationFrame(frame);
      last = 0;
      if (active && visible) paint();
    };
    const observer = new MutationObserver(update);
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme-id'] });
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    reduced.addEventListener('change', resize);
    resize();
    update();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibility);
      reduced.removeEventListener('change', resize);
    };
  }, []);

  return <canvas ref={canvasRef} hidden aria-hidden="true" className="seasonal-snowfall" />;
}
