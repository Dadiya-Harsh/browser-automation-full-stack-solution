import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DASHBOARD_LOAD_DELAY_MS, ROUTES } from "../config";
import { isLoggedIn } from "../lib/session";
import { renderApp } from "./renderApp";
import { TEST_PASSWORD, TEST_USERNAME } from "./testCredentials";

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

    await userEvent.type(screen.getByLabelText("Username"), TEST_USERNAME);
    await userEvent.type(screen.getByLabelText("Password"), "wrong");
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid username or password.");
    expect(isLoggedIn()).toBe(false);
  });

  it("sets the cookie and opens the dashboard on valid credentials", async () => {
    renderApp({ path: `${ROUTES.login}${NO_MODAL}`, loggedIn: false });

    await userEvent.type(screen.getByLabelText("Username"), TEST_USERNAME);
    await userEvent.type(screen.getByLabelText("Password"), TEST_PASSWORD);
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));

    expect(isLoggedIn()).toBe(true);
    expect(screen.getByRole("heading", { name: "Dashboard" })).toBeInTheDocument();
  });
});

describe("login with missing config", () => {
  async function submit(username: string, password: string) {
    renderApp({ path: `${ROUTES.login}${NO_MODAL}`, loggedIn: false });
    if (username) await userEvent.type(screen.getByLabelText("Username"), username);
    if (password) await userEvent.type(screen.getByLabelText("Password"), password);
    await userEvent.click(screen.getByRole("button", { name: "Log in" }));
  }

  it("rejects empty input when the configured credentials are empty", async () => {
    window.__PORTAL_CONFIG__ = { username: "", password: "" };
    await submit("", "");

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid username or password.");
    expect(isLoggedIn()).toBe(false);
  });

  it("rejects when the config object is absent", async () => {
    delete window.__PORTAL_CONFIG__;
    await submit("", "");

    expect(isLoggedIn()).toBe(false);
  });

  it("rejects when only the password is configured and the username is left empty", async () => {
    window.__PORTAL_CONFIG__ = { username: "", password: TEST_PASSWORD };
    await submit("", TEST_PASSWORD);

    expect(isLoggedIn()).toBe(false);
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
