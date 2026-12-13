"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import styles from "@/app/components/navbar/navbar.module.css";
import { sound } from "@/app/components/sound/soundEngine";

type MenuId = "products" | "more" | "mobile";

interface ProductLink {
  name: string;
  hint: string;
  href: string;
  isNew?: boolean;
}

// Placeholder destinations: swap in your real routes.
const PRODUCTS: ProductLink[] = [
  { name: "Library", hint: "Animated React components", href: "#library" },
  { name: "Playground", hint: "Tune easing, timing and springs live", href: "#playground", isNew: true },
  { name: "Blocks", hint: "Full sections built from components", href: "#blocks" },
  { name: "Templates", hint: "Landing pages ready to ship", href: "#templates" },
];

const LINKS = [
  { label: "Community", href: "#community", isNew: true },
  { label: "Docs", href: "#docs" },
  { label: "Pricing", href: "#pricing" },
];

/** "⌘ K" on Apple platforms, "Ctrl K" elsewhere (and on the server). */
function useShortcutLabel(): string {
  return useSyncExternalStore(
    () => () => {},
    () => (/Mac|iPhone|iPad/.test(navigator.platform) ? "⌘ K" : "Ctrl K"),
    () => "Ctrl K",
  );
}

export default function Navbar() {
  const [open, setOpen] = useState<MenuId | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const hoveredRef = useRef<Element | null>(null);
  const shortcut = useShortcutLabel();
  const soundOn = useSyncExternalStore(sound.subscribe, sound.isEnabled, () => true);

  // Audio can only start after a gesture: the first click, tap or key press
  // anywhere unlocks it and plays the entry sound.
  useEffect(() => sound.installUnlock(), []);

  // One soft tick each time the mouse moves onto a different control,
  // including items inside the open dropdowns.
  const onPointerOver = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    const target = (e.target as Element).closest("a, button");
    if (target === hoveredRef.current) return;
    hoveredRef.current = target;
    if (target) sound.tick();
  };

  const toggle = (id: MenuId) => setOpen((cur) => (cur === id ? null : id));

  // Close on outside click and on Escape (returning focus to the trigger).
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!navRef.current?.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      navRef.current
        ?.querySelector<HTMLElement>(`[data-trigger="${open}"]`)
        ?.focus();
      setOpen(null);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const close = () => setOpen(null);

  return (
    <header
      ref={navRef}
      className={styles.nav}
      onPointerOver={onPointerOver}
      onPointerLeave={() => (hoveredRef.current = null)}
    >
      <div className={styles.inner}>
        <div className={styles.left}>
          <Link className={styles.brand} href="/" aria-label="Octopus UI home">
            <BrandMark />
            <span className={styles.brandWord}>
              Octopus<span className={styles.brandDim}>.ui</span>
            </span>
          </Link>

          <nav className={styles.menu} aria-label="Main">
            <div className={styles.anchor}>
              <button
                type="button"
                className={styles.pill}
                data-trigger="products"
                aria-haspopup="menu"
                aria-expanded={open === "products"}
                onClick={() => toggle("products")}
              >
                Products
                <ChevronDown />
              </button>
              <div
                className={`${styles.dropdown} ${styles.fromLeft}`}
                data-open={open === "products"}
                role="menu"
                style={{ width: 260 }}
              >
                {PRODUCTS.map((p) => (
                  <ProductItem key={p.name} product={p} onSelect={close} />
                ))}
              </div>
            </div>

            {LINKS.map((l) => (
              <a key={l.label} className={styles.pill} href={l.href}>
                {l.label}
                {l.isNew && <span className={styles.badge}>New</span>}
              </a>
            ))}
          </nav>
        </div>

        <div className={styles.right}>
          <button type="button" className={styles.search} aria-label="Search">
            <SearchIcon />
            <span className={styles.searchLabel}>Search</span>
            <span className={styles.kbd}>{shortcut}</span>
          </button>

          <button
            type="button"
            className={styles.iconBtn}
            aria-label={soundOn ? "Mute sounds" : "Turn sounds on"}
            aria-pressed={soundOn}
            onClick={() => sound.setEnabled(!soundOn)}
          >
            <SpeakerIcon on={soundOn} />
          </button>

          <a className={styles.pro} href="#pro">
            <span className={styles.proWord}>Get&nbsp;</span>Pro
          </a>

          <div className={`${styles.anchor} ${styles.more}`}>
            <button
              type="button"
              className={styles.iconBtn}
              data-trigger="more"
              aria-label="More"
              aria-haspopup="menu"
              aria-expanded={open === "more"}
              onClick={() => toggle("more")}
            >
              <DotsIcon />
            </button>
            <div
              className={`${styles.dropdown} ${styles.fromRight}`}
              data-open={open === "more"}
              role="menu"
              style={{ width: 240 }}
            >
              <a className={styles.item} href="#signup" role="menuitem" onClick={close}>
                Join for free
              </a>
              <a className={styles.item} href="#signin" role="menuitem" onClick={close}>
                Sign in
              </a>
              <div className={styles.divider} role="separator" />
              <a className={styles.item} href="#changelog" role="menuitem" onClick={close}>
                Changelog
                <span className={styles.itemTrail}>v1.0</span>
              </a>
              <a className={styles.item} href="#support" role="menuitem" onClick={close}>
                Support
              </a>
            </div>
          </div>

          {/* Phones: everything collapses into one menu. */}
          <div className={`${styles.anchor} ${styles.burger}`}>
            <button
              type="button"
              className={styles.iconBtn}
              data-trigger="mobile"
              aria-label="Menu"
              aria-haspopup="menu"
              aria-expanded={open === "mobile"}
              onClick={() => toggle("mobile")}
            >
              <BurgerIcon open={open === "mobile"} />
            </button>
            <div
              className={`${styles.dropdown} ${styles.fromRight}`}
              data-open={open === "mobile"}
              role="menu"
              style={{ width: "min(300px, calc(100vw - 32px))" }}
            >
              {PRODUCTS.map((p) => (
                <ProductItem key={p.name} product={p} onSelect={close} />
              ))}
              <div className={styles.divider} role="separator" />
              {LINKS.map((l) => (
                <a key={l.label} className={styles.item} href={l.href} role="menuitem" onClick={close}>
                  {l.label}
                  {l.isNew && <span className={styles.badge}>New</span>}
                </a>
              ))}
              <div className={styles.divider} role="separator" />
              <a className={styles.item} href="#signin" role="menuitem" onClick={close}>
                Sign in
              </a>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}

function ProductItem({
  product,
  onSelect,
}: {
  product: ProductLink;
  onSelect: () => void;
}) {
  return (
    <a
      className={`${styles.item} ${styles.rich}`}
      href={product.href}
      role="menuitem"
      onClick={onSelect}
    >
      <span className={styles.itemName}>
        {product.name}
        {product.isNew && <span className={styles.badge}>New</span>}
      </span>
      <span className={styles.itemHint}>{product.hint}</span>
    </a>
  );
}

/** Small line-art octopus that draws itself in on load. */
function BrandMark() {
  const common = {
    pathLength: 1,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
  };
  return (
    <span className={styles.brandMark} aria-hidden="true">
      <svg viewBox="0 0 24 24" width="22" height="22">
        <path {...common} d="M5.5 12a6.5 6.5 0 0 1 13 0" />
        <path {...common} d="M6.5 12c0 3.5-2.2 4.6-3.5 7.5" />
        <path {...common} d="M10 12.5c0 3.8-.8 5.8-2 8.5" />
        <path {...common} d="M14 12.5c0 3.8.8 5.8 2 8.5" />
        <path {...common} d="M17.5 12c0 3.5 2.2 4.6 3.5 7.5" />
        <circle {...common} cx="12" cy="9" r="1.2" />
      </svg>
    </span>
  );
}

function ChevronDown() {
  return (
    <svg className={styles.chevron} viewBox="0 0 12 12" aria-hidden="true">
      <path d="M3 4.5 6 7.5 9 4.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="7" cy="7" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** Speaker whose sound waves fade out when muted. */
function SpeakerIcon({ on }: { on: boolean }) {
  const wave = (delay: number) => ({
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.4,
    strokeLinecap: "round" as const,
    style: {
      opacity: on ? 1 : 0,
      transform: on ? "none" : "translateX(-2px)",
      transition: `opacity 200ms ${delay}ms, transform 300ms cubic-bezier(0.22, 1, 0.36, 1) ${delay}ms`,
    },
  });
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M2.5 6h2l3-2.5v9L4.5 10h-2z" fill="currentColor" />
      <path {...wave(0)} d="M10 6.2a2.6 2.6 0 0 1 0 3.6" />
      <path {...wave(60)} d="M11.8 4.6a5 5 0 0 1 0 6.8" />
      <path
        d="m10.5 6 3 4m0-4-3 4"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        style={{ opacity: on ? 0 : 0.8, transition: "opacity 200ms" }}
      />
    </svg>
  );
}

function DotsIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="3.5" r="1.25" fill="currentColor" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" />
      <circle cx="8" cy="12.5" r="1.25" fill="currentColor" />
    </svg>
  );
}

/** Two lines that rotate into an X while the mobile menu is open. */
function BurgerIcon({ open }: { open: boolean }) {
  const line = {
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    style: {
      transformOrigin: "8px 8px",
      transition: "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)",
    },
  };
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path
        {...line}
        d="M3 5.5h10"
        style={{ ...line.style, transform: open ? "translateY(2.5px) rotate(45deg)" : "none" }}
      />
      <path
        {...line}
        d="M3 10.5h10"
        style={{ ...line.style, transform: open ? "translateY(-2.5px) rotate(-45deg)" : "none" }}
      />
    </svg>
  );
}
