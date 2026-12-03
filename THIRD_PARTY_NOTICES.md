# Third-party notices (Oculet frontend)

Bundled in the production build:

| Component | Version | Licence | Notes |
| --- | --- | --- | --- |
| React, React DOM | 18.3.1 | MIT | |
| @xyflow/react (React Flow) | 12.12.1 | MIT | Attribution kept visible on every canvas. The graph interaction model adapts the React Flow Labeled Group Node and Animated SVG Edge patterns (reactflow.dev). |
| @relate/relate-wasm | 1.2.0 | Apache-2.0 | Integrity is pinned in package-lock.json. |
| Geist, Geist Mono | via @fontsource-variable 5.3.0 | SIL OFL 1.1 | `frontend/src/styles/fonts/LICENSE-geist*.txt` |
| Newsreader | via @fontsource-variable 5.3.0 | SIL OFL 1.1 | `frontend/src/styles/fonts/LICENSE-newsreader.txt` |

Development and test only (not bundled): Vite 7.3.8 (MIT), @vitejs/plugin-react 5.2.0 (MIT), TypeScript 5.9.3 (Apache-2.0), Playwright 1.65.1 (Apache-2.0), @axe-core/playwright 4.14.0 (MPL-2.0), ELK.js 0.13.0 (EPL-2.0 OR GPL-3.0-or-later).

Landing motion patterns are adapted from public motion examples (MotionSites Scanner, MotionPrompts Dotted Path, Autoplay Hero, Exploded Product). No third-party prompt text, code or media is shipped.

Product glyphs for third-party tools are original Oculet drawings, not vendor logos. Product names are trademarks of their owners and are used only to name the products. Their appearance implies no partnership or endorsement.


The unit grids, bars, timelines and architecture diagrams are original Oculet implementations. Visual references include [Diagram Design by Cathryn Lavery](https://github.com/cathrynlavery/diagram-design/tree/795eec47fd376e5dda0b9e056a49520060cd2f13).

The browser distribution includes [complete bundled dependency licenses](frontend/public/THIRD-PARTY-LICENSES.txt). The Python and CLI distributions of Relate 1.2.0 identify Apache-2.0 as their license.
