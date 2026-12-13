"use client";

import { useEffect, useRef } from "react";
import { createAsciiRenderer } from "@/app/components/ascii-octopus/asciiRenderer";
import { sound } from "@/app/components/sound/soundEngine";

/**
 * Full-screen black hero with a living ASCII octopus.
 *
 * The component renders once; all animation runs imperatively on a canvas via
 * requestAnimationFrame, so React never re-renders during playback.
 */
export default function AsciiOctopusHero() {
  const sectionRef = useRef<HTMLElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const section = sectionRef.current;
    const canvas = canvasRef.current;
    if (!section || !canvas) return;

    const reducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const renderer = createAsciiRenderer(canvas, {
      color: "#FFFFFF",
      background: "#0D0D0D",
      fontFamily: getComputedStyle(canvas).fontFamily,
      reducedMotion,
      // The entry sound starts with the blueprint intro.
      onIntroStart: () => sound.entry(),
    });

    const resizeObserver = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      renderer.resize(width, height);
    });
    resizeObserver.observe(section);

    // Only animate while the hero is on screen.
    const visibility = new IntersectionObserver(([entry]) => {
      renderer.setRunning(entry.isIntersecting);
    });
    visibility.observe(section);

    // Re-measure once the web font is ready so glyph cells are exact.
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled)
        renderer.setFontFamily(getComputedStyle(canvas).fontFamily);
    });

    return () => {
      cancelled = true;
      resizeObserver.disconnect();
      visibility.disconnect();
      renderer.destroy();
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-label="Animated ASCII octopus"
      className="relative h-[min(62svh,118vw)] min-h-[340px] max-h-[720px] w-full overflow-hidden bg-[#0D0D0D]"
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="absolute inset-0 block h-full w-full font-mono"
      />
    </section>
  );
}
