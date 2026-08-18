# Lumen — pH & Fertility Tracker

A private, offline-first web app for tracking vaginal pH alongside your menstrual cycle.

**[→ Open the app](https://jason-bourne-512.github.io/lumen-ph-tracker/)**

---

## The idea

A vaginal pH reading, on its own, is close to meaningless.

Most at-home strips ship with a flat rule — *"above 4.5 means something's wrong"* — which is
true during roughly half the cycle and actively misleading during the other half. Menstrual
blood sits near pH 7.4 and drags readings up. Fertile-window cervical mucus is alkaline by
design, because that's what lets sperm survive. A 5.4 on cycle day 24 is worth a
conversation with a clinician; the same 5.4 on cycle day 14 is your body working correctly.

Lumen scores every reading against the cycle day it was taken on, and says which it thinks
you're looking at.

## What it does

- **Phase-aware pH interpretation** — every reading is read in the context of your current
  phase, with the expected range shown alongside it
- **Fertile window forecasting** — ovulation estimated by counting *backwards* from your
  next expected period (the luteal phase is the stable half), with day-by-day conception
  estimates
- **Pattern detection** — three consecutive elevated readings outside your period and
  fertile window raises a flag, since that's a common early marker of bacterial vaginosis
- **Personal baseline** — the median of your follicular-phase readings, so "normal" means
  normal *for you*
- **Learning library** — the reference material behind every number the app shows you
- **Clinician summary** — a printable one-page overview of cycles, readings and symptoms
- **Works offline** — installable to a phone home screen, fully functional with no connection

## Privacy

There is no backend. There is no account, no analytics, no telemetry, and no network request
of any kind after the page loads.

Everything lives in your browser's `localStorage` on the device you're using. That has real
tradeoffs, stated plainly:

- Clearing site data, or "clear cookies and site data" in your browser, erases everything
- Data doesn't sync between your phone and laptop — they're separate installs
- Private/incognito windows may block storage entirely (the app tells you if this happens)

Export a backup from **You → Export backup** to move data between devices or keep a copy.
The export is a plain JSON file that stays wherever you put it.

## Running it locally

No build step, no dependencies. It's static files.

```bash
git clone https://github.com/jason-bourne-512/lumen-ph-tracker.git
cd lumen-ph-tracker
npm run serve          # or: python3 -m http.server 8080
# open http://localhost:8080
```

ES modules need a real HTTP origin — opening `index.html` via `file://` won't work.

### Tests

The cycle and pH logic is pure and lives in `js/cycle.js`, separated from all DOM code so it
can be tested directly. No test framework, just the Node built-in runner:

```bash
npm test
```

Covers timezone-safe date handling (including a DST boundary), cycle-length averaging with
junk-data rejection, phase boundaries, the six-day fertile window, the peak-fertility day,
and phase-dependent pH interpretation.

## How it's built

```
index.html                 markup for all five screens + onboarding
css/app.css                one stylesheet, no framework
js/cycle.js                pure cycle + pH math — no DOM, no storage
js/store.js                localStorage persistence, schema versioning, export/import
js/chart.js                hand-rolled SVG line chart
js/app.js                  rendering and event wiring
sw.js                      service worker, cache-first app shell
manifest.webmanifest       PWA manifest
test/cycle.test.js         unit tests for the cycle engine
```

Vanilla ES modules, no dependencies, no build. The whole app is around 60 kB uncompressed.
That's a deliberate choice: a health tool people rely on shouldn't rot because a transitive
dependency broke, and a static app with no network calls is much easier to reason about
when the data is this sensitive.

## Deployment

Any static host. For GitHub Pages: **Settings → Pages → Source: Deploy from a branch →
`main` / root**. The included workflow at `.github/workflows/pages.yml` does this
automatically on push.

All asset paths are relative, so it works from a repository subpath without configuration.

## The numbers, and where they come from

Reference ranges reflect standard clinical teaching for reproductive-age adults:

| Phase | Typical pH | Why |
|---|---|---|
| Menstrual | elevated | blood is near-neutral (≈7.4) |
| Follicular | 3.8 – 4.5 | lactobacilli produce lactic acid |
| Fertile / ovulatory | rises | alkaline cervical mucus (≈7) |
| Luteal | 4.0 – 4.5 | returns to acidic baseline |

Day-specific conception estimates (peak the day *before* ovulation, ~30%, versus ~22% on
ovulation day) come from the published prospective fertility literature. They're estimates
of a population average, not a prediction about you.

## Limitations — please read

- **Not a medical device.** It can't diagnose anything. Elevated pH is a screening signal,
  not a result.
- **Not contraception.** Predicted fertile windows are estimates from historical averages.
  Ovulation shifts with stress, illness, travel and disrupted sleep. Calendar-based methods
  have high real-world failure rates. Don't use this as your method.
- **Predictions need history.** With one logged period everything is extrapolated from your
  stated averages. Accuracy improves after two or three cycles.
- **Irregular cycles break prediction.** If your cycles vary by 8+ days the app says so, and
  you should treat every forecast as very rough.
- **Test strips are not lab measurements.** Recent sex, lubricant, douching, antibiotics and
  menstrual blood all shift readings. Tag them when you log.

If you have symptoms — unusual discharge, odour, itching, burning, pelvic pain, bleeding
between periods, or anything at all during pregnancy — talk to a clinician rather than an app.

## License

MIT — see [LICENSE](LICENSE).
