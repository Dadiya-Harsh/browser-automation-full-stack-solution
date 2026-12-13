import { useState, type FormEvent } from "react";
import { ClipboardList, Search } from "lucide-react";

import { useMappings } from "../../api/hooks/useMappings";
import { Card } from "../../components/Card";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Button } from "../../components/Button";
import { PaginationBar } from "../../components/PaginationBar";
import { Skeleton } from "../../components/Skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeaderCell,
  TableRow,
} from "../../components/Table";
import { cn } from "../../lib/cn";
import { formatTimestamp } from "../../lib/formatters";
import { MAPPINGS_PAGE_SIZE } from "./extensionConstants";
import { MappingDetailPanel } from "./MappingDetailPanel";

export function MappingLogsCard() {
  const [page, setPage] = useState(1);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const query = useMappings({ page, page_size: MAPPINGS_PAGE_SIZE, q: search });

  const items = query.data?.items ?? [];

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setOpenId(null);
    setSearch(draft.trim());
  }

  function renderBody() {
    if (query.isLoading) {
      return (
        <div className="space-y-3 p-4">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </div>
      );
    }
    if (query.isError) {
      return (
        <ErrorState
          className="m-4"
          title="Couldn't load mapping logs"
          message={query.error.message}
          code={query.error.code}
          onRetry={() => void query.refetch()}
        />
      );
    }
    if (items.length === 0) {
      return (
        <EmptyState
          className="m-4"
          icon={<ClipboardList className="h-5 w-5" aria-hidden="true" />}
          title={search ? "No logs match that URL" : "No mapping logs yet"}
          description={
            search
              ? "Try a shorter part of the page URL."
              : "A log appears each time the extension maps and fills a page."
          }
        />
      );
    }
    return (
      <>
        <Table>
          <TableHead>
            <tr>
              <TableHeaderCell>Page URL</TableHeaderCell>
              <TableHeaderCell>Source used</TableHeaderCell>
              <TableHeaderCell>Fields filled</TableHeaderCell>
              <TableHeaderCell>User edited</TableHeaderCell>
              <TableHeaderCell>Date</TableHeaderCell>
            </tr>
          </TableHead>
          <TableBody>
            {items.map((log) => (
              <TableRow key={log.id} selected={log.id === openId}>
                <TableCell className="font-mono text-xs">
                  <button
                    type="button"
                    aria-expanded={log.id === openId}
                    aria-label={`Show field mapping for ${log.page_url}`}
                    onClick={() => setOpenId(log.id === openId ? null : log.id)}
                    className="max-w-[320px] truncate rounded text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    {log.page_url}
                  </button>
                </TableCell>
                <TableCell className="text-sm">{log.source.name}</TableCell>
                <TableCell className="font-mono text-xs">
                  {log.summary.filled} / {log.summary.total}
                </TableCell>
                <TableCell
                  className={cn("text-sm", log.summary.edited > 0 ? "text-paused" : "text-fg-subtle")}
                >
                  {log.summary.edited}
                </TableCell>
                <TableCell className="whitespace-nowrap text-sm text-fg-muted">
                  {formatTimestamp(log.created_at)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <PaginationBar
          page={page}
          pageSize={MAPPINGS_PAGE_SIZE}
          total={query.data?.total ?? 0}
          onPageChange={(next) => {
            setOpenId(null);
            setPage(next);
          }}
        />
        {openId ? <MappingDetailPanel key={openId} id={openId} onClose={() => setOpenId(null)} /> : null}
      </>
    );
  }

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <h2 className="text-base font-semibold text-fg">Recent mapping logs</h2>
          <p className="text-sm text-fg-muted">Each time the extension fills a page</p>
        </div>
        <form role="search" onSubmit={handleSearch} className="flex items-center gap-2">
          <label htmlFor="mapping-search" className="sr-only">
            Search by page URL
          </label>
          <input
            id="mapping-search"
            type="search"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search by page URL"
            className="h-8 w-56 rounded border border-border bg-panel px-3 text-sm text-fg placeholder:text-fg-subtle focus:outline-none focus:ring-2 focus:ring-accent"
          />
          <Button type="submit" leftIcon={<Search className="h-3.5 w-3.5" aria-hidden="true" />}>
            Search
          </Button>
        </form>
      </div>
      {renderBody()}
    </Card>
  );
}
