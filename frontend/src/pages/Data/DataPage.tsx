import { useSearchParams } from "react-router-dom";

import { useDocuments } from "../../api/hooks/useDocuments";
import { useProfiles } from "../../api/hooks/useProfiles";
import { Tabs, type TabItem } from "../../components/Tabs";
import { DocumentReviewView } from "../../features/data/DocumentReviewView";
import { DocumentsTab } from "../../features/data/DocumentsTab";
import { ProfilesTab } from "../../features/data/ProfilesTab";

type DataTabId = "profiles" | "documents";

export function DataPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const rawTab = searchParams.get("tab");
  const action = searchParams.get("action");
  const reviewDocId = searchParams.get("review");

  const activeTab: DataTabId =
    reviewDocId || rawTab === "documents" || (action === "upload" && rawTab !== "profiles")
      ? "documents"
      : "profiles";

  const profilesCountQuery = useProfiles({ page: 1, page_size: 1, enabled: !reviewDocId });
  const documentsCountQuery = useDocuments({ page: 1, page_size: 1, enabled: !reviewDocId });

  const tabItems: TabItem<DataTabId>[] = [
    {
      id: "profiles",
      label: "Profiles",
      count: profilesCountQuery.data?.total,
    },
    {
      id: "documents",
      label: "Documents",
      count: documentsCountQuery.data?.total,
    },
  ];

  function handleTabChange(nextTab: DataTabId) {
    setSearchParams(nextTab === "documents" ? { tab: "documents" } : {});
  }

  function handleOpenReview(documentId: string) {
    setSearchParams({ tab: "documents", review: documentId });
  }

  function handleBackToDocuments() {
    setSearchParams({ tab: "documents" });
  }

  function handleSavedProfile() {
    setSearchParams({});
  }

  if (reviewDocId) {
    return (
      <DocumentReviewView
        documentId={reviewDocId}
        onBack={handleBackToDocuments}
        onSaved={handleSavedProfile}
      />
    );
  }

  return (
    <div className="space-y-6">
      <Tabs items={tabItems} activeId={activeTab} onChange={handleTabChange} />

      {activeTab === "documents" ? (
        <DocumentsTab
          highlightUpload={action === "upload"}
          onReview={handleOpenReview}
        />
      ) : (
        <ProfilesTab />
      )}
    </div>
  );
}
