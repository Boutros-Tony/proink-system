"use client";

/** ProInk 3-dot symbol mark from public/brand/Proink-symbol.png. Spins smoothly when used as a chat/loading indicator. */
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
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full ${
        onAccent ? "bg-white/95 p-[1.5px]" : "dark:bg-white/92 dark:p-[2px]"
      } ${className}`}
      style={{ width: size, height: size }}
      aria-hidden={label ? undefined : true}
      aria-label={label}
      role={label ? "status" : undefined}
    >
      {/* Static brand asset served from /public/brand/Proink-symbol.png */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/brand/Proink-symbol.png"
        alt=""
        width={size}
        height={size}
        draggable={false}
        className={`h-full w-full object-contain select-none ${spinning ? "animate-brand-spin will-change-transform" : ""}`}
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
