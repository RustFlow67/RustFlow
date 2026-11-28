import type { SVGProps } from "react";

export const SHIFT_LOGO_PATH = "M6 27 17 13h8L14 27H6Zm11 0 11-14h6L23 27h-6Z";

export const SHIFT_LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><path fill="white" d="${SHIFT_LOGO_PATH}"/></svg>`;

export default function ShiftLogo(props: SVGProps<SVGSVGElement>) {
  return <svg viewBox="0 0 40 40" fill="none" aria-hidden="true" {...props}>
    <path d={SHIFT_LOGO_PATH} fill="currentColor" />
  </svg>;
}
