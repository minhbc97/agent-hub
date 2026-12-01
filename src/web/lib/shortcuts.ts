/** Time window (ms) to press the second key of a two-key `G + <key>` navigation chord. */
export const CHORD_TIMEOUT_MS = 1000;

export const GO_TARGET = {
  h: 'home',
  i: 'inbox',
  n: 'needs',
  t: 'tasks',
  w: 'workflows',
  a: 'agents',
  s: 'settings',
} as const;
export type GoKey = keyof typeof GO_TARGET;
export type GoTarget = (typeof GO_TARGET)[GoKey];

export function isGoKey(key: string): key is GoKey {
  return key in GO_TARGET;
}

/** True while focus is inside an input, textarea, select, or contentEditable element. */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/** Cycles to the previous/next channel in the inbox list, wrapping around at the ends. */
export function stepChannel(channels: readonly string[], current: string, delta: -1 | 1): string | null {
  if (!channels.length) return null;
  const idx = channels.indexOf(current);
  if (idx === -1) return channels[0]!;
  return channels[(idx + delta + channels.length) % channels.length]!;
}

/** Focuses the active chat Composer textarea on the current page, if present. */
export function focusComposer(): boolean {
  const el = document.querySelector<HTMLTextAreaElement>('[data-composer-input="true"]');
  if (!el) return false;
  el.focus();
  el.setSelectionRange(el.value.length, el.value.length);
  return true;
}

export function modKeyLabel(): string {
  return typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform) ? '⌘' : 'Ctrl';
}
