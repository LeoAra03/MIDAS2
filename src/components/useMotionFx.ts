'use client';

import { useEffect } from 'react';

/**
 * Activa aparición progresiva con IntersectionObserver y spotlight en tarjetas [data-spot].
 * Respeta prefers-reduced-motion y degrada a contenido 100% visible sin JS.
 */
export function useMotionFx(deps: readonly unknown[] = []) {
  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !('IntersectionObserver' in window)) return;

    document.documentElement.classList.add('js-reveal');
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry, idx) => {
          if (!entry.isIntersecting) return;
          const el = entry.target as HTMLElement;
          window.setTimeout(() => el.classList.add('in'), Math.min(idx * 60, 240));
          io.unobserve(el);
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -6% 0px' },
    );
    document.querySelectorAll('.reveal:not(.in)').forEach((el) => io.observe(el));

    const spots = Array.from(document.querySelectorAll<HTMLElement>('[data-spot]:not([data-bound])'));
    const cleanups = spots.map((el) => {
      el.dataset.bound = '1';
      const onMove = (ev: PointerEvent) => {
        const r = el.getBoundingClientRect();
        el.style.setProperty('--mx', `${ev.clientX - r.left}px`);
        el.style.setProperty('--my', `${ev.clientY - r.top}px`);
      };
      el.addEventListener('pointermove', onMove, { passive: true });
      return () => el.removeEventListener('pointermove', onMove);
    });

    return () => {
      io.disconnect();
      cleanups.forEach((fn) => fn());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
