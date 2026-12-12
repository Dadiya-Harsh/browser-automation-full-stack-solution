import { useState } from "react";

import type { ProfileRead } from "../../api/types";
import { Drawer } from "../../components/Drawer";
import { formatTimestamp } from "../../lib/formatters";
import { ProfileForm } from "./ProfileForm";

export type ProfileDrawerProps = {
  open: boolean;
  profile: ProfileRead | null;
  disableClose?: boolean;
  onClose: () => void;
  onRequestDelete?: (profile: ProfileRead) => void;
};

export function ProfileDrawer({
  open,
  profile,
  disableClose = false,
  onClose,
  onRequestDelete,
}: ProfileDrawerProps) {
  const [isSaving, setIsSaving] = useState(false);

  const subtitle = profile
    ? `${profile.field_count} ${profile.field_count === 1 ? "field" : "fields"} · Updated ${formatTimestamp(profile.updated_at)}`
    : "Create a reusable data profile for workflows and the extension.";

  function handleSafeClose() {
    if (isSaving || disableClose) {
      return;
    }
    onClose();
  }

  return (
    <Drawer
      open={open}
      onClose={handleSafeClose}
      title={profile ? profile.name : "New profile"}
      subtitle={subtitle}
      widthClass="w-full max-w-[540px]"
    >
      {open ? (
        <ProfileForm
          key={profile?.id ?? "new"}
          profile={profile}
          onClose={onClose}
          onRequestDelete={onRequestDelete}
          onPendingChange={setIsSaving}
        />
      ) : null}
    </Drawer>
  );
}
