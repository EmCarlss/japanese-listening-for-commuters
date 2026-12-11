import { useState } from "react";
import { api, ApiError } from "../app/api.ts";
import { format, useLabels } from "../app/i18n.ts";

export function LoginScreen({ onSignedIn }: { onSignedIn: () => void }) {
  const labels = useLabels();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api.login(password);
      setPassword("");
      onSignedIn();
    } catch (failure) {
      if (failure instanceof ApiError) {
        if (failure.code === "TOO_MANY_ATTEMPTS") {
          const seconds = Number(failure.details.retryAfterSeconds ?? 900);
          setError(format(labels.tooManyAttempts, { minutes: Math.max(1, Math.ceil(seconds / 60)) }));
        } else if (failure.code === "INVALID_PASSWORD") setError(labels.wrongPassword);
        else if (failure.code === "NOT_CONFIGURED") setError(labels.loginNotConfigured);
        else if (failure.offline) setError(labels.offline);
        else setError(failure.message);
      } else {
        setError(labels.offline);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login">
      <div className="login-card">
        <img className="app-mark" src="/icons/icon-192.png" alt="" />
        <h1>{labels.appName}</h1>
        <p className="motto">{labels.motto}</p>
        <form onSubmit={submit}>
          <label className="sr-only" htmlFor="password">{labels.password}</label>
          <input
            id="password"
            className="field"
            type="password"
            autoComplete="current-password"
            placeholder={labels.password}
            value={password}
            onChange={event => setPassword(event.target.value)}
            autoFocus
          />
          <button type="submit" className="button primary block" disabled={!password || busy}>{busy ? labels.signingIn : labels.signIn}</button>
          <p className="status-line" role="alert" data-tone="error">{error ?? ""}</p>
        </form>
      </div>
    </main>
  );
}
