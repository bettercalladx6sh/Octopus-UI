"use client";

import { useEffect, useRef } from "react";
import { createAsciiRenderer } from "@/app/components/ascii-octopus/asciiRenderer";
import { sound } from "@/app/components/sound/soundEngine";
import styles from "./hero.module.css";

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

    // Size the canvas to the section. Older browsers without ResizeObserver
    // fall back to window resize events.
    const measure = () => {
      const rect = section.getBoundingClientRect();
      renderer.resize(rect.width, rect.height);
    };
    measure();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        renderer.resize(width, height);
      });
      resizeObserver.observe(section);
    } else {
      window.addEventListener("resize", measure);
    }

    // Only animate while the hero is on screen (always, if unsupported).
    let visibility: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      visibility = new IntersectionObserver(([entry]) => {
        renderer.setRunning(entry.isIntersecting);
      });
      visibility.observe(section);
    } else {
      renderer.setRunning(true);
    }

    // Re-measure once the web font is ready so glyph cells are exact.
    let cancelled = false;
    document.fonts?.ready?.then(() => {
      if (!cancelled)
        renderer.setFontFamily(getComputedStyle(canvas).fontFamily);
    });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
      window.removeEventListener("resize", measure);
      visibility?.disconnect();
      renderer.destroy();
    };
  }, []);

  return (
    <section
      ref={sectionRef}
      aria-label="Animated ASCII octopus"
      className={styles.hero}
    >
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={styles.canvas}
      />
    </section>
  );
}
