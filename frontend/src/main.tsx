import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/fonts.css";
import "./styles/tokens.css";
import "./styles/identity.css";
import "./styles/tokens-app.css";
import "./styles/base.css";
import "./styles/app.css";
import "./styles/brand.css";
import "./styles/graph.css";
import "./styles/product.css";
import "./styles/final.css";
import { App } from "./App";
import { BRAND } from "./brand/brand";
import { faviconDataURL } from "./brand/oc";

declare const __OCULET_MODE__: "local" | "public";


document.title = BRAND.meta.title;
const icon = document.createElement("link");
icon.rel = "icon"; icon.href = faviconDataURL();
document.head.appendChild(icon);

createRoot(document.getElementById("root")!).render(<StrictMode><App mode={__OCULET_MODE__} /></StrictMode>);
