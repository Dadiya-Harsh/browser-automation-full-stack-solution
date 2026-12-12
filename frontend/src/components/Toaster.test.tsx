import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

import { ToastProvider, useToast } from "../context/ToastContext";
import { Toaster } from "./Toaster";

function ToastTrigger() {
  const { addToast } = useToast();
  return (
    <div>
      <button
        type="button"
        onClick={() => addToast({ variant: "success", title: "Workflow saved" })}
      >
        Show success
      </button>
      <button
        type="button"
        onClick={() =>
          addToast({
            variant: "error",
            title: "Couldn't start run",
            description: "Worker is offline.",
          })
        }
      >
        Show error
      </button>
    </div>
  );
}

describe("Toaster", () => {
  it("renders toasts and dismisses them when clicked", async () => {
    const user = userEvent.setup();

    render(
      <ToastProvider>
        <ToastTrigger />
        <Toaster />
      </ToastProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Show error" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Couldn't start run");

    await user.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
