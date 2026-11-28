"use client";

import { SHIFT_LOGO_SVG } from "@/components/ShiftLogo";
import { GlassIconReveal } from "./liquid-glass-logo-reveal";

/** Standalone example; the onboarding uses the same mark with a smaller layout. */
export function GlassRevealShiftDemo() {
  return <GlassIconReveal logo={SHIFT_LOGO_SVG} label="SHIFT" look="dark" background="#000000" iconPlate={false} loop={false} className="h-svh min-h-[420px] w-full" />;
}

export default GlassRevealShiftDemo;
