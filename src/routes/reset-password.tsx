import { Link, createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Btn, Field, TextInput } from "@/components/admin/shared";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Set a New Password — Kuragawa Clips" },
      {
        name: "description",
        content: "Set a new password for your Kuragawa Clips admin account.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:title", content: "Set a New Password — Kuragawa Clips" },
      { property: "og:description", content: "Update your Kuragawa Clips admin password." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const [checking, setChecking] = useState(true);
  const [recoveryReady, setRecoveryReady] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const isRecoveryLink =
      new URLSearchParams(window.location.hash.slice(1)).get("type") === "recovery";
    if (!isRecoveryLink) {
      setChecking(false);
      return;
    }

    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (active && session && (event === "PASSWORD_RECOVERY" || event === "SIGNED_IN")) {
        setRecoveryReady(true);
      }
    });

    void supabase.auth.getSession().then(({ data: sessionData }) => {
      if (!active) return;
      setRecoveryReady(!!sessionData.session);
      setChecking(false);
    }).catch(() => {
      if (!active) return;
      setRecoveryReady(false);
      setChecking(false);
    });

    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const savePassword = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const { error: updateError } = await supabase.auth.updateUser({ password });
      if (updateError) setError(updateError.message);
      else setComplete(true);
    } catch {
      setError("Could not update your password. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center px-4 py-16">
      <p className="eyebrow">Admin account</p>
      <h1 className="mt-2 font-display text-2xl font-bold">Set a new password</h1>

      {complete ? (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-primary-soft">Your password has been updated.</p>
          <Link to="/admin" className="inline-flex text-sm text-foreground underline underline-offset-4">
            Continue to admin
          </Link>
        </div>
      ) : checking ? (
        <p className="mt-4 text-sm text-muted-foreground">Checking your reset link…</p>
      ) : recoveryReady ? (
        <form className="mt-6 space-y-4" onSubmit={(event) => void savePassword(event)}>
          <Field label="New password">
            <TextInput
              type="password"
              autoComplete="new-password"
              required
              minLength={6}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
          </Field>
          <Field label="Confirm new password">
            <TextInput
              type="password"
              autoComplete="new-password"
              required
              minLength={6}
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </Field>
          {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
          <Btn type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save new password"}
          </Btn>
        </form>
      ) : (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-muted-foreground">
            This password reset link is invalid or expired. Request a fresh link from the admin sign-in page.
          </p>
          <Link to="/admin" className="inline-flex text-sm text-foreground underline underline-offset-4">
            Return to admin sign in
          </Link>
        </div>
      )}
    </main>
  );
}