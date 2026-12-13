import { Check, X } from "lucide-react";

import type { AiProviderStatus } from "../../api/types";
import { Card } from "../../components/Card";
import { cn } from "../../lib/cn";

const PROVIDER_ENV_KEYS: Record<string, string> = {
  groq: "GROQ_API_KEY",
  gemini: "GEMINI_API_KEY",
};

const ROLE_DESCRIPTIONS: Record<AiProviderStatus["role"], string> = {
  primary: "used for all heals first",
  fallback: "used when the primary fails",
};

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export type ProvidersSectionProps = {
  providers: AiProviderStatus[];
};

export function ProvidersSection({ providers }: ProvidersSectionProps) {
  return (
    <Card id="settings-ai-providers" className="scroll-mt-4 p-5">
      <h2 className="text-base font-semibold text-fg">AI providers</h2>
      <p className="text-sm text-fg-muted">
        Status only. Keys live in server environment variables and are never shown here.
      </p>
      <ul className="mt-3 divide-y divide-border">
        {providers.map((provider) => {
          const envKey = PROVIDER_ENV_KEYS[provider.name];
          return (
            <li key={provider.name} className="flex items-center justify-between gap-3 py-3">
              <div>
                <p className="text-sm font-medium text-fg">
                  {capitalize(provider.name)}
                  <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs font-normal text-fg-muted">
                    {capitalize(provider.role)}
                  </span>
                </p>
                <p className="text-sm text-fg-muted">
                  {provider.configured
                    ? `${provider.model ?? "default model"} · ${ROLE_DESCRIPTIONS[provider.role]}`
                    : envKey
                      ? `Set ${envKey} on the server to enable this provider`
                      : "Set its API key on the server to enable this provider"}
                </p>
              </div>
              <span
                className={cn(
                  "inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium",
                  provider.configured
                    ? "border-success-border bg-success-soft text-success"
                    : "border-failed-border bg-failed-soft text-failed",
                )}
              >
                {provider.configured ? (
                  <Check className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <X className="h-3 w-3" aria-hidden="true" />
                )}
                {provider.configured ? "Connected" : "Missing key"}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
