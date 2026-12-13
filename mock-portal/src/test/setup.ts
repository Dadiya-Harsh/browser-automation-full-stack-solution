import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach } from "vitest";

import { TEST_PASSWORD, TEST_USERNAME } from "./testCredentials";

beforeEach(() => {
  window.__PORTAL_CONFIG__ = { username: TEST_USERNAME, password: TEST_PASSWORD };
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  document.cookie = "portal_session=; max-age=0; path=/";
});
