# Optional telemetry, color and FPS sidecars

## LibreHardwareMonitor sidecar

On a Windows build machine with the .NET 8 SDK and NuGet access, run `npm run build:electron:sidecar` from the repository root. This publishes the self-contained x64 executable to `electron/sidecar/publish/shift-hardware-host.exe`; generated binaries are git-ignored and no binary is included by default. NvAPIWrapper.Net and LibreHardwareMonitorLib are restored from NuGet during this build.

The sidecar exposes real LibreHardwareMonitor sensor readings plus Windows `GlobalMemoryStatusEx` RAM totals over newline-delimited JSON on stdin/stdout. Color control first attempts NVIDIA Digital Vibrance using NvAPIWrapper.Net, then AMD display saturation using the public ADL color APIs through `atiadlxx.dll`; unsupported adapters fall back to a `GetDeviceGammaRamp` **approximation**, clearly marked as not true saturation. Original per-display vendor levels and the gamma LUT are persisted under app user data before changes and restored when Rust exits or the app quits. Hardware/driver support varies; test on each supported GPU/display configuration before release.

LibreHardwareMonitor may require elevation for some sensor classes and some boards expose no readings. Null readings remain null. Do not prompt for administrator rights merely to show the dashboard.

## PresentMon

Download a pinned, official Windows x64 PresentMon CLI release/build, verify its signature and license, and place the executable as `assets/bin/PresentMon.exe` before packaging. The adapter captures a short ETW interval for `RustClient.exe` and derives FPS and 1% low from frame-time CSV rows. It does not inspect process memory. ETW restrictions, unsupported versions, game state, or EAC policy may prevent capture; the app returns a diagnostic instead of a synthetic FPS.

Do not commit upstream binaries without reviewing their licenses. Include version, source URL, SHA-256 and license notices in each release.
