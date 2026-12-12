import type { ProfileRead } from "../../api/types";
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
import { cn } from "../../lib/cn";
import { formatTimeAgo } from "../../lib/formatters";
import { PROFILE_TYPE_BADGE_CLASSES, PROFILE_TYPE_LABELS } from "./profileConstants";

export type ProfilesTableProps = {
  profiles: ProfileRead[];
  selectedId: string | null;
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (nextPage: number) => void;
  onSelect: (profile: ProfileRead) => void;
};

export function ProfilesTable({
  profiles,
  selectedId,
  page,
  pageSize,
  total,
  onPageChange,
  onSelect,
}: ProfilesTableProps) {
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHead>
          <tr>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell>Type</TableHeaderCell>
            <TableHeaderCell>Fields</TableHeaderCell>
            <TableHeaderCell>Last used</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {profiles.map((profile) => (
            <TableRow
              key={profile.id}
              interactive
              selected={selectedId === profile.id}
              onClick={() => onSelect(profile)}
            >
              <TableCell className="font-medium text-fg">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelect(profile);
                  }}
                  className="text-left font-medium text-fg hover:text-accent-text focus-visible:outline-none focus-visible:underline"
                >
                  {profile.name}
                </button>
              </TableCell>
              <TableCell>
                <span
                  className={cn(
                    "inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium",
                    PROFILE_TYPE_BADGE_CLASSES[profile.type],
                  )}
                >
                  {PROFILE_TYPE_LABELS[profile.type]}
                </span>
              </TableCell>
              <TableCell className="text-sm text-fg-muted">{profile.field_count}</TableCell>
              <TableCell className="whitespace-nowrap text-sm text-fg-muted">
                {profile.last_used_at ? formatTimeAgo(profile.last_used_at) : "Never"}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={onPageChange} />
    </Card>
  );
}
