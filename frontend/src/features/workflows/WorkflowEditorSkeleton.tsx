import { Card } from "../../components/Card";
import { Skeleton } from "../../components/Skeleton";

const STEP_SKELETON_ITEMS = [1, 2, 3, 4];

export function WorkflowEditorSkeleton() {
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <Skeleton className="h-6 w-64" />
        <div className="flex items-center gap-2">
          <Skeleton className="h-8 w-20" />
          <Skeleton className="h-8 w-24" />
        </div>
      </div>

      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      </Card>

      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-7 w-24" />
        </div>
        {STEP_SKELETON_ITEMS.map((item) => (
          <Skeleton key={item} className="h-24 w-full" />
        ))}
      </Card>
    </div>
  );
}
