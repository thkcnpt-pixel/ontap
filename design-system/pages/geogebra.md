# Page Override: GeoGebra Interactive Viewer (`geogebra.html`)

> Inherits all tokens & rules from `../MASTER.md`.

## Layout & Canvas Overrides
- **Viewport:** Locked `100dvh × 100vw` flex shell (`overflow: hidden`) so the 2D/3D GeoGebra canvas maximizes usable study space.
- **Theme Sync:** Add `<head>` `thkc_theme` bootstrap script + compact Dark/Light toggle button in `.ggb-topbar` so the viewer matches `index.html` seamlessly.
- **Topbar Polish:** Compact 52px glass-elevated topbar with SVG icons (cube/3D badge, reset view, fullscreen/open external, theme toggle), safe-area padding for mobile, and clean error/loading states.
