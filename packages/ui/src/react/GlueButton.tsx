"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import { HotkeyLabel } from "./HotkeyLabel";

/** One row of a glue button's drop-down (see `menu`). */
export interface GlueMenuItem {
  href: string;
  label: string;
  /** A second, smaller line under the row's caption. */
  sub?: ReactNode;
  external?: boolean;
}

interface Props {
  href?: string;
  label: string;
  /** Pressing this letter anywhere on the page clicks the button (see Hotkeys.tsx). */
  hotkey?: string;
  /** The grey-rimmed variant (GlueScreen-Button1-BorderedBackdropBorder). */
  bordered?: boolean;
  size?: "md" | "lg";
  disabled?: boolean;
  /** A second, smaller line under the caption. */
  sub?: ReactNode;
  /** Raised as a tooltip slab on hover and focus. */
  tooltip?: { title: string; body: ReactNode };
  icon?: ReactNode;
  external?: boolean;
  /** Alternatives to the button's own link. Puts a small chevron in the button's right end (down
   *  while closed, up while open) that drops this list under the button. */
  menu?: ReadonlyArray<GlueMenuItem>;
  /** The chevron's accessible name. */
  menuLabel?: string;
}

export function GlueButton({ href, label, hotkey, bordered, size = "md", disabled, sub, tooltip, icon, external, menu, menuLabel }: Props) {
  const hasMenu = !disabled && !!menu && menu.length > 0;
  const cls = ["ow3-glue-btn", `ow3-glue-btn--${size}`, bordered && "ow3-glue-btn--bordered", hasMenu && "ow3-glue-btn--has-menu", disabled && "is-disabled"]
    .filter(Boolean)
    .join(" ");
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  // A drop-down closes the way a glue pulldown does: a click anywhere else, or Escape.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const inner = (
    <>
      <span className="ow3-glue-btn__glow" aria-hidden />
      <span className="ow3-glue-btn__text">
        {icon && <span className="ow3-glue-btn__icon">{icon}</span>}
        <span className="ow3-glue-btn__caption">
          <span className="ow3-glue-btn__label">
            <HotkeyLabel text={label} hotkey={disabled ? undefined : hotkey} />
          </span>
          {sub && <span className="ow3-glue-btn__sub">{sub}</span>}
        </span>
      </span>
    </>
  );
  const tip = tooltip && (
    <span className="ow3-tooltip" role="tooltip">
      <span className="ow3-tooltip__title">{tooltip.title}</span>
      <span className="ow3-tooltip__body">{tooltip.body}</span>
    </span>
  );
  const wrapCls = ["ow3-glue-btn-wrap", hasMenu && "ow3-glue-btn-wrap--split", open && "is-open"].filter(Boolean).join(" ");
  return (
    <span className={wrapCls} ref={wrapRef}>
      {disabled || !href ? (
        <button type="button" className={cls} aria-disabled={disabled || undefined} tabIndex={0}>
          {inner}
        </button>
      ) : (
        <a
          className={cls}
          href={href}
          data-hotkey={hotkey?.toLowerCase()}
          {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        >
          {inner}
        </a>
      )}
      {hasMenu && (
        <button
          type="button"
          ref={toggleRef}
          className="ow3-glue-btn__menu-toggle"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={menuId}
          aria-label={menuLabel ?? `More ${label} downloads`}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? <ChevronUp aria-hidden /> : <ChevronDown aria-hidden />}
        </button>
      )}
      {tip}
      {hasMenu && (
        <span className="ow3-menu" role="menu" id={menuId} hidden={!open}>
          {menu.map((m) => (
            <a
              key={m.href}
              role="menuitem"
              className="ow3-menu__item"
              href={m.href}
              onClick={() => setOpen(false)}
              {...(m.external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
            >
              <span className="ow3-menu__label">{m.label}</span>
              {m.sub && <span className="ow3-menu__sub">{m.sub}</span>}
            </a>
          ))}
        </span>
      )}
    </span>
  );
}
