/// <reference types="vite/client" />
declare const __OCULET_MODE__: "local" | "public";
declare module "*.html?raw" { const s: string; export default s; }
