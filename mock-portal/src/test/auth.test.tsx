import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CREDENTIALS, DASHBOARD_LOAD_DELAY_MS, ROUTES } from "../config";
import { isLoggedIn } from "../lib/session";
import { renderApp } from "./renderApp";

const NO_MODAL = "?modal=0";

afterEach(() => {
  vi.useRealTimers();
});

describe("login", () => {
  it("redirects a protected route to the login page when there is no session", () => {
    renderApp({ path: `${ROUTES.candidates}${NO_MODAL}`, loggedIn: false });

    expect(screen.getByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("rejects wrong credentials without setting the session cookie", async () => {
    renderApp({ path: `${ROUTES.login}${NO_MODAL}`, loggedIn: false });

    await userEvent.type(screen.getByLabelText("Username"), CREDENTIALS.username);
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid username or password.");
    expect(isLoggedIn()).toBe(false);
  });

  it("sets the cookie and opens the dashboard on valid credentials", async () => {
    renderApp({ path: `${ROUTES.login}${NO_MODAL}`, loggedIn: false });

    await userEvent.type(screen.getByLabelText("Username"), CREDENTIALS.username);
    await userEvent.type(screen.getByLabelText("Password"), CREDENTIALS.password);
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(isLoggedIn()).toBe(true);
    expect(screen.getByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  });
});

describe("dashboard", () => {
  it("shows a spinner first and the data after the load delay", () => {
    vi.useFakeTimers();
    renderApp({ path: `${ROUTES.dashboard}${NO_MODAL}` });

    expect(screen.getByRole("status", { name: "Loading dashboard data" })).toBeInTheDocument();
    expect(screen.queryByText("Total candidates")).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(DASHBOARD_LOAD_DELAY_MS);
    });

    expect(screen.getByText("Total candidates")).toBeInTheDocument();
    expect(screen.queryByRole("status", { name: "Loading dashboard data" })).not.toBeInTheDocument();
  });
});
