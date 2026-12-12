import type { LiveTicket } from "../../api/types";

const VNC_PAGE_PATH = "/vnc/vnc.html";

// The ticket is the only part of ws_url the page needs; noVNC rebuilds the websocket path from it.
export function buildLiveViewUrl(ticket: LiveTicket, origin: string): string | null {
  const wsUrl = new URL(ticket.ws_url, origin);
  const ticketValue = wsUrl.searchParams.get("ticket");
  if (!ticketValue) {
    return null;
  }
  const params = new URLSearchParams({
    ticket: ticketValue,
    autoconnect: "true",
    resize: "scale",
    view_only: ticket.view_only ? "true" : "false",
    path: `${wsUrl.pathname.replace(/^\//, "")}?ticket=${ticketValue}`,
  });
  return `${VNC_PAGE_PATH}?${params.toString()}`;
}
