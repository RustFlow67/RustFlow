# Build the offline SHIFT Windows installer

## Build machine

- Windows x64 (Windows 10/11 recommended)
- Node.js version required by the repository's Next.js/Electron dependencies
- .NET 8 SDK and access to the configured NuGet feed during the sidecar build
- Internet access during `npm ci` for the Electron runtime and package restore; the installed app itself serves its UI from local packaged files

## Build

From the repository root:

```powershell
npm ci
# Optional, reviewed redistributables/media before packaging:
# assets/bin/PresentMon.exe
# assets/previews/combat.mp4, balance.mp4, quality.mp4, potato.mp4
npm run dist:electron:win
```

The script first publishes a self-contained x64 C# host to `electron/sidecar/publish/`, then statically exports `/`, `/benchmark`, `/presets`, `/tweaker`, and `/drivers`, compiles the Electron main/preload host, and runs electron-builder for NSIS x64. The installer is written to `release-electron/SHIFT-Setup-<version>-x64.exe`.

The app bundles Electron's Chromium/Node runtime; it does not use system WebView2. The frontend, fonts, and route chunks are local. PresentMon and comparison videos are optional: copy reviewed, licensed assets into the paths above to package them. Sensor readings and vendor color controls depend on the target PC's hardware and installed drivers. A missing PresentMon/video/unsupported display API is reported as unavailable; gamma fallback is explicitly approximate, not Digital Vibrance.

Installer size depends on Electron, the self-contained .NET publish, media, and compression. The build does not add padding to force a size threshold. An offline user machine does not need Node.js, .NET, WebView2, or a web service after installation.

## Safety scope

Built-in telemetry, Game Mode, and HAGS changes write a scoped `.reg` before-image before applying; power-plan changes also save the original scheme ID and export the PowerSchemes registry tree. Winsock reset exports the two Winsock registry trees before requesting elevation. Arbitrary optional action files remain a separately confirmed path and are not covered by SHIFT's automatic per-value rollback. Those exports do not guarantee restoration of third-party network providers; SHIFT does not auto-import a user-writable `.reg` with elevation, so Winsock registry exports are left for manual inspection/recovery. Power-plan rollback activates the saved scheme GUID; its registry export is retained as a manual before-image. Tweak application never reads or writes RustClient process memory and does not inject DLLs.
