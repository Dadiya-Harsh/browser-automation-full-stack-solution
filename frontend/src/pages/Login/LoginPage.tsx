import { Navigate, useLocation, useNavigate } from "react-router-dom";

import { useCurrentUser } from "../../api/hooks/useAuth";
import { Skeleton } from "../../components/Skeleton";
import { LoginForm } from "../../features/auth/LoginForm";

type LocationState = {
  from?: string;
};

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { data: currentUser, isLoading: isCheckingSession } = useCurrentUser();

  const redirectTo = (location.state as LocationState | null)?.from ?? "/";

  if (isCheckingSession) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-4">
        <Skeleton className="h-80 w-full max-w-[380px] rounded-lg" />
      </div>
    );
  }

  if (currentUser) {
    return <Navigate to={redirectTo} replace />;
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-bg px-4 py-10">
      <div className="w-full max-w-[380px] space-y-5">
        <div className="flex flex-col items-center text-center">
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-md bg-fg text-bg">
            <svg viewBox="0 0 20 20" fill="none" className="h-5 w-5" aria-hidden="true">
              <path
                d="M4 6h12M4 10h8M4 14h5M13 13l1.75 1.75L18 11.5"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
          <h1 className="text-xl font-semibold text-fg">Sign in to AutoFill Agent</h1>
          <p className="mt-1 text-sm text-fg-muted">
            Run browser automations and fill forms from saved profiles.
          </p>
        </div>

        <LoginForm onSuccess={() => navigate(redirectTo, { replace: true })} />
      </div>
    </div>
  );
}
