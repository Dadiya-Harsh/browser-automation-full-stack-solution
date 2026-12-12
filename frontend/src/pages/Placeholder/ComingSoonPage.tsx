import { Layers } from "lucide-react";

import { EmptyState } from "../../components/EmptyState";
import { LinkButton } from "../../components/LinkButton";

export type ComingSoonPageProps = {
  title: string;
  description: string;
};

export function ComingSoonPage({ title, description }: ComingSoonPageProps) {
  return (
    <EmptyState
      icon={<Layers className="h-5 w-5" aria-hidden="true" />}
      title={title}
      description={description}
      actions={
        <LinkButton to="/" variant="secondary">
          Back to Overview
        </LinkButton>
      }
    />
  );
}
