"use client";

import { useEffect, useRef } from "react";
import { createAsciiRenderer } from "@/app/components/ascii-octopus/asciiRenderer";
import { sound } from "@/app/components/sound/soundEngine";
import styles from "./hero.module.css";

/**
 * Landing hero: headline, description and calls to action on the left, the
 * living ASCII octopus on the right (stacked on small screens).
 *
 * The component renders once; all animation runs imperatively on a canvas via
 * requestAnimationFrame, so React never re-renders during playback.
 */
export default function AsciiOctopusHero() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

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

    // The canvas sizes itself from CSS (a square that bleeds slightly past
    // its column so swinging arms are never clipped). Older browsers without ResizeObserver
    // fall back to window resize events.
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      renderer.resize(rect.width, rect.height);
    };
    measure();
    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(([entry]) => {
        const { width, height } = entry.contentRect;
        renderer.resize(width, height);
      });
      resizeObserver.observe(canvas);
    } else {
      window.addEventListener("resize", measure);
    }

    // Only animate while the hero is on screen (always, if unsupported).
    let visibility: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      visibility = new IntersectionObserver(([entry]) => {
        renderer.setRunning(entry.isIntersecting);
      });
      visibility.observe(canvas);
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
    <section className={styles.hero} aria-labelledby="hero-title">
      <div className={styles.inner}>
        <div className={styles.copy}>
          <a className={styles.eyebrow} href="#generator">
            <span className={styles.eyebrowBadge}>New</span>
            Turn any SVG into living ASCII
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M4.5 3 7.5 6l-3 3" />
            </svg>
          </a>
          <h1 id="hero-title" className={styles.title}>
            Interfaces that breathe,{" "}
            <span className={styles.titleDim}>move and feel alive.</span>
          </h1>
          <p className={styles.lede}>
            Octopus UI is a library of animated ASCII components for React.
            Turn any artwork into living characters, tune motion and density in
            the playground, and ship hero sections people actually remember.
          </p>
          <div className={styles.actions}>
            <a className={styles.primary} href="#library">
              Explore components
            </a>
            <a className={styles.secondary} href="#docs">
              Documentation
            </a>
          </div>
        </div>
        <div className={styles.art}>
          <canvas
            ref={canvasRef}
            aria-label="Animated ASCII octopus"
            role="img"
            className={styles.canvas}
          />
        </div>
      </div>
    </section>
  );
}
