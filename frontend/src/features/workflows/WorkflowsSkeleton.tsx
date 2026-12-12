import { Card } from "../../components/Card";
import { Skeleton } from "../../components/Skeleton";

const SKELETON_ROWS = [1, 2, 3, 4, 5];

export type WorkflowsSkeletonProps = {
  showFilterBar?: boolean;
};

export function WorkflowsSkeleton({ showFilterBar = true }: WorkflowsSkeletonProps) {
  return (
    <div className="space-y-4">
      {showFilterBar ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Skeleton className="h-9 w-64" />
            <Skeleton className="h-9 w-40" />
            <Skeleton className="h-9 w-40" />
          </div>
          <Skeleton className="h-9 w-36" />
        </div>
      ) : null}

      <Card className="overflow-hidden">
        <div className="border-b border-border bg-subtle px-4 py-2.5">
          <Skeleton className="h-4 w-full max-w-2xl" />
        </div>
        <div className="divide-y divide-border">
          {SKELETON_ROWS.map((row) => (
            <div key={row} className="flex items-center justify-between gap-4 px-4 py-3.5">
              <Skeleton className="h-5 w-48" />
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-4 w-28" />
              <Skeleton className="h-4 w-20" />
              <Skeleton className="h-6 w-20 rounded-full" />
              <Skeleton className="h-5 w-9 rounded-full" />
              <Skeleton className="h-7 w-24" />
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
