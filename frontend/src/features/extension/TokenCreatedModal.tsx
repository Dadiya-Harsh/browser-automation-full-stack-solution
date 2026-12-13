import { useState } from "react";
import { AlertTriangle, Copy } from "lucide-react";

import { Button } from "../../components/Button";
import { Modal } from "../../components/Modal";
import { useToast } from "../../context/ToastContext";

export type TokenCreatedModalProps = {
  tokenName: string;
  token: string;
  onClose: () => void;
};

export function TokenCreatedModal({ tokenName, token, onClose }: TokenCreatedModalProps) {
  const { addToast } = useToast();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(token);
      setCopied(true);
    } catch {
      addToast({
        variant: "error",
        title: "Couldn't copy",
        description: "Select the token text and copy it by hand.",
      });
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Token created"
      description={`Paste this into the extension's settings to connect it as ${tokenName}.`}
      maxWidthClass="max-w-[520px]"
      footer={<Button onClick={onClose}>I&apos;ve copied it</Button>}
    >
      <div className="flex items-center gap-2">
        <code
          aria-label="New API token"
          className="min-w-0 flex-1 select-all break-all rounded border border-border bg-subtle px-3 py-2 font-mono text-sm text-fg"
        >
          {token}
        </code>
        <Button
          variant="primary"
          leftIcon={<Copy className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={() => void handleCopy()}
        >
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <div
        role="note"
        className="mt-3 flex items-start gap-2.5 rounded-md border border-paused-border bg-paused-soft px-3 py-2.5 text-sm text-paused"
      >
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          This token won&apos;t be shown again. Copy it now. If you lose it, revoke it and create a
          new one.
        </span>
      </div>
    </Modal>
  );
}
