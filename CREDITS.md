# Credits & Attribution

## BLACKSITE // AEGIS

All code, gameplay design, and level layout: autonomous agent build
(Composio-driven pipeline). Repository: `truonghoangminhduc123-create/tiny-fps-photoreal`.

## 3D / rendering engine

**Three.js r170** — https://threejs.org — **MIT License**
Copyright (c) 2010-2025 three.js authors.

## Textures (Poly Haven — CC0)

Photogrammetry PBR map sets (albedo/diffuse, normal GL, roughness, ambient occlusion),
1K/2K JPEG, from https://polyhaven.com — **CC0 1.0 Universal**:

| Set | Poly Haven ID | Use |
|-----|---------------|-----|
| concrete_floor_worn_001 | floors |
| concrete_block_wall_02 | walls |
| painted_concrete | cover / desks |
| metal_plate_02 | ceiling trusses / racks |
| rusty_metal_02 | crates |
| blue_metal_plate | barrels / cabling |

Texture map filenames: `{id}_{diff|nor_gl|rough|ao}_1k.jpg`
(hosted at `dl.polyhaven.org`, CORS `*`).

## HDRI image-based lighting

**industrial_sunset_02_puresky** — 1K HDR — Poly Haven, CC0
`https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/industrial_sunset_02_puresky_1k.hdr`

## Signage (no external image dependency)

AEGIS logo, RESTRICTED AREA and EXIT signs were procedurally drawn on HTML5 canvas
with typography; the earlier FLUX.1-Krea / Z-Image generations (facility interior,
AEGIS poster, restricted sign, alternate poster) were used as visual reference and are
not shipped in the runtime bundle.

## Audio

**Web Audio API procedural synthesis** — zero audio files. Every gunshot, shell drop,
drone tone, footstep and hit marker is synthesised at runtime.

## Third-party notices

Three.js addons used: EffectComposer, RenderPass, UnrealBloomPass, SMAAPass,
OutputPass, BokehPass, SSAOPass, RoundedBoxGeometry, RGBELoader, PMREMGenerator —
all part of Three.js (MIT).

This project is not affiliated with Poly Haven, Three.js, or Hugging Face.

