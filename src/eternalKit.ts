// Eternal's plugin kit (Core 3.5.1+, Core's docs/eternal/PLUGIN-KIT.md): window.__eternalKit, version 1, published by
// Core's Big Picture plugin. Awesome Mix reads it when it is there and keeps its own look when it is not (Mix without
// Core, an older Core, a failed kit). Only version 1 members are used, each behind kit.has(), and every call is wrapped:
// the kit answers "" or false instead of throwing, and so does this module.

export type EternalKitV1 = {
  version: 1;
  colors: { crimson: string; focusPlate: string; text: string; secondary: string; hint: string; background: string };
  css: string;
  focusCss: (kind: "row" | "under" | "tile") => string;
  toast: (options: { title?: string; body: string; kind?: "core" | "info" | "attention"; durationMs?: number }, sender?: string) => boolean;
  has: (feature: string) => boolean;
  components: Record<string, unknown>;
};

export const KIT_SENDER = "Awesome Mix";

/** Core's kit when version 1 is published on this window (or the one given), else null. */
export function eternalKit(win: unknown = typeof window !== "undefined" ? window : undefined): EternalKitV1 | null {
  try {
    const kit = (win as { __eternalKit?: Partial<EternalKitV1> } | undefined)?.__eternalKit;
    if (!kit || kit.version !== 1 || typeof kit.has !== "function") return null;
    return kit as EternalKitV1;
  } catch {
    return null;
  }
}

/**
 * Core's focus for *selectors* as one CSS rule (the kit's `focusCss(kind)` declarations under `:is(.gpfocus,
 * :focus-visible)`), or "" when the kit is absent or answers nothing: the caller then keeps its own rule.
 */
export function kitFocusRule(selectors: string[], kind: "row" | "under" | "tile", kit: EternalKitV1 | null = eternalKit()): string {
  try {
    const declarations = kit && typeof kit.focusCss === "function" ? String(kit.focusCss(kind) ?? "").trim() : "";
    if (!declarations || /[{}<]/.test(declarations)) return "";
    const list = selectors.filter(Boolean).map((sel) => `${sel}:is(.gpfocus,:focus-visible)`);
    return list.length ? `${list.join(",")}{${declarations}}` : "";
  } catch {
    return "";
  }
}

/** A toast through Core's toaster (Core's mark on it) when the kit offers toasts; false when it does not. */
export function kitToast(body: string, title?: string, kit: EternalKitV1 | null = eternalKit()): boolean {
  try {
    return !!kit && kit.has("toast") && kit.toast({ title, body, kind: "core" }, KIT_SENDER) === true;
  } catch {
    return false;
  }
}
