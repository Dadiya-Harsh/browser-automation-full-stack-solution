import { useState } from "react";

import type { CredentialRead } from "../../api/types";
import { Modal } from "../../components/Modal";
import { CredentialForm } from "./CredentialForm";

export type CredentialModalProps = {
  open: boolean;
  credential: CredentialRead | null;
  onClose: () => void;
};

export function CredentialModal({ open, credential, onClose }: CredentialModalProps) {
  const [isSaving, setIsSaving] = useState(false);

  function handleSafeClose() {
    if (isSaving) {
      return;
    }
    onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleSafeClose}
      title={credential ? "Edit credential" : "Add credential"}
      maxWidthClass="max-w-[480px]"
    >
      {open ? (
        <CredentialForm
          key={credential?.id ?? "new"}
          credential={credential}
          onClose={onClose}
          onPendingChange={setIsSaving}
        />
      ) : null}
    </Modal>
  );
}
