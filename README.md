# BLACKSITE // AEGIS

A tiny-scope, AAA-looking photoreal first-person shooter — one small level,
extremely detailed visuals, zero low-poly look. Built with **Three.js /
WebGL2 in the browser, no build step**. Runs from a single `index.html`.

**BLACKSITE // AEGIS** — Sub-Level 3 tactical engagement sim.
One ~20×34 m level: entry corridor → server vault → control bay.
Wave 1 → Wave 2 → EXTRACTION.

> **Note:** this is an autonomous agent build (user explicitly rejected human
> intervention). Artifacts below the gameplay loop (3D model generation via
> text-to-image-to-3D) were scoped out because the Hugging Face sandbox
> requires paid credits; geometry is entirely procedural/CSG instead.

![menu](https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/industrial_sunset_02_puresky.jpg)

## Stack

- **Three.js r170** (MIT) — WebGL2 renderer, post-processing, PBR materials
- **Poly Haven** (CC0) — photogrammetry PBR texture sets + HDRI image-based lighting
- **Web Audio API** — fully procedural synthesis, zero audio files
- Hosted assets via jsDelivr / Poly Haven CDN (CORS-enabled)

## Controls

| Input | Action |
|-------|--------|
| **WASD** | Move |
| **SHIFT** | Sprint |
| **CTRL** | Crouch |
| **SPACE** | Jump |
| **LMB** | Fire (MK7 carbine, ~11 rps, hitscan) |
| **RMB** | Aim down sights (DOF focus pull) |
| **R** | Reload |
| **F** | Flashlight |
| **1–3** | Rendering quality (LOW / MEDIUM / HIGH / ULTRA = 0–3) |
| **ESC** | Pause / release pointer |

## Gameplay

- 6 hostile security drones with a state-machine AI (idle patrol → alert → engage → stagger → dead)
- Hitscan combat with headshots (×2 damage), tracer rounds, bullet decals, ejected casings, muzzle flash
- Full HUD: vitals, armor, ammo reserve, wave / hostiles remaining, objective, killfeed, damage vignette
- Wave 1 (4 drones) → Wave 2 (4 drones incl. heavy unit) → EXTRACTION: reach the control-bay exfil door

## Credits

See **CREDITS.md** for full asset attribution (Poly Haven CC0 texture/HDRI IDs,
Three.js MIT, FLUX.1-Krea + Z-Image generated signage, procedural audio).

## Run locally

No build step — serve the folder over HTTP:

```bash
python3 -m http.server 8080
# open http://localhost:8080
# click DEPLOY to lock the pointer and start
```

WebGL2 + pointer lock + Web Audio (requires a user gesture to unlock audio).

## Known limitations

- Geometry is procedural CSG (rounded boxes, extruded pipes, instanced vents) rather than photogrammetry meshes — textures are real Poly Haven PBR scans.
- HF sandbox jobs need paid credits; no external 3D models were baked in.
- Decal/poster signage images are procedurally drawn on canvas (crisp, no external image dependencies).

## Deploy

Static hosting: GitHub Pages (enable in repo settings → Pages → main branch /
`/root`) or any static host.

