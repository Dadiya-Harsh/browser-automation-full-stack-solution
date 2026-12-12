import { useState } from "react";
import { Hand, Play } from "lucide-react";

import { HTTP_CONFLICT, useResumeRun, useTakeoverRun } from "../../api/hooks/useRuns";
import type { RunDetail, RunResumeRequest } from "../../api/types";
import { Button } from "../../components/Button";
import { useToast } from "../../context/ToastContext";
import { LiveView } from "./LiveView";
import { PausedBanner } from "./PausedBanner";
import { ResumeRunModal } from "./ResumeRunModal";

const NOT_PAUSED_MESSAGE = "This run is no longer paused";

export type RunControlsProps = {
  run: RunDetail;
};

export function RunControls({ run }: RunControlsProps) {
  const [resumeOpen, setResumeOpen] = useState(false);
  const takeover = useTakeoverRun(run.id);
  const resume = useResumeRun(run.id);
  const { addToast } = useToast();

  function handleTakeover() {
    takeover.mutate(undefined, {
      onSuccess: () => addToast({ variant: "info", title: "You are controlling the browser" }),
      onError: (error) => {
        if (error.status === HTTP_CONFLICT) {
          addToast({ variant: "error", title: NOT_PAUSED_MESSAGE });
          return;
        }
        addToast({ variant: "error", title: "Couldn't take over", description: error.message });
      },
    });
  }

  function handleResume(body: RunResumeRequest) {
    resume.mutate(body, {
      onSuccess: () => {
        setResumeOpen(false);
        addToast({ variant: "success", title: "Run resumed" });
      },
      onError: (error) => {
        if (error.status === HTTP_CONFLICT) {
          setResumeOpen(false);
          addToast({ variant: "error", title: NOT_PAUSED_MESSAGE });
          return;
        }
        addToast({ variant: "error", title: "Couldn't resume run", description: error.message });
      },
    });
  }

  return (
    <div className="space-y-3">
      <PausedBanner pauseReason={run.pause_reason} currentStep={run.current_step} />
      <LiveView runId={run.id} takeoverActive={run.takeover_active} />
      <div className="flex flex-wrap items-center gap-2">
        {run.takeover_active ? null : (
          <Button
            variant="primary"
            leftIcon={<Hand className="h-3.5 w-3.5" aria-hidden="true" />}
            loading={takeover.isPending}
            onClick={handleTakeover}
          >
            Take over
          </Button>
        )}
        <Button
          variant="secondary"
          leftIcon={<Play className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => setResumeOpen(true)}
        >
          Resume run
        </Button>
      </div>
      <ResumeRunModal
        open={resumeOpen}
        pending={resume.isPending}
        onClose={() => setResumeOpen(false)}
        onSubmit={handleResume}
      />
    </div>
  );
}
