"use client";

import { useEffect, useRef } from "react";
import { createAsciiRenderer } from "@/app/components/ascii-octopus/asciiRenderer";
import { sound } from "@/app/components/sound/soundEngine";
import styles from "./hero.module.css";

/** The stack the components are built on, shown in the hero badge. */
const STACK = [
  {
    name: "Next.js",
    logo: (
      <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
        <path
          fill="#ffffff"
          d="M18.665 21.978C16.758 23.255 14.465 24 12 24 5.377 24 0 18.623 0 12S5.377 0 12 0s12 5.377 12 12c0 3.583-1.574 6.801-4.067 9.001L9.219 7.2H7.2v9.596h1.615V9.251l9.85 12.727Zm-3.332-8.533 1.6 2.061V7.2h-1.6v6.245Z"
        />
      </svg>
    ),
  },
  {
    name: "React",
    logo: (
      <svg
        viewBox="-11.5 -10.23 23 20.46"
        width="15"
        height="14"
        aria-hidden="true"
      >
        <circle r="2.05" fill="#61dafb" />
        <g stroke="#61dafb" strokeWidth="1" fill="none">
          <ellipse rx="11" ry="4.2" />
          <ellipse rx="11" ry="4.2" transform="rotate(60)" />
          <ellipse rx="11" ry="4.2" transform="rotate(120)" />
        </g>
      </svg>
    ),
  },
  {
    name: "Motion",
    logo: (
      <svg viewBox="0 0 25.364 9" width="15" height="6" aria-hidden="true">
        <path
          fill="#fff312"
          d="M9.587 0 4.57 9H0l3.917-7.028C4.524.883 6.039 0 7.301 0ZM20.794 2.25C20.794 1.007 21.817 0 23.079 0c1.262 0 2.285 1.007 2.285 2.25S24.341 4.5 23.079 4.5c-1.262 0-2.285-1.007-2.285-2.25ZM10.443 0h4.57L9.997 9h-4.57Zm5.398 0h4.57l-3.917 7.028C15.887 8.117 14.372 9 13.11 9h-2.285Z"
        />
      </svg>
    ),
  },
  {
    name: "Tailwind CSS",
    logo: (
      <svg viewBox="0 4.8 24 14.4" width="14" height="9" aria-hidden="true">
        <path
          fill="#38bdf8"
          d="M12 4.8q-4.8 0-6 4.8 1.8-2.4 4.2-1.8c.913.228 1.565.89 2.288 1.624C13.666 10.618 15.027 12 18 12q4.8 0 6-4.8-1.8 2.4-4.2 1.8c-.913-.228-1.565-.89-2.288-1.624C16.337 6.182 14.976 4.8 12 4.8M6 12q-4.8 0-6 4.8 1.8-2.4 4.2-1.8c.913.228 1.565.89 2.288 1.624 1.177 1.194 2.538 2.576 5.512 2.576q4.8 0 6-4.8-1.8 2.4-4.2 1.8c-.913-.228-1.565-.89-2.288-1.624C10.337 13.382 8.976 12 6 12"
        />
      </svg>
    ),
  },
];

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
          <div className={styles.stack}>
            <ul
              className={styles.stackLogos}
              aria-label="Next.js, React, Motion and Tailwind CSS"
            >
              {STACK.map(({ name, logo }) => (
                <li key={name} className={styles.stackLogo} title={name}>
                  {logo}
                </li>
              ))}
            </ul>
            <span className={styles.stackText}>
              <span className={styles.stackShort}>
                Engineered with top tech
              </span>
              <span className={styles.stackLong}>
                Built with modern engineering standards
              </span>
            </span>
          </div>
          <h1 id="hero-title" className={styles.title}>
            Interfaces that breathe,{" "}
            <span className={styles.titleDim}>move and feel alive.</span>
          </h1>
          <p className={styles.lede}>
            Octopus UI is a library of beautifully animated front-end
            components. Copy them into your project, tune every curve and
            timing, and ship interfaces that feel alive from the first frame.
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
