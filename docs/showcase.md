# SHIFT web showcase

The public site has one route and three client-side scenes. Onboarding completion
and the locale are stored locally in the browser; if storage is unavailable,
onboarding can recur on the next visit.

There is no checked-in Windows installer or published GitHub release. Download controls remain disabled until `NEXT_PUBLIC_SHIFT_WINDOWS_DOWNLOAD_URL` is
set to a real HTTPS installer. Set `NEXT_PUBLIC_SHIFT_WINDOWS_VERSION` and
`NEXT_PUBLIC_SHIFT_WINDOWS_SIZE` to verified release metadata; unknown values are
shown as pending. Desktop Tauri sources
remain separate from the web routes. `npm run build:desktop` stages the desktop UI
from `desktop-src/` and exports it into `out/`; Windows packaging and its behaviour
still require Windows verification. The staged development tree is refreshed when
`node scripts/desktop-dev.mjs`/the Tauri development command starts and should be restarted
after source changes.

## Tests

`npx playwright test` runs the current showcase and shared configuration/hardware
regressions in desktop and touch projects. The historical E2E specifications for
removed routes and the old onboarding are retained for reference only; they are
not compatible with this site. `npm run test:legacy` runs those historical tests
with a separate configuration and is not expected to pass against the showcase.
