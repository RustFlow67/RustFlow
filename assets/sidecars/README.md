# Optional Windows sidecars

The C# host is built to `electron/sidecar/publish/shift-hardware-host.exe`; PresentMon is loaded from `assets/bin/PresentMon.exe`. Neither binary is checked into the repository by default. See `electron/sidecar/README.md` and `assets/bin/README.md` for build/licensing instructions. If either is absent, the relevant feature reports unavailable rather than fabricating readings.

Only package binaries from their official upstream release/build, verify publisher/signature and license, and document their exact versions in the release manifest.
