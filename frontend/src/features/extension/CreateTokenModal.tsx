import { useState, type FormEvent } from "react";

import { useCreateToken } from "../../api/hooks/useTokens";
import { Button } from "../../components/Button";
import { Input } from "../../components/Input";
import { Modal } from "../../components/Modal";
import { useToast } from "../../context/ToastContext";

export const TOKEN_NAME_MAX_LENGTH = 100;

export type CreateTokenModalProps = {
  open: boolean;
  onClose: () => void;
  onCreated: (name: string, token: string) => void;
};

export function CreateTokenModal({ open, onClose, onCreated }: CreateTokenModalProps) {
  const { addToast } = useToast();
  const createToken = useCreateToken();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | undefined>();

  function handleClose() {
    if (createToken.isPending) {
      return;
    }
    setName("");
    setError(undefined);
    onClose();
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setError("Give the token a name so you can tell it apart later.");
      return;
    }
    if (trimmed.length > TOKEN_NAME_MAX_LENGTH) {
      setError(`Use ${TOKEN_NAME_MAX_LENGTH} characters or fewer.`);
      return;
    }
    setError(undefined);
    try {
      const created = await createToken.mutateAsync({ name: trimmed });
      // Drop the mutation result so the plain token is held only by the caller's state.
      createToken.reset();
      setName("");
      onCreated(created.name, created.token);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Couldn't create the token.";
      setError(message);
      addToast({ variant: "error", title: "Couldn't create token", description: message });
    }
  }

  return (
    <Modal open={open} onClose={handleClose} title="Create token" description="Name it after the browser or device that will use it.">
      <form onSubmit={(event) => void handleSubmit(event)} noValidate className="space-y-4">
        <Input
          label="Token name"
          placeholder="Alex laptop · Chrome"
          autoComplete="off"
          value={name}
          onChange={(event) => setName(event.target.value)}
          error={error}
        />
        <div className="flex justify-end gap-2">
          <Button onClick={handleClose} disabled={createToken.isPending}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={createToken.isPending}>
            Create token
          </Button>
        </div>
      </form>
    </Modal>
  );
}
