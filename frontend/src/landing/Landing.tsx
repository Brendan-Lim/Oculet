import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Capabilities, EvidenceVisuals, RelateEvidence, RelateFlow } from "./LandingSections";
import { RelateProof, RelateStats, WisprIncident } from "./FinalSections";
import "./legacy/compat";
import "./legacy/oculet-player.js";
import "./legacy/oculet-brand.js";
import "./legacy/landing.css";
import body from "./legacy/body.html?raw";
import { mountLanding } from "./legacy/landing.js";
import { BRAND } from "../brand/brand";
import { withNames } from "../content/presentation";




export default function Landing() {
  const ref = useRef<HTMLDivElement>(null);
  const [mounts, setMounts] = useState<Record<string, Element | null> | null>(null);
  const stopRef = useRef<(() => void) | null>(null);
  
  // frame could still reach removed nodes. A layout-effect cleanup runs synchronously before removal and stops the
  // legacy loops first. stop() is idempotent, so the useEffect cleanup below may call it again.
  useLayoutEffect(() => () => stopRef.current?.(), []);
  useEffect(() => {
    document.title = BRAND.meta.title;
    document.body.classList.add("landing");
    ref.current!.innerHTML = withNames(body);          // fresh markup on every mount, so a remount never duplicates injected nodes
    const stop = mountLanding();
    stopRef.current = stop;
    setMounts({ inc: document.getElementById("wiMount"), stats: document.getElementById("relStats"), proof: document.getElementById("relProof"), evd: document.getElementById("evdViz"), flow: document.getElementById("relFlow"), ev: document.getElementById("relEvidence"), lim: document.getElementById("lim") });
    // in-page anchors (#problem …) scroll instead of changing the router's hash
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest("a");
      const h = a?.getAttribute("href");
      if (h && h.startsWith("#") && !h.startsWith("#/")) { e.preventDefault(); document.getElementById(h.slice(1))?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); }
    };
    ref.current!.addEventListener("click", onClick);
    return () => { stop(); document.body.classList.remove("landing"); ref.current?.removeEventListener("click", onClick); };
  }, []);
  return (
    <>
      <div ref={ref} className="landing-root" />
      {mounts?.proof && createPortal(<RelateProof />, mounts.proof)}
      {mounts?.evd && createPortal(<EvidenceVisuals />, mounts.evd)}
      {mounts?.inc && createPortal(<WisprIncident />, mounts.inc)}
      {mounts?.stats && createPortal(<RelateStats />, mounts.stats)}
      {mounts?.flow && createPortal(<RelateFlow />, mounts.flow)}
      {mounts?.ev && createPortal(<RelateEvidence />, mounts.ev)}
      {mounts?.lim && createPortal(<Capabilities />, mounts.lim)}
    </>
  );
}
