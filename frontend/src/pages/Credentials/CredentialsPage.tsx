import { useState } from "react";
import { KeyRound, Plus } from "lucide-react";
import { useSearchParams } from "react-router-dom";

import { useCredentials, useDeleteCredential } from "../../api/hooks/useCredentials";
import type { CredentialRead } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { CredentialModal } from "../../features/credentials/CredentialModal";
import { CredentialsTable } from "../../features/credentials/CredentialsTable";
import { PAGE_SIZE } from "../../features/data/profileConstants";
import { useDeleteWithForce } from "../../lib/useDeleteWithForce";

export function CredentialsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const isNewFromQuery = searchParams.get("action") === "new";
  const [page, setPage] = useState(1);

  const [modalState, setModalState] = useState<{
    open: boolean;
    credential: CredentialRead | null;
  }>({ open: isNewFromQuery, credential: null });

  const credentialsQuery = useCredentials({ page, page_size: PAGE_SIZE });
  const deleteMutation = useDeleteCredential();

  const credentials = credentialsQuery.data?.items ?? [];
  const totalCount = credentialsQuery.data?.total ?? 0;
  const isModalOpen = modalState.open || isNewFromQuery;

  const {
    deleteTarget,
    conflictMessage,
    openDeleteConfirm,
    closeDeleteConfirm,
    handleDelete,
  } = useDeleteWithForce<CredentialRead>({
    mutateAsync: deleteMutation.mutateAsync,
    isPending: deleteMutation.isPending,
    resourceLabel: "Credential",
    getItemName: (credential) => credential.name,
    onDeleted: () => {
      if (credentials.length === 1 && page > 1) {
        setPage((prev) => Math.max(1, prev - 1));
      }
    },
  });

  function openAddModal() {
    setModalState({ open: true, credential: null });
  }

  function openEditModal(credential: CredentialRead) {
    if (isNewFromQuery) {
      setSearchParams({});
    }
    setModalState({ open: true, credential });
  }

  function closeModal() {
    setModalState({ open: false, credential: null });
    if (isNewFromQuery) {
      setSearchParams({});
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-fg-muted">
          Portal logins used by workflows. The extension never sees these.
        </p>
        <Button
          variant="primary"
          size="md"
          leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={openAddModal}
        >
          Add credential
        </Button>
      </div>

      {credentialsQuery.isLoading ? (
        <Card className="p-4">
          <div className="space-y-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        </Card>
      ) : credentialsQuery.isError ? (
        <ErrorState
          title="Couldn't load credentials"
          message={credentialsQuery.error.message}
          code={credentialsQuery.error.code}
          onRetry={() => void credentialsQuery.refetch()}
        />
      ) : credentials.length === 0 ? (
        <EmptyState
          icon={<KeyRound className="h-5 w-5" aria-hidden="true" />}
          title="No credentials saved yet"
          description="Store portal logins securely with Fernet encryption so workflows can sign in automatically."
          actions={
            <Button
              variant="primary"
              size="sm"
              leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
              onClick={openAddModal}
            >
              Add credential
            </Button>
          }
        />
      ) : (
        <CredentialsTable
          credentials={credentials}
          page={page}
          pageSize={PAGE_SIZE}
          total={totalCount}
          onPageChange={setPage}
          onEdit={openEditModal}
          onDelete={openDeleteConfirm}
        />
      )}

      <CredentialModal
        open={isModalOpen}
        credential={modalState.credential}
        onClose={closeModal}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteConfirm}
        title="Delete credential?"
        description={
          deleteTarget
            ? `Remove "${deleteTarget.name}" from saved credentials.`
            : ""
        }
        conflictMessage={conflictMessage}
        onConfirm={() => void handleDelete(false)}
        onConfirmForce={() => void handleDelete(true)}
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
