import { useState } from "react";

import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { Modal } from "../../components/Modal";
import { Toggle } from "../../components/Toggle";
import type { RunResumeRequest } from "../../api/types";

export type ResumeRunModalProps = {
  open: boolean;
  pending: boolean;
  onClose: () => void;
  onSubmit: (body: RunResumeRequest) => void;
};

export function ResumeRunModal(props: ResumeRunModalProps) {
  // Mounting the form only while open resets its state on every open.
  return props.open ? <ResumeRunForm {...props} /> : null;
}

function ResumeRunForm({ open, pending, onClose, onSubmit }: ResumeRunModalProps) {
  const [markStepDone, setMarkStepDone] = useState(false);
  const [newSelector, setNewSelector] = useState("");

  function handleSubmit() {
    const trimmed = newSelector.trim();
    onSubmit({ mark_step_done: markStepDone, new_selector: trimmed === "" ? null : trimmed });
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Resume run"
      description="Choose how the worker should continue after your manual changes."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" loading={pending} onClick={handleSubmit}>
            Resume run
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="space-y-1">
          <Toggle
            checked={markStepDone}
            onChange={setMarkStepDone}
            label="Mark step done"
          />
          <p className="text-xs text-fg-subtle">
            On: you finished the stuck step, continue with the next one. Off: retry the stuck step.
          </p>
        </div>
        <Input
          label="New selector (optional)"
          mono
          value={newSelector}
          onChange={(event) => setNewSelector(event.target.value)}
          hint="Saved on the step and logged as a manual heal."
        />
      </div>
    </Modal>
  );
}
