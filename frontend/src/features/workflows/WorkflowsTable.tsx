import type { WorkflowRead } from "../../api/types";
import { Card } from "../../components/Card";
import { Table, TableBody, TableHead, TableHeaderCell } from "../../components/Table";
import { WorkflowTableRow } from "./WorkflowTableRow";

export type WorkflowsTableProps = {
  workflows: WorkflowRead[];
  profileNameById: Map<string, string>;
  runningWorkflowId: string | null;
  togglingWorkflowId: string | null;
  duplicatingWorkflowId: string | null;
  resettingWorkflowId: string | null;
  onToggleActive: (workflow: WorkflowRead, nextActive: boolean) => void;
  onRunNow: (workflow: WorkflowRead) => void;
  onDuplicate: (workflow: WorkflowRead) => void;
  onDelete: (workflow: WorkflowRead) => void;
  onResetBreaker: (workflow: WorkflowRead) => void;
};

export function WorkflowsTable({
  workflows,
  profileNameById,
  runningWorkflowId,
  togglingWorkflowId,
  duplicatingWorkflowId,
  resettingWorkflowId,
  onToggleActive,
  onRunNow,
  onDuplicate,
  onDelete,
  onResetBreaker,
}: WorkflowsTableProps) {
  return (
    <Card className="overflow-hidden">
      <Table>
        <TableHead>
          <tr>
            <TableHeaderCell>Name</TableHeaderCell>
            <TableHeaderCell>Target site</TableHeaderCell>
            <TableHeaderCell>Linked profile</TableHeaderCell>
            <TableHeaderCell>Schedule</TableHeaderCell>
            <TableHeaderCell>Last run</TableHeaderCell>
            <TableHeaderCell>Active</TableHeaderCell>
            <TableHeaderCell className="text-right">Actions</TableHeaderCell>
          </tr>
        </TableHead>
        <TableBody>
          {workflows.map((workflow) => (
            <WorkflowTableRow
              key={workflow.id}
              workflow={workflow}
              profileName={
                workflow.profile_id ? profileNameById.get(workflow.profile_id) : undefined
              }
              isRunning={runningWorkflowId === workflow.id}
              isToggling={togglingWorkflowId === workflow.id}
              isDuplicating={duplicatingWorkflowId === workflow.id}
              isResetting={resettingWorkflowId === workflow.id}
              onToggleActive={onToggleActive}
              onRunNow={onRunNow}
              onDuplicate={onDuplicate}
              onDelete={onDelete}
              onResetBreaker={onResetBreaker}
            />
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
