import { useParams } from "react-router-dom";

import { useWorkflowOptions } from "../../api/hooks/useWorkflowOptions";
import { useWorkflow } from "../../api/hooks/useWorkflows";
import { ErrorState } from "../../components/ErrorState";
import { LinkButton } from "../../components/LinkButton";
import { WorkflowEditorSkeleton } from "../../features/workflows/WorkflowEditorSkeleton";
import { WorkflowEditorWorkspace } from "../../features/workflows/WorkflowEditorWorkspace";

export function WorkflowEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id;

  const workflowQuery = useWorkflow(id, !isNew);
  const options = useWorkflowOptions();

  if ((!isNew && workflowQuery.isLoading) || options.isLoading) {
    return <WorkflowEditorSkeleton />;
  }

  if (!isNew && (workflowQuery.isError || !workflowQuery.data)) {
    return (
      <div className="space-y-4">
        <ErrorState
          title="Couldn't load workflow"
          message={workflowQuery.error?.message ?? "This workflow could not be loaded."}
          code={workflowQuery.error?.code}
          onRetry={() => {
            void workflowQuery.refetch();
            if (options.isError) {
              void options.refetch();
            }
          }}
        />
        <div className="flex justify-center">
          <LinkButton to="/workflows" variant="secondary">
            Back to Workflows
          </LinkButton>
        </div>
      </div>
    );
  }

  if (options.isError) {
    return (
      <div className="space-y-4">
        <ErrorState
          title="Couldn't load workflow options"
          message={options.error?.message ?? "Profiles or credentials could not be loaded."}
          code={options.error?.code}
          onRetry={() => void options.refetch()}
        />
        <div className="flex justify-center">
          <LinkButton to="/workflows" variant="secondary">
            Back to Workflows
          </LinkButton>
        </div>
      </div>
    );
  }

  const workflow = isNew ? null : (workflowQuery.data ?? null);

  return (
    <WorkflowEditorWorkspace
      key={workflow?.id ?? "new"}
      initialWorkflow={workflow}
      credentials={options.credentials}
      profiles={options.profiles}
    />
  );
}
