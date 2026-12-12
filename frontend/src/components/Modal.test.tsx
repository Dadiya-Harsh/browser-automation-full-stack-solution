import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./Button";
import { Modal } from "./Modal";

describe("Modal", () => {
  it("closes when Escape is pressed", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <Modal
        open
        onClose={onClose}
        title="Delete workflow?"
        footer={<Button onClick={onClose}>Cancel</Button>}
      >
        <p>Confirm removal</p>
      </Modal>,
    );

    expect(screen.getByRole("dialog", { name: "Delete workflow?" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("traps Tab focus inside the modal", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <Modal
        open
        onClose={onClose}
        title="Edit item"
        footer={
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="primary">Save</Button>
          </>
        }
      >
        <input aria-label="Name" />
      </Modal>,
    );

    const closeBtn = screen.getByRole("button", { name: "Close modal" });
    const input = screen.getByLabelText("Name");
    const cancelBtn = screen.getByRole("button", { name: "Cancel" });
    const saveBtn = screen.getByRole("button", { name: "Save" });

    expect(closeBtn).toHaveFocus();
    await user.tab();
    expect(input).toHaveFocus();
    await user.tab();
    expect(cancelBtn).toHaveFocus();
    await user.tab();
    expect(saveBtn).toHaveFocus();
    await user.tab();
    expect(closeBtn).toHaveFocus();
  });
});
