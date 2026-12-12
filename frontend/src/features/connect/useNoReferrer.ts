import { useEffect } from "react";

// The URL holds a one-time code, so nothing on this page may leak it in a Referer header.
export function useNoReferrer() {
  useEffect(() => {
    const meta = document.createElement("meta");
    meta.name = "referrer";
    meta.content = "no-referrer";
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);
}
