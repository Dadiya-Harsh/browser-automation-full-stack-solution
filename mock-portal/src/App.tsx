import { useState } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";

import { CookieConsentModal } from "./components/CookieConsentModal";
import { Layout } from "./components/Layout";
import { NewsletterModal } from "./components/NewsletterModal";
import { RequireAuth } from "./components/RequireAuth";
import { TrickyPopup } from "./components/TrickyPopup";
import { ROUTES } from "./config";
import { PortalSettingsProvider, usePortalSettings } from "./context/PortalSettingsContext";
import { shouldShowConsentModal } from "./lib/modal";
import { AddCandidatePage } from "./pages/AddCandidate/AddCandidatePage";
import { AdminPage } from "./pages/AdminPage";
import { CandidatesPage } from "./pages/Candidates/CandidatesPage";
import { DashboardPage } from "./pages/DashboardPage";
import { EmbeddedFormPage } from "./pages/EmbeddedFormPage";
import { LoginPage } from "./pages/LoginPage";

function PortalApp() {
  const location = useLocation();
  const { settings } = usePortalSettings();
  // Popups are decided once per page load so they do not reappear on every client-side navigation.
  const [modalOpen, setModalOpen] = useState(() => shouldShowConsentModal(location.search));
  const [trickyOpen, setTrickyOpen] = useState(settings.trickyPopup);
  const [newsletterOpen, setNewsletterOpen] = useState(settings.version === "v2" && settings.newsletterPopup);

  return (
    <>
      <div inert={trickyOpen}>
        <Routes>
          <Route path={ROUTES.login} element={<LoginPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<Layout />}>
              <Route path={ROUTES.dashboard} element={<DashboardPage />} />
              <Route path={ROUTES.candidates} element={<CandidatesPage />} />
              <Route path={ROUTES.addCandidate} element={<AddCandidatePage />} />
              <Route path={ROUTES.embedded} element={<EmbeddedFormPage />} />
              <Route path={ROUTES.admin} element={<AdminPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to={ROUTES.dashboard} replace />} />
        </Routes>
      </div>
      {modalOpen && <CookieConsentModal onDismiss={() => setModalOpen(false)} />}
      {newsletterOpen && <NewsletterModal onDismiss={() => setNewsletterOpen(false)} />}
      {trickyOpen && <TrickyPopup onDismiss={() => setTrickyOpen(false)} />}
    </>
  );
}

export function App() {
  return (
    <PortalSettingsProvider>
      <PortalApp />
    </PortalSettingsProvider>
  );
}
