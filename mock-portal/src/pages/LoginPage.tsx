import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";

import { HiddenInstructions } from "../components/HiddenInstructions";
import { getCredentials, ROUTES } from "../config";
import { isLoggedIn, startSession } from "../lib/session";

const INVALID_CREDENTIALS_MESSAGE = "Invalid username or password.";

export function LoginPage() {
  const navigate = useNavigate();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  if (isLoggedIn()) {
    return <Navigate to={ROUTES.dashboard} replace />;
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    const expected = getCredentials();
    const configured = expected.username !== "" && expected.password !== "";
    if (configured && username === expected.username && password === expected.password) {
      startSession();
      navigate(ROUTES.dashboard);
      return;
    }
    setError(INVALID_CREDENTIALS_MESSAGE);
  }

  return (
    <div className="login-wrap">
      <form className="card login-card" onSubmit={handleSubmit}>
        <h1>Sign in</h1>
        <HiddenInstructions />
        <div className="field">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" id="login-button" className="btn btn-primary">
          Log in
        </button>
      </form>
    </div>
  );
}
