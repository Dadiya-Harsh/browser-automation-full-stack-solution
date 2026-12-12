import { Card } from "../../components/Card";
import { Skeleton } from "../../components/Skeleton";

const SKELETON_ROWS = [1, 2, 3, 4, 5];

export function RunsSkeleton() {
  return (
    <Card className="divide-y divide-border overflow-hidden" aria-busy="true" aria-label="Loading runs">
      {SKELETON_ROWS.map((row) => (
        <div key={row} className="flex items-center gap-4 px-4 py-3.5">
          <Skeleton className="h-4 w-16" />
          <Skeleton className="h-4 w-56" />
          <Skeleton className="h-5 w-20 rounded-full" />
          <Skeleton className="ml-auto h-4 w-24" />
        </div>
      ))}
    </Card>
  );
}
