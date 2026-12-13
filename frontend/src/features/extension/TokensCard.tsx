import { useState } from "react";
import { KeyRound, Plus } from "lucide-react";

import { useRevokeToken, useTokens } from "../../api/hooks/useTokens";
import type { TokenRead } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "../../components/Table";
import { useToast } from "../../context/ToastContext";
import { formatTimeAgo, formatTimestamp } from "../../lib/formatters";
import { CreateTokenModal } from "./CreateTokenModal";
import { TokenCreatedModal } from "./TokenCreatedModal";

type CreatedToken = { name: string; token: string };

export function TokensCard() {
  const { addToast } = useToast();
  const tokensQuery = useTokens();
  const revoke = useRevokeToken();
  const [createOpen, setCreateOpen] = useState(false);
  // The plain token lives only in this state; it is cleared on close and never cached or stored.
  const [created, setCreated] = useState<CreatedToken | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<TokenRead | null>(null);

  const tokens = tokensQuery.data?.items ?? [];

  function handleRevoke() {
    if (!revokeTarget) {
      return;
    }
    const target = revokeTarget;
    revoke.mutate(target.id, {
      onSuccess: () =>
        addToast({ variant: "success", title: "Token revoked", description: `${target.name} can no longer connect.` }),
      onError: (error) =>
        addToast({
          variant: "error",
          title: "Couldn't revoke token",
          description: error.status === 404 ? "That token was already revoked." : error.message,
        }),
      onSettled: () => setRevokeTarget(null),
    });
  }

  function renderBody() {
    if (tokensQuery.isLoading) {
      return (
        <div className="space-y-3 p-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      );
    }
    if (tokensQuery.isError) {
      return (
        <ErrorState
          className="m-4"
          title="Couldn't load tokens"
          message={tokensQuery.error.message}
          code={tokensQuery.error.code}
          onRetry={() => void tokensQuery.refetch()}
        />
      );
    }
    if (tokens.length === 0) {
      return (
        <EmptyState
          className="m-4"
          icon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
          title="No tokens yet"
          description="Connecting the extension creates one. You can also create one by hand."
        />
      );
    }
    return (
      <Table>
        <TableHead>
          <tr>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell>Source</TableHeaderCell>
            <TableHeaderCell>Created</TableHeaderCell>
            <TableHeaderCell>Last used</TableHeaderCell>
            <TableHeaderCell className="text-right">Actions</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {tokens.map((token) => (
            <TableRow key={token.id}>
              <TableCell className="font-medium">
                {token.name}
                <span className="ml-2 font-mono text-xs text-fg-subtle">{token.prefix}</span>
              </TableCell>
              <TableCell className="text-sm text-fg-muted">{token.created_via}</TableCell>
              <TableCell className="whitespace-nowrap text-sm text-fg-muted">
                {formatTimestamp(token.created_at)}
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm text-fg-muted">
                {token.last_used_at ? formatTimeAgo(token.last_used_at) : "Never"}
              </TableCell>
              <TableCell className="text-right">
                <Button
                  size="sm"
                  aria-label={`Revoke ${token.name}`}
                  className="text-failed"
                  onClick={() => setRevokeTarget(token)}
                >
                  Revoke
                </Button>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    );
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-fg">API tokens</h2>
          <p className="text-sm text-fg-muted">The extension uses a token to talk to your workspace</p>
        </div>
        <Button leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />} onClick={() => setCreateOpen(true)}>
          Create token
        </Button>
      </div>
      {renderBody()}
      <CreateTokenModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(name, token) => {
          setCreateOpen(false);
          setCreated({ name, token });
        }}
      />
      {created ? (
        <TokenCreatedModal
          tokenName={created.name}
          token={created.token}
          onClose={() => setCreated(null)}
        />
      ) : null}
      <ConfirmDeleteModal
        open={revokeTarget !== null}
        onClose={() => setRevokeTarget(null)}
        title="Revoke token?"
        description={revokeTarget ? `"${revokeTarget.name}" will get a 401 on its next call.` : ""}
        confirmLabel="Revoke"
        onConfirm={handleRevoke}
        onConfirmForce={handleRevoke}
        isPending={revoke.isPending}
      />
    </Card>
  );
}
