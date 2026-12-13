import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { App } from "../../App";
import { TEST_USER, server } from "../../test/msw";

const SECRET_CODE = "cx_secret123";
const DONE_URL = `/connect-extension/done?code=${SECRET_CODE}`;

function renderAt(path: string) {
  window.history.replaceState(null, "", path);
  return render(<App />);
}

function approveSuccess(onBody?: (body: unknown) => void) {
  return http.post("/api/extension/connect/approve", async ({ request }) => {
    onBody?.(await request.json());
    return HttpResponse.json({
      code: SECRET_CODE,
      expires_at: "2026-12-13T10:01:00Z",
      redirect_url: DONE_URL,
    });
  });
}

function apiError(status: number, code: string, message: string) {
  return http.post("/api/extension/connect/approve", () =>
    HttpResponse.json({ error: { code, message } }, { status }),
  );
}

describe("ConnectExtensionPage", () => {
  it("shows the account, device and both permission lists", async () => {
    renderAt("/connect-extension?device=%20Work%20laptop%20");

    expect(
      await screen.findByRole("heading", {
        name: "AutoFill Agent extension wants to access your profiles",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(`Signed in as ${TEST_USER.email} · Demo workspace`)).toBeInTheDocument();
    expect(screen.getByText("Work laptop")).toBeInTheDocument();
    expect(screen.getByText("Read your saved profiles")).toBeInTheDocument();
    expect(screen.getByText("Save mapping logs after each fill")).toBeInTheDocument();
    expect(screen.getByText("See your credentials")).toBeInTheDocument();
    expect(screen.getByText("Start or cancel runs")).toBeInTheDocument();
    expect(
      screen.getByText("You can disconnect it any time from Extension in the dashboard."),
    ).toBeInTheDocument();
  });

  it("falls back to the default device name and caps long names", async () => {
    renderAt(`/connect-extension?device=${"a".repeat(150)}`);
    expect(await screen.findByText("a".repeat(100))).toBeInTheDocument();
  });

  it("uses the default device name when none is given", async () => {
    renderAt("/connect-extension");
    expect(await screen.findByText("Chrome extension")).toBeInTheDocument();
  });

  it("posts the device name on Allow and navigates to the redirect url", async () => {
    const user = userEvent.setup();
    let body: unknown = null;
    server.use(approveSuccess((b) => (body = b)));

    renderAt("/connect-extension?device=Work%20laptop");
    await user.click(await screen.findByRole("button", { name: "Allow" }));

    expect(
      await screen.findByRole("heading", { name: "Connected. You can close this tab." }),
    ).toBeInTheDocument();
    expect(body).toEqual({ device_name: "Work laptop" });
    expect(window.location.pathname + window.location.search).toBe(DONE_URL);
  });

  it("sends one request when Allow is double clicked", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(approveSuccess(() => (calls += 1)));

    renderAt("/connect-extension");
    await user.dblClick(await screen.findByRole("button", { name: "Allow" }));

    await screen.findByRole("heading", { name: "Connected. You can close this tab." });
    expect(calls).toBe(1);
  });

  it("shows the error and lets the user retry", async () => {
    const user = userEvent.setup();
    server.use(apiError(500, "internal_error", "Something broke"));

    renderAt("/connect-extension");
    await user.click(await screen.findByRole("button", { name: "Allow" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Something broke");

    server.use(approveSuccess());
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(
      await screen.findByRole("heading", { name: "Connected. You can close this tab." }),
    ).toBeInTheDocument();
  });

  it("explains rate limiting", async () => {
    const user = userEvent.setup();
    server.use(apiError(429, "rate_limited", "slow down"));

    renderAt("/connect-extension");
    await user.click(await screen.findByRole("button", { name: "Allow" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Too many connection attempts");
  });

  it("explains an expired session on 401", async () => {
    const user = userEvent.setup();
    server.use(apiError(401, "unauthorized", "Not authenticated"));

    renderAt("/connect-extension");
    await user.click(await screen.findByRole("button", { name: "Allow" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("session has expired");
  });

  it("does not follow an off-site redirect url", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/extension/connect/approve", () =>
        HttpResponse.json({
          code: SECRET_CODE,
          expires_at: "2026-12-13T10:01:00Z",
          redirect_url: "//evil.example/steal",
        }),
      ),
    );

    renderAt("/connect-extension");
    await user.click(await screen.findByRole("button", { name: "Allow" }));

    await waitFor(() => expect(screen.getByRole("button", { name: "Allow" })).toBeEnabled());
    expect(window.location.pathname).toBe("/connect-extension");
  });

  it("cancels to the extension page without calling the API", async () => {
    const user = userEvent.setup();
    let calls = 0;
    server.use(approveSuccess(() => (calls += 1)));

    renderAt("/connect-extension");
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(window.location.pathname).toBe("/extension"));
    expect(calls).toBe(0);
  });

  it("signs in first and returns to the connect page with the query intact", async () => {
    const user = userEvent.setup();
    let signedIn = false;
    server.use(
      http.get("/api/auth/me", () =>
        signedIn
          ? HttpResponse.json(TEST_USER)
          : HttpResponse.json(
              { error: { code: "unauthorized", message: "Not authenticated" } },
              { status: 401 },
            ),
      ),
      http.post("/api/auth/login", () => {
        signedIn = true;
        return HttpResponse.json({ user: TEST_USER });
      }),
    );

    renderAt("/connect-extension?device=Work%20laptop");
    await user.type(await screen.findByLabelText("Email"), "user@example.com");
    await user.type(screen.getByLabelText("Password"), "test-password");
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(
      await screen.findByRole("heading", {
        name: "AutoFill Agent extension wants to access your profiles",
      }),
    ).toBeInTheDocument();
    expect(window.location.pathname + window.location.search).toBe(
      "/connect-extension?device=Work%20laptop",
    );
  });
});

describe("ConnectDonePage", () => {
  it("shows the success message, keeps the code in the URL and never renders it", async () => {
    renderAt(DONE_URL);

    expect(
      await screen.findByRole("heading", { name: "Connected. You can close this tab." }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Open a form page and click the AutoFill Agent icon to fill it from a profile.",
      ),
    ).toBeInTheDocument();
    expect(window.location.search).toBe(`?code=${SECRET_CODE}`);
    expect(document.body.textContent).not.toContain(SECRET_CODE);
    expect(document.querySelector('meta[name="referrer"]')).toHaveAttribute(
      "content",
      "no-referrer",
    );
  });

  it("sends unauthenticated visitors to sign in", async () => {
    server.use(
      http.get("/api/auth/me", () =>
        HttpResponse.json(
          { error: { code: "unauthorized", message: "Not authenticated" } },
          { status: 401 },
        ),
      ),
    );

    renderAt(DONE_URL);

    expect(
      await screen.findByRole("heading", { name: "Sign in to AutoFill Agent" }),
    ).toBeInTheDocument();
  });
});
