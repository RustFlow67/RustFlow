# Desktop redesign: stage 1 in progress

The native shell is being restyled. Browser access to all desktop routes is denied; the live panel obtains its values via Tauri commands. The ping is a TCP connect to 1.1.1.1:443, not ICMP or the game server. The Three.js background uses local resources only and stops scheduling animation frames when hidden, unfocused, minimized, or while the backend reports RustClient.exe running. An unknown game status also keeps it paused.

The old one-click operation is intentionally not exposed in the new UI: it does not yet check all preset keys against the actual client.cfg as required by the new specification. The overlay is not implemented; the UI says so instead of presenting dummy controls. Existing snapshots remain available in Settings. Driver and other earlier screens remain in the source but are not exposed by the new navigation; they require review against the new safety and rollback requirements.

Do not advance to later stages until this stage is built and `npm run tauri dev` has been run as a native Tauri application. A static browser build or a mocked browser test is not a substitute. Validate live telemetry, the 3D scene, event delivery, focus/minimize/game pause and restore on a real Windows 10/11 machine. The current Linux sandbox has no Cargo, Windows or graphical desktop; native runtime validation has not been performed here.
