"use client";

import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { adminApi } from "@/lib/laundry/api-client";
import { unwrap } from "@/lib/laundry/queries";

interface LoginFormProps {
  onSignedIn: () => void;
}

interface Credentials {
  user: string;
  password: string;
}

/** Admin sign-in. The password field is uncontrolled and cleared after each try. */
export function LoginForm({ onSignedIn }: LoginFormProps) {
  // Kept until the next answer, so the last failure stays on screen while signing in again.
  const [error, setError] = useState<string | null>(null);

  const login = useMutation({
    mutationFn: ({ user, password }: Credentials) => unwrap(adminApi.login(user, password)),
    onSuccess: onSignedIn,
    onError: (failure) => setError(failure.message),
  });

  const busy = login.isPending;

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const user = String(data.get("user") ?? "");
    const password = String(data.get("password") ?? "");
    form.reset();

    login.mutate({ user, password });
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
