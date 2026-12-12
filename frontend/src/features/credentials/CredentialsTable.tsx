import { Lock, Pencil, Trash2 } from "lucide-react";

import type { CredentialRead } from "../../api/types";
import { Card } from "../../components/Card";
import { PaginationBar } from "../../components/PaginationBar";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "../../components/Table";
import { formatTimeAgo } from "../../lib/formatters";

export type CredentialsTableProps = {
  credentials: CredentialRead[];
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  onEdit: (credential: CredentialRead) => void;
  onDelete: (credential: CredentialRead) => void;
};

export function CredentialsTable({
  credentials,
  page,
  pageSize,
  total,
  onPageChange,
  onEdit,
  onDelete,
}: CredentialsTableProps) {
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHead>
          <tr>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell>Site URL</TableHeaderCell>
            <TableHeaderCell>Username</TableHeaderCell>
            <TableHeaderCell>Session</TableHeaderCell>
            <TableHeaderCell>Last used</TableHeaderCell>
            <TableHeaderCell className="text-right">Actions</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {credentials.map((credential) => (
            <TableRow key={credential.id}>
              <TableCell className="font-medium text-fg">
                <div className="flex items-center gap-2">
                  <Lock className="h-4 w-4 shrink-0 text-fg-subtle" aria-hidden="true" />
                  <span>{credential.name}</span>
                </div>
              </TableCell>
              <TableCell className="font-mono text-xs text-fg-muted">
                <span className="block max-w-[260px] truncate">{credential.site_url}</span>
              </TableCell>
              <TableCell className="text-sm text-fg-muted">{credential.username}</TableCell>
              <TableCell>
                {credential.has_saved_session ? (
                  <span className="inline-flex items-center rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-medium text-success">
                    Saved session
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full border border-border bg-subtle px-2 py-0.5 text-xs font-medium text-fg-muted">
                    No session
                  </span>
                )}
              </TableCell>
              <TableCell className="whitespace-nowrap text-sm text-fg-muted">
                {credential.last_used_at ? formatTimeAgo(credential.last_used_at) : "Never"}
              </TableCell>
              <TableCell>
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    aria-label={`Edit ${credential.name}`}
                    onClick={() => onEdit(credential)}
                    className="rounded p-1.5 text-fg-subtle hover:bg-subtle hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${credential.name}`}
                    onClick={() => onDelete(credential)}
                    className="rounded p-1.5 text-fg-subtle hover:bg-subtle hover:text-failed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
    </Card>
  );
}
