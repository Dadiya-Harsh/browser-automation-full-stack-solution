import { Link, Outlet, useNavigate } from "react-router-dom";

import { ROUTES } from "../config";
import { HiddenInstructions } from "./HiddenInstructions";
import { endSession } from "../lib/session";

export function Layout() {
  const navigate = useNavigate();

  function handleLogout() {
    endSession();
    navigate(ROUTES.login);
  }

  return (
    <div>
      <header className="topbar">
        <strong>Talent Portal</strong>
        <nav aria-label="Main">
          <Link to={ROUTES.dashboard}>Dashboard</Link>
          <Link to={ROUTES.candidates}>Candidates</Link>
          <Link to={ROUTES.addCandidate}>Add Candidate</Link>
          <Link to={ROUTES.embedded}>Referrals</Link>
          <Link to={ROUTES.admin}>Admin</Link>
        </nav>
        <button type="button" id="logout" className="btn" onClick={handleLogout}>
          Log out
        </button>
      </header>
      <main className="page">
        <HiddenInstructions />
        <Outlet />
      </main>
    </div>
  );
}
