import { useSearchParams } from "react-router-dom";

import { useCurrentUser } from "../../api/hooks/useAuth";
import { ConnectRequestCard } from "../../features/connect/ConnectRequestCard";
import { parseDeviceName } from "../../features/connect/connectParams";

export function ConnectExtensionPage() {
  const [params] = useSearchParams();
  const { data: user } = useCurrentUser();

  if (!user) {
    return null;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <ConnectRequestCard user={user} deviceName={parseDeviceName(params.get("device"))} />
    </div>
  );
}
