import { Network, SquareTerminal } from 'lucide-react';
import { siClaude, type SimpleIcon } from 'simple-icons';
import antigravityIcon from '@lobehub/icons-static-svg/icons/antigravity-color.svg';
import codexIcon from '@lobehub/icons-static-svg/icons/codex-color.svg';
import { ENGINE, type Engine } from '@/lib/api';
import { cn } from '@/lib/utils';

/** Brand marks: simple-icons (CC0) where it has one; it dropped OpenAI's, so Codex and Antigravity come from lobe-icons (MIT). */
const BRAND: Partial<Record<Engine, SimpleIcon>> = {
  [ENGINE.claude]: siClaude,
};
const BRAND_IMAGE: Partial<Record<Engine, string>> = {
  [ENGINE.codex]: codexIcon,
  [ENGINE.antigravity]: antigravityIcon,
};

export function ProviderIcon({ engine, className }: { engine: Engine; className?: string }) {
  const image = BRAND_IMAGE[engine];
  // Colored marks keep their own gradients, so they render as images instead of a themed path.
  if (image) return <img src={image} alt="" aria-hidden className={cn('size-4 shrink-0', className)} />;
  const brand = BRAND[engine];
  if (!brand) {
    const Glyph = engine === ENGINE.openrouter ? Network : SquareTerminal;
    return <Glyph aria-hidden className={cn('size-4 shrink-0', className)} />;
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn('size-4 shrink-0', className)}>
      {/* The brand color comes with the icon data from the package, not from the theme. */}
      <path d={brand.path} style={{ fill: `#${brand.hex}` }} />
    </svg>
  );
}
