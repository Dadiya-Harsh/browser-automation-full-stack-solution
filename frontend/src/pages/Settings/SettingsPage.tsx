import { useSettings } from "../../api/hooks/useSettings";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { AccountSection } from "../../features/settings/AccountSection";
import { LimitsSection } from "../../features/settings/LimitsSection";
import { limitsToFormValues } from "../../features/settings/limitsForm";
import { ProvidersSection } from "../../features/settings/ProvidersSection";
import { SettingsNav } from "../../features/settings/SettingsNav";

export function SettingsPage() {
  const query = useSettings();

  function renderServerSections() {
    if (query.isLoading) {
      return (
        <div className="space-y-6">
          <Skeleton className="h-40 w-full" />
          <Skeleton className="h-72 w-full" />
        </div>
      );
    }
    if (query.isError) {
      return (
        <ErrorState
          title="Couldn't load settings"
          message={query.error.message}
          code={query.error.code}
          onRetry={() => void query.refetch()}
        />
      );
    }
    const settings = query.data;
    if (!settings) {
      return null;
    }
    return (
      <>
        <ProvidersSection providers={settings.ai_providers} />
        {/* Remount after a save so the form shows the stored values. */}
        <LimitsSection
          key={JSON.stringify(limitsToFormValues(settings.limits))}
          limits={settings.limits}
        />
      </>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[200px_minmax(0,1fr)]">
      <SettingsNav />
      <div className="max-w-4xl space-y-6">
        <AccountSection />
        {renderServerSections()}
      </div>
    </div>
  );
}
