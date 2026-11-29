"use client";
import DesktopDrivers from '@/components/DesktopDrivers';

/** Standalone desktop route, separate from the public web site's route tree. */
export default function DriversPage() {
  return <section className="desktop-section">
    <p className="desktop-kicker">04 / DRIVERS</p>
    <h2>Графика и драйверы<span>.</span></h2>
    <DesktopDrivers native />
  </section>;
}
