import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { describe, expect, it } from "vitest";

import { App } from "../../App";
import type { HealDetail } from "../../api/types";
import { emptyPage, server } from "../../test/msw";
import { makeHeal } from "../../test/runFixtures";

function renderHeals() {
  window.history.replaceState(null, "", "/heals");
  return render(<App />);
}

const detail: HealDetail = {
  ...makeHeal(),
  pruned_dom: { token_estimate: 10, element_count: 1, lines: ['[1] input#email "Email"'] },
};

function useHealHandlers() {
  server.use(
    http.get("/api/heals", () => HttpResponse.json(emptyPage([makeHeal()]))),
    http.get("/api/heals/:id", () => HttpResponse.json(detail)),
  );
}

describe("HealsPage", () => {
  it("shows the empty state", async () => {
    renderHeals();
    expect(await screen.findByRole("heading", { name: "No heals yet" })).toBeInTheDocument();
  });

  it("shows an error state", async () => {
    server.use(
      http.get("/api/heals", () =>
        HttpResponse.json({ error: { code: "boom", message: "nope" } }, { status: 500 }),
      ),
    );
    renderHeals();
    expect(
      await screen.findByText("Couldn't load heal history", {}, { timeout: 3000 }),
    ).toBeInTheDocument();
  });

  it("labels each heal as a selector repair or a popup", async () => {
    server.use(
      http.get("/api/heals", () =>
        HttpResponse.json(
          emptyPage([makeHeal(), makeHeal({ id: "h-2", kind: "modal", old_selector: null })]),
        ),
      ),
    );
    renderHeals();
    expect(await screen.findByRole("columnheader", { name: "Kind" })).toBeInTheDocument();
    expect(screen.getByText("Selector")).toBeInTheDocument();
    expect(screen.getByText("Popup")).toBeInTheDocument();
  });

  it("opens the diff drawer with old and new selectors, reason and confidence", async () => {
    const user = userEvent.setup();
    useHealHandlers();
    renderHeals();

    await user.click(await screen.findByRole("button", { name: /View heal diff/ }));

    const drawer = await screen.findByRole("dialog");
    expect(await within(drawer).findByText("input#email")).toBeInTheDocument();
    expect(within(drawer).getByText('input[type="email"]')).toBeInTheDocument();
    expect(within(drawer).getByText("Only email-type input in the form.")).toBeInTheDocument();
    expect(within(drawer).getByText("86%")).toBeInTheDocument();
  });

  it("rolls back a heal and confirms with a toast", async () => {
    const user = userEvent.setup();
    useHealHandlers();
    server.use(
      http.post("/api/heals/:id/rollback", () =>
        HttpResponse.json({ ...makeHeal(), rolled_back: true }),
      ),
    );
    renderHeals();
    await user.click(await screen.findByRole("button", { name: /View heal diff/ }));
    await user.click(await screen.findByRole("button", { name: "Roll back" }));
    expect(screen.queryByText("Heal rolled back")).not.toBeInTheDocument();
    const dialog = await screen.findByRole("dialog", { name: "Roll back this heal?" });
    await user.click(within(dialog).getByRole("button", { name: "Roll back" }));
    expect(await screen.findByText("Heal rolled back")).toBeInTheDocument();
  });

  it("shows a clear toast when rollback returns 409", async () => {
    const user = userEvent.setup();
    useHealHandlers();
    server.use(
      http.post("/api/heals/:id/rollback", () =>
        HttpResponse.json({ error: { code: "conflict", message: "newer heal" } }, { status: 409 }),
      ),
    );
    renderHeals();
    await user.click(await screen.findByRole("button", { name: /View heal diff/ }));
    await user.click(await screen.findByRole("button", { name: "Roll back" }));
    const dialog = await screen.findByRole("dialog", { name: "Roll back this heal?" });
    await user.click(within(dialog).getByRole("button", { name: "Roll back" }));
    expect(
      await screen.findByText("Can't roll back: step changed since this heal"),
    ).toBeInTheDocument();
  });
});
