import { useEffect, useState } from "react";

/** Minimal hash router: static hosting needs no server rewrites, and the local and public builds share it. */
export function useRoute() {
  const read = () => location.hash.replace(/^#/, "") || "/";
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route.split("?")[0];
}
export const go = (path: string) => { location.hash = path; };
export const href = (path: string) => "#" + path;
export const query = () => new URLSearchParams(location.hash.split("?")[1] ?? "");
