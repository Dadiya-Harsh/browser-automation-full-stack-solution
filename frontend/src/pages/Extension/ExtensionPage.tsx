import { useTokens } from "../../api/hooks/useTokens";
import { ConnectionCard } from "../../features/extension/ConnectionCard";
import { InstallCard } from "../../features/extension/InstallCard";
import { latestUsedToken } from "../../features/extension/latestUsedToken";
import { MappingLogsCard } from "../../features/extension/MappingLogsCard";
import { TokensCard } from "../../features/extension/TokensCard";

export function ExtensionPage() {
  const tokensQuery = useTokens();
  const latestToken = latestUsedToken(tokensQuery.data?.items ?? []);

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <InstallCard />
        <ConnectionCard latestToken={latestToken} />
      </div>
      <TokensCard />
      <MappingLogsCard />
    </div>
  );
}
