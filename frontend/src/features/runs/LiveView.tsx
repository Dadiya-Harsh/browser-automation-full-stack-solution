import { HTTP_CONFLICT, useLiveTicket } from "../../api/hooks/useRuns";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { buildLiveViewUrl } from "./liveViewUrl";

export type LiveViewProps = {
  runId: string;
  takeoverActive: boolean;
};

export function LiveView({ runId, takeoverActive }: LiveViewProps) {
  const ticketQuery = useLiveTicket(runId, true, takeoverActive);

  if (ticketQuery.isLoading) {
    return <Skeleton className="h-96 w-full" />;
  }
  if (ticketQuery.isError) {
    const notPaused = ticketQuery.error.status === HTTP_CONFLICT;
    return (
      <ErrorState
        title="Live view unavailable"
        message={notPaused ? "This run is no longer paused." : ticketQuery.error.message}
        code={ticketQuery.error.code}
        onRetry={() => void ticketQuery.refetch()}
      />
    );
  }

  const src = ticketQuery.data ? buildLiveViewUrl(ticketQuery.data, window.location.origin) : null;
  if (!src || !ticketQuery.data) {
    return (
      <ErrorState title="Live view unavailable" message="The live view ticket was malformed." />
    );
  }

  const viewOnly = ticketQuery.data.view_only;
  return (
    <div className="space-y-2">
      <p className="text-sm text-fg-muted">
        {viewOnly
          ? "View only. Take over to control the browser."
          : "You are controlling the browser. Your clicks and keys go to the page."}
      </p>
      <iframe
        title="Live browser"
        key={src}
        src={src}
        // allow-scripts + allow-same-origin gives no real isolation: this is trusted same-origin
        // noVNC served by our own nginx, and it needs both flags to run. Don't add more flags.
        sandbox="allow-scripts allow-same-origin"
        referrerPolicy="no-referrer"
        onError={() => void ticketQuery.refetch()}
        className="h-[28rem] w-full rounded-md border border-border bg-subtle"
      />
    </div>
  );
}
