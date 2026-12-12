import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";

import { App } from "../App";
import { startSession } from "../lib/session";

type RenderOptions = { path: string; loggedIn?: boolean };

export function renderApp({ path, loggedIn = true }: RenderOptions) {
  if (loggedIn) startSession();
  return render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}
