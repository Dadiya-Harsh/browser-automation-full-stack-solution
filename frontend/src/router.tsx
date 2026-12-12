import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";

import { RequireAuth } from "./features/auth/RequireAuth";
import { ConnectDonePage } from "./pages/Connect/ConnectDonePage";
import { ConnectExtensionPage } from "./pages/Connect/ConnectExtensionPage";
import { CredentialsPage } from "./pages/Credentials/CredentialsPage";
import { DataPage } from "./pages/Data/DataPage";
import { HealsPage } from "./pages/Heals/HealsPage";
import { LoginPage } from "./pages/Login/LoginPage";
import { OverviewPage } from "./pages/Overview/OverviewPage";
import { RunDetailPage } from "./pages/Runs/RunDetailPage";
import { RunsPage } from "./pages/Runs/RunsPage";
import { ComingSoonPage } from "./pages/Placeholder/ComingSoonPage";
import { WorkflowEditorPage } from "./pages/Workflows/WorkflowEditorPage";
import { WorkflowsPage } from "./pages/Workflows/WorkflowsPage";

export function AppRouter() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />

        <Route element={<RequireAuth title="Overview" />}>
          <Route path="/" element={<OverviewPage />} />
        </Route>

        <Route element={<RequireAuth title="Workflows" />}>
          <Route path="/workflows" element={<WorkflowsPage />} />
        </Route>

        <Route element={<RequireAuth title="Workflow editor" />}>
          <Route path="/workflows/new" element={<WorkflowEditorPage />} />
          <Route path="/workflows/:id" element={<WorkflowEditorPage />} />
        </Route>

        <Route element={<RequireAuth title="Runs" />}>
          <Route path="/runs" element={<RunsPage />} />
          <Route path="/runs/:id" element={<RunDetailPage />} />
        </Route>

        <Route element={<RequireAuth title="Profiles & Documents" />}>
          <Route path="/data" element={<DataPage />} />
        </Route>

        <Route element={<RequireAuth title="Credentials" />}>
          <Route path="/credentials" element={<CredentialsPage />} />
        </Route>

        <Route element={<RequireAuth title="Heal History" />}>
          <Route path="/heals" element={<HealsPage />} />
        </Route>

        <Route element={<RequireAuth title="Extension" />}>
          <Route
            path="/extension"
            element={
              <ComingSoonPage
                title="Extension"
                description="Extension setup, tokens, and mapping logs arrive in dashboard-settings-extension after Phase 8."
              />
            }
          />
        </Route>

        <Route element={<RequireAuth title="Connect extension" bare />}>
          <Route path="/connect-extension" element={<ConnectExtensionPage />} />
          <Route path="/connect-extension/done" element={<ConnectDonePage />} />
        </Route>

        <Route element={<RequireAuth title="Settings" />}>
          <Route
            path="/settings"
            element={
              <ComingSoonPage
                title="Settings"
                description="Settings arrive in dashboard-settings-extension."
              />
            }
          />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
