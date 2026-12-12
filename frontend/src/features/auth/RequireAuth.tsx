import { Navigate, Outlet, useLocation } from "react-router-dom";

import { useCurrentUser } from "../../api/hooks/useAuth";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { AppShell } from "../shell/AppShell";

export type RequireAuthProps = {
  title: string;
  // Full-page screens (like the extension connect card) render without the dashboard shell.
  bare?: boolean;
};

export function RequireAuth({ title, bare = false }: RequireAuthProps) {
  const location = useLocation();
  const { data: user, isLoading, isError, error, refetch } = useCurrentUser();

  if (isLoading) {
    return (
      <div className="flex min-h-screen bg-bg p-6">
        <div className="mx-auto w-full max-w-5xl space-y-4">
          <Skeleton className="h-10 w-48" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
          <Skeleton className="h-64" />
        </div>
      </div>
    );
  }

  if (isError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg p-6">
        <div className="w-full max-w-md">
          <ErrorState
            title="Couldn't verify session"
            message={error.message}
            code={error.code}
            onRetry={() => void refetch()}
          />
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <Navigate
        to="/login"
        state={{ from: `${location.pathname}${location.search}` }}
        replace
      />
    );
  }

  if (bare) {
    return <Outlet />;
  }

  return <AppShell title={title} user={user} />;
}
