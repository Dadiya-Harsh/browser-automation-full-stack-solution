import { ConnectDoneCard } from "../../features/connect/ConnectDoneCard";
import { useNoReferrer } from "../../features/connect/useNoReferrer";

export function ConnectDonePage() {
  useNoReferrer();

  return (
    <div className="flex min-h-screen items-center justify-center bg-bg px-4 py-10">
      <ConnectDoneCard />
    </div>
  );
}
