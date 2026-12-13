import { useState } from "react";
import { Link } from "react-router-dom";

import { useExtensionStatus } from "../../api/hooks/useExtensionStatus";
import { useRevokeToken } from "../../api/hooks/useTokens";
import type { TokenRead } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { Skeleton } from "../../components/Skeleton";
import { useToast } from "../../context/ToastContext";
import { cn } from "../../lib/cn";
import { formatTimeAgo } from "../../lib/formatters";

export type ConnectionCardProps = {
  /** Token used most recently, which names the browser and is the one Disconnect revokes. */
  latestToken: TokenRead | null;
};

export function ConnectionCard({ latestToken }: ConnectionCardProps) {
  const { addToast } = useToast();
  const statusQuery = useExtensionStatus();
  const revoke = useRevokeToken();
  const [confirmOpen, setConfirmOpen] = useState(false);

  const connected = statusQuery.data?.connected ?? false;

  function handleDisconnect() {
    if (!latestToken) {
      return;
    }
    revoke.mutate(latestToken.id, {
      onSuccess: () => {
        setConfirmOpen(false);
        addToast({ variant: "success", title: "Extension disconnected", description: `${latestToken.name} was revoked.` });
      },
      onError: (error) => {
        setConfirmOpen(false);
        addToast({ variant: "error", title: "Couldn't disconnect", description: error.message });
      },
    });
  }

  function renderBody() {
    if (statusQuery.isLoading) {
      return <Skeleton className="mt-3 h-16 w-full" />;
    }
    if (statusQuery.isError) {
      return (
        <div role="alert" className="mt-2 space-y-2 text-sm text-fg-muted">
          <p>Couldn&apos;t load the connection status. {statusQuery.error.message}</p>
          <Button size="sm" onClick={() => void statusQuery.refetch()}>
            Retry
          </Button>
        </div>
      );
    }
    const lastSeen = formatTimeAgo(statusQuery.data?.last_seen_at);
    const browser = latestToken?.name ?? "Unknown browser";
    return (
      <>
        <p className="mt-2 text-sm text-fg-muted">
          {connected
            ? `${browser} · last seen ${lastSeen}`
            : statusQuery.data?.last_seen_at
              ? `Last seen ${lastSeen}. No extension has called in the last 10 minutes.`
              : "No extension has connected yet. Install it, then connect from its popup."}
        </p>
        <p className="mt-2 text-sm text-fg-muted">
          Can read profiles and save mapping logs. Can&apos;t see credentials or start runs.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm" disabled={!latestToken} onClick={() => setConfirmOpen(true)}>
            Disconnect
          </Button>
          <Link
            to="/connect-extension"
            className="rounded text-sm text-accent-text hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Preview connect page
          </Link>
        </div>
      </>
    );
  }

  return (
    <Card
      className={cn("p-5", connected && "border-success-border bg-success-soft")}
      aria-label="Extension connection"
    >
      <h2 className="flex items-center gap-2 text-base font-semibold text-fg">
        <span
          aria-hidden="true"
          className={cn("h-2 w-2 rounded-full", connected ? "bg-success" : "bg-border-strong")}
        />
        {connected ? "Extension connected" : "Extension not connected"}
      </h2>
      {renderBody()}
      <ConfirmDeleteModal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Disconnect the extension?"
        description={
          latestToken
            ? `This revokes the token "${latestToken.name}". The extension gets a 401 on its next call and has to connect again.`
            : ""
        }
        confirmLabel="Disconnect"
        onConfirm={handleDisconnect}
        onConfirmForce={handleDisconnect}
        isPending={revoke.isPending}
      />
    </Card>
  );
}
