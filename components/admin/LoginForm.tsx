"use client";

import { useState } from "react";
import { adminApi } from "@/lib/laundry/api-client";

interface LoginFormProps {
  onSignedIn: () => void;
}

/** Admin sign-in. The password field is uncontrolled and cleared after each try. */
export function LoginForm({ onSignedIn }: LoginFormProps) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const user = String(data.get("user") ?? "");
    const password = String(data.get("password") ?? "");
    form.reset();

    setBusy(true);
    const result = await adminApi.login(user, password);
    setBusy(false);

    if (result.ok) onSignedIn();
    else setError(result.error.message);
  };

  return (
    <section className="panel login" aria-labelledby="login-title">
      <h2 id="login-title">관리자 로그인</h2>
      <form className="stack" onSubmit={handleSubmit}>
        <label>
          아이디
          <input name="user" autoComplete="username" required maxLength={200} />
        </label>
        <label>
          비밀번호
          <input name="password" type="password" autoComplete="current-password" required maxLength={200} />
        </label>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? "확인 중…" : "로그인"}
        </button>
      </form>
      <p className="feedback" role="alert">
        {error}
      </p>
    </section>
  );
}
