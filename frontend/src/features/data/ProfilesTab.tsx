import { useState } from "react";
import { Plus, Search, Users } from "lucide-react";

import { useDeleteProfile, useProfiles } from "../../api/hooks/useProfiles";
import type { ProfileRead, ProfileType } from "../../api/types";
import { Button } from "../../components/Button";
import { Card } from "../../components/Card";
import { ConfirmDeleteModal } from "../../components/ConfirmDeleteModal";
import { EmptyState } from "../../components/EmptyState";
import { ErrorState } from "../../components/ErrorState";
import { Skeleton } from "../../components/Skeleton";
import { cn } from "../../lib/cn";
import { useDeleteWithForce } from "../../lib/useDeleteWithForce";
import { ProfileDrawer } from "./ProfileDrawer";
import { ProfilesTable } from "./ProfilesTable";
import { PAGE_SIZE, PROFILE_TYPE_OPTIONS } from "./profileConstants";

type TypeFilter = "all" | ProfileType;

const FILTER_OPTIONS: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All" },
  ...PROFILE_TYPE_OPTIONS,
];

export function ProfilesTab() {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [page, setPage] = useState(1);
  const [drawerState, setDrawerState] = useState<{
    open: boolean;
    profile: ProfileRead | null;
  }>({ open: false, profile: null });

  const trimmedQuery = searchQuery.trim();
  const profilesQuery = useProfiles({
    page,
    page_size: PAGE_SIZE,
    type: typeFilter === "all" ? undefined : typeFilter,
    q: trimmedQuery || undefined,
  });
  const deleteMutation = useDeleteProfile();

  const profiles = profilesQuery.data?.items ?? [];
  const totalCount = profilesQuery.data?.total ?? 0;
  const hasFilters = Boolean(trimmedQuery) || typeFilter !== "all";

  function closeDrawer() {
    setDrawerState({ open: false, profile: null });
  }

  const {
    deleteTarget,
    conflictMessage,
    openDeleteConfirm,
    closeDeleteConfirm,
    handleDelete,
  } = useDeleteWithForce<ProfileRead>({
    mutateAsync: deleteMutation.mutateAsync,
    isPending: deleteMutation.isPending,
    resourceLabel: "Profile",
    getItemName: (profile) => profile.name,
    onDeleted: (deleted) => {
      if (drawerState.profile?.id === deleted.id) {
        closeDrawer();
      }
      if (profiles.length === 1 && page > 1) {
        setPage((prev) => Math.max(1, prev - 1));
      }
    },
  });

  function handleSearchChange(nextValue: string) {
    setSearchQuery(nextValue);
    setPage(1);
  }

  function handleTypeFilterChange(nextType: TypeFilter) {
    setTypeFilter(nextType);
    setPage(1);
  }

  function openCreateDrawer() {
    setDrawerState({ open: true, profile: null });
  }

  function openEditDrawer(profile: ProfileRead) {
    setDrawerState({ open: true, profile });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-fg-subtle"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => handleSearchChange(event.target.value)}
              placeholder="Search profiles"
              aria-label="Search profiles"
              className="h-9 w-full rounded border border-border bg-panel pl-9 pr-3 text-sm text-fg placeholder:text-fg-subtle focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent"
            />
          </div>

          <div
            role="group"
            aria-label="Filter profiles by type"
            className="inline-flex flex-wrap items-center rounded-md border border-border bg-panel p-0.5"
          >
            {FILTER_OPTIONS.map((option) => {
              const isSelected = typeFilter === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => handleTypeFilterChange(option.value)}
                  className={cn(
                    "rounded px-2.5 py-1 text-xs font-medium transition-colors",
                    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                    isSelected ? "bg-subtle text-fg" : "text-fg-muted hover:text-fg",
                  )}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        <Button
          variant="primary"
          size="md"
          leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
          onClick={openCreateDrawer}
        >
          New profile
        </Button>
      </div>

      {profilesQuery.isLoading ? (
        <Card className="p-4">
          <div className="space-y-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
            <Skeleton className="h-11 w-full" />
          </div>
        </Card>
      ) : profilesQuery.isError ? (
        <ErrorState
          title="Couldn't load profiles"
          message={profilesQuery.error.message}
          code={profilesQuery.error.code}
          onRetry={() => void profilesQuery.refetch()}
        />
      ) : profiles.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" aria-hidden="true" />}
          title={hasFilters ? "No matching profiles" : "No profiles yet"}
          description={
            hasFilters
              ? "No profiles match your search or type filter."
              : "Create a profile manually or upload a document to extract fields automatically."
          }
          actions={
            hasFilters ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setSearchQuery("");
                  setTypeFilter("all");
                  setPage(1);
                }}
              >
                Clear filters
              </Button>
            ) : (
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" aria-hidden="true" />}
                onClick={openCreateDrawer}
              >
                New profile
              </Button>
            )
          }
        />
      ) : (
        <ProfilesTable
          profiles={profiles}
          selectedId={drawerState.open ? (drawerState.profile?.id ?? null) : null}
          page={page}
          pageSize={PAGE_SIZE}
          total={totalCount}
          onPageChange={setPage}
          onSelect={openEditDrawer}
        />
      )}

      <ProfileDrawer
        open={drawerState.open}
        profile={drawerState.profile}
        disableClose={Boolean(deleteTarget)}
        onClose={closeDrawer}
        onRequestDelete={openDeleteConfirm}
      />

      <ConfirmDeleteModal
        open={Boolean(deleteTarget)}
        onClose={closeDeleteConfirm}
        title="Delete profile?"
        description={deleteTarget ? `Remove "${deleteTarget.name}" from profiles.` : ""}
        conflictMessage={conflictMessage}
        onConfirm={() => void handleDelete(false)}
        onConfirmForce={() => void handleDelete(true)}
        isPending={deleteMutation.isPending}
      />
    </div>
  );
}
