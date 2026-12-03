import type { Principal } from "../adapter/contract.ts";

export function principalConnection(principal: Pick<Principal, "state" | "last_event_key">) {
  switch (principal.state) {
    case "authenticated":
      return { label: principal.last_event_key ? "Reporting" : "Authenticated", ready: true };
    case "configured_unverified":
      return { label: "Not reporting yet", ready: false };
    case "stale":
      return { label: "Stale", ready: false };
    case "disconnected":
      return { label: "Disconnected", ready: false };
    default:
      return { label: "Status unavailable", ready: false };
  }
}
