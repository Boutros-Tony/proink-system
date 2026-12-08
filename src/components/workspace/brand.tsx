"use client";

/** ProInk 3-dot symbol mark (official vector from public/brand/logo.svg, centered on its rotational axis). */
export function BrandMark({
  size = 18,
  spinning = false,
  onAccent = false,
  label,
  className = "",
}: {
  size?: number;
  spinning?: boolean;
  onAccent?: boolean;
  label?: string;
  className?: string;
}) {
  // Compensate for the symmetric circular rotation canvas so the 3-dot mark keeps its full visual size.
  const boxSize = Math.round(size * 1.14);
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${
        onAccent ? "bg-white/95 p-[1.5px]" : "dark:bg-white/92 dark:p-[1.5px]"
      } ${className}`}
      style={{ width: boxSize, height: boxSize }}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "status" : undefined}
    >
      {/* Static vector brand mark served from /public/brand/Proink-symbol.svg */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/Proink-symbol.svg"
        alt=""
        width={boxSize}
        height={boxSize}
        draggable={false}
        className={`h-full w-full origin-center object-contain select-none ${spinning ? "animate-brand-spin will-change-transform" : ""}`}
      />
    </span>
  );
}

/** ProInk horizontal lockup: full company SVG in light mode, high-contrast mark + wordmark in dark mode. */
export function BrandLogo({ height = 24, className = "" }: { height?: number; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 select-none ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/logo.svg"
        alt="ProInk"
        draggable={false}
        style={{ height }}
        className="w-auto object-contain dark:hidden"
      />
      <span className="hidden items-center gap-2 dark:inline-flex">
        <BrandMark size={Math.round(height * 0.92)} />
        <span className="text-[14px] font-semibold tracking-tight text-ink">ProInk</span>
      </span>
    </span>
  );
}
