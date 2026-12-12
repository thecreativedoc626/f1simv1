# F1 Cockpit — 2026 Onboard Simulator

A browser-based Formula 1 cockpit simulator: 3D cockpit with a fully working steering wheel
(buttons, rotaries, paddles, shift lights, live dash), 2026-spec car physics (8-speed gearbox,
ERS / Overtake mode, active aero, brake bias, diff, tyre temps & wear), synthesised V6 turbo-hybrid
sound, 11 teams, and keyboard / gamepad / touchscreen controls.

Fan-made, for personal use only. Not affiliated with Formula 1 or any team.

## Play on iPad (GitHub Pages)

1. Create a new repository on GitHub and upload **all** files and folders from this project
   (including the hidden `.github` folder).
2. In the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Open the **Actions** tab and wait for “Deploy to GitHub Pages” to finish (about 1 minute).
   (If it ran before Pages was enabled, click it and choose **Re-run all jobs**.)
4. Open `https://<your-username>.github.io/<repo-name>/` in Safari on the iPad.
5. Tap **Share → Add to Home Screen**, then launch **F1 Cockpit** from the Home Screen —
   it runs full-screen in landscape like an app.

iPad tips
- Turn **off Silent Mode** (or raise the volume) — iPadOS mutes web audio in silent mode.
- Default graphics on iPad is *Medium*; try *High* in Settings on M-series iPads.
- Tilt steering: Settings → Touchscreen → *Tilt steering*, then allow motion access.
- Controllers: Xbox-layout Bluetooth pads work through Safari's Gamepad support.
  Use Controls → Rebind if any button doesn't match.

## Controls

| | Keyboard | Controller (Xbox / EvoFox One S layout) | Touch |
|---|---|---|---|
| Throttle / Brake | W / S | RT / LT | Right-hand pedals |
| Steer | A / D | Left stick | Drag on left side (or tilt) |
| Upshift / Downshift | E / Q | RB / LB | + / − paddles |
| Overtake | Space | A | OT |
| Active aero (X-mode) | F | X | AERO |
| Pit limiter | L | B | PL |
| Team radio | R | Y | tap RADIO on wheel |
| Rotary select / adjust | [ ] and = − | D-pad ◀▶ / ▲▼ | tap rotaries on wheel |
| Brake bias / Diff / Strat / Recharge | 1-2 / 3-4 / 5-6 / 7-8 | | |
| Dash page | Tab | View | tap PAGE |
| Neutral | N | L3 | tap N |
| Recover car | Backspace | R3 | on-screen prompt |
| Pause | Esc | Menu | ‖ |

Every button and rotary on the 3D steering wheel can also be clicked / tapped.

## Develop

```bash
npm install
npm run dev      # local dev server
npm run build    # single-file build in dist/
```

Built with Vite, TypeScript and three.js. All textures and sounds are generated in code —
the only binary assets are the Formula1 fonts in `src/` and the app icons in `public/icons/`.
