import { useRef } from "react";
import { AlertTriangle, ChevronRight } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { useConnectExtension } from "../../api/hooks/useConnectExtension";
import type { UserRead } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { getInitials } from "../../lib/formatters";
import { WORKSPACE_NAME } from "../../lib/workspace";
import { ConnectLogo } from "./ConnectLogo";
import { isSafeRedirect } from "./connectParams";
import { PermissionList } from "./PermissionList";

const CAN_DO = ["Read your saved profiles", "Save mapping logs after each fill"];
const CANNOT_DO = ["See your credentials", "Start or cancel runs"];

const STATUS_UNAUTHORIZED = 401;
const STATUS_RATE_LIMITED = 429;

export type ConnectRequestCardProps = {
  user: UserRead;
  deviceName: string;
};

function describeError(error: { status?: number; message: string }): string {
  if (error.status === STATUS_UNAUTHORIZED) {
    return "Your session has expired. Sign in again, then retry.";
  }
  if (error.status === STATUS_RATE_LIMITED) {
    return "Too many connection attempts. Wait a minute, then retry.";
  }
  return error.message || "Couldn't connect the extension. Try again.";
}

export function ConnectRequestCard({ user, deviceName }: ConnectRequestCardProps) {
  const navigate = useNavigate();
  const approve = useConnectExtension();
  // A ref, not isPending: two clicks can land before React re-renders the disabled button.
  const inFlight = useRef(false);

  function handleAllow() {
    if (inFlight.current) {
      return;
    }
    inFlight.current = true;
    approve.mutate(
      { device_name: deviceName },
      {
        // Stay locked after success: the code is single-use and we are navigating away.
        onError: () => {
          inFlight.current = false;
        },
        onSuccess: (data) => {
          if (isSafeRedirect(data.redirect_url)) {
            navigate(data.redirect_url, { replace: true });
          }
        },
      },
    );
  }

  const errorMessage = approve.error ? describeError(approve.error) : null;

  return (
    <Card className="w-full max-w-[480px] p-6">
      <div className="flex items-center gap-3">
        <ConnectLogo />
        <ChevronRight className="h-4 w-4 text-fg-subtle" aria-hidden="true" />
        <span
          aria-hidden="true"
          className="flex h-10 w-10 items-center justify-center rounded-md border border-border bg-subtle text-sm font-semibold text-accent-text"
        >
          {getInitials(user.email)}
        </span>
      </div>

      <h1 className="mt-5 text-xl font-semibold text-fg">
        AutoFill Agent extension wants to access your profiles
      </h1>
      <p className="mt-2 text-sm text-fg-muted">
        Signed in as {user.email} · {WORKSPACE_NAME}
      </p>
      <p className="mt-1 text-sm text-fg-muted">
        Device: <span className="font-medium text-fg">{deviceName}</span>
      </p>

      <div className="mt-6 space-y-5">
        <PermissionList heading="It will be able to" items={CAN_DO} allowed />
        <PermissionList heading="It won't be able to" items={CANNOT_DO} allowed={false} />
      </div>

      <div aria-live="polite">
        {errorMessage ? (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2.5 rounded-md border border-failed-border bg-failed-soft px-3 py-2.5 text-sm text-failed"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{errorMessage}</span>
          </div>
        ) : null}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-3">
        <Button size="lg" onClick={() => navigate("/extension")} disabled={approve.isPending}>
          Cancel
        </Button>
        <Button variant="primary" size="lg" onClick={handleAllow} loading={approve.isPending}>
          {approve.isError ? "Retry" : "Allow"}
        </Button>
      </div>

      <p className="mt-4 text-center text-xs text-fg-muted">
        You can disconnect it any time from Extension in the dashboard.
      </p>
    </Card>
  );
}
