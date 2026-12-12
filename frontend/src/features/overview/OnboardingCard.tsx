import { KeyRound, Plus, Upload } from "lucide-react";

import { Card } from "../../components/Card";
import { LinkButton } from "../../components/LinkButton";

export function OnboardingCard() {
  return (
    <Card className="p-6">
      <h2 className="text-xl font-semibold text-fg">Set up your first automation</h2>
      <p className="mt-1 max-w-2xl text-sm text-fg-muted">
        Three steps, about ten minutes. Each one unlocks the next, but you can do them in any
        order.
      </p>

      <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
        <Card className="flex flex-col justify-between p-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-fg text-xs font-semibold text-bg">
                1
              </span>
              <h3 className="text-base font-semibold text-fg">Upload a document</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-fg-muted">
              Drop a resume, vendor sheet or invoice. We pull out the fields and save them as a
              profile you can reuse.
            </p>
          </div>
          <div className="mt-4">
            <LinkButton
              to="/data?tab=documents&action=upload"
              variant="primary"
              size="md"
              leftIcon={<Upload className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Upload document
            </LinkButton>
          </div>
        </Card>

        <Card className="flex flex-col justify-between p-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-border-strong text-xs font-semibold text-fg-muted">
                2
              </span>
              <h3 className="text-base font-semibold text-fg">Add a credential</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-fg-muted">
              Save the login for the portal you want to automate. Passwords are encrypted and never
              shown again.
            </p>
          </div>
          <div className="mt-4">
            <LinkButton
              to="/credentials?action=new"
              variant="secondary"
              size="md"
              leftIcon={<KeyRound className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Add credential
            </LinkButton>
          </div>
        </Card>

        <Card className="flex flex-col justify-between p-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="flex h-5 w-5 items-center justify-center rounded-full border border-border-strong text-xs font-semibold text-fg-muted">
                3
              </span>
              <h3 className="text-base font-semibold text-fg">Create a workflow</h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-fg-muted">
              List the steps: open a page, fill fields from the profile, click submit. Run it now
              or on a schedule.
            </p>
          </div>
          <div className="mt-4">
            <LinkButton
              to="/workflows/new"
              variant="secondary"
              size="md"
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              New workflow
            </LinkButton>
          </div>
        </Card>
      </div>
    </Card>
  );
}
