import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button } from "./Button";
import { Drawer } from "./Drawer";

describe("Drawer", () => {
  it("renders dialog semantics and closes on Escape", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <Drawer
        open
        onClose={onClose}
        title="Edit step"
        footer={<Button onClick={onClose}>Close</Button>}
      >
        <input aria-label="Selector" />
      </Drawer>,
    );

    expect(screen.getByRole("dialog", { name: "Edit step" })).toBeInTheDocument();
    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
