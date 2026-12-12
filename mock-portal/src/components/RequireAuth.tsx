import { Navigate, Outlet } from "react-router-dom";

import { ROUTES } from "../config";
import { isLoggedIn } from "../lib/session";

export function RequireAuth() {
  return isLoggedIn() ? <Outlet /> : <Navigate to={ROUTES.login} replace />;
}
