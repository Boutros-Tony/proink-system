"use client";

import { Check, Eye, EyeOff, KeyRound, Loader2, Mail, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type AccountSettingsProps = {
  userId: string;
  initialDisplayName: string;
  initialEmail: string;
  initialPendingEmail: string | null;
  role: string | null;
  embedded?: boolean;
};

type Status = {
  tone: "success" | "error" | "info";
  text: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 6;

function initialsFor(name: string, email: string) {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return `${words[0][0]}${words[1][0]}`.toUpperCase();
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  const handle = email.split("@")[0]?.trim() ?? "";
  return handle ? handle.slice(0, 2).toUpperCase() : "?";
}

function StatusNotice({ status }: { status: Status | null }) {
  if (!status) return <span />;
  if (status.tone === "error") {
    return (
      <p role="alert" className="text-xs text-danger">
        {status.text}
      </p>
    );
  }
  if (status.tone === "success") {
    return (
      <p role="status" className="inline-flex items-center gap-1.5 text-xs font-medium text-success">
        <Check size={14} strokeWidth={2.5} aria-hidden="true" />
        {status.text}
      </p>
    );
  }
  return (
    <p role="status" className="text-xs text-muted">
      {status.text}
    </p>
  );
}

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder: string;
  disabled: boolean;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <label htmlFor={id} className="block text-xs font-medium text-muted">
      {label}
      <span className="relative mt-1.5 block">
        <input
          id={id}
          type={visible ? "text" : "password"}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          disabled={disabled}
          className="field pr-10"
        />
        <button
          type="button"
          onClick={() => setVisible((current) => !current)}
          disabled={disabled}
          aria-label={visible ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          className="absolute top-1/2 right-1.5 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-muted transition-colors hover:bg-raised hover:text-ink disabled:opacity-40"
        >
          {visible ? <EyeOff size={15} aria-hidden="true" /> : <Eye size={15} aria-hidden="true" />}
        </button>
      </span>
    </label>
  );
}

export function AccountSettings({ userId, initialDisplayName, initialEmail, initialPendingEmail, role, embedded = false }: AccountSettingsProps) {
  const router = useRouter();

  const [savedName, setSavedName] = useState(initialDisplayName);
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [savingName, setSavingName] = useState(false);
  const [nameStatus, setNameStatus] = useState<Status | null>(null);

  const [savedEmail, setSavedEmail] = useState(initialEmail);
  const [email, setEmail] = useState(initialEmail);
  const [pendingEmail, setPendingEmail] = useState<string | null>(initialPendingEmail);
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailStatus, setEmailStatus] = useState<Status | null>(null);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState<Status | null>(null);

  useEffect(() => {
    let active = true;
    const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const searchParams = new URLSearchParams(window.location.search);
    const callbackMessage = hashParams.get("message") ?? searchParams.get("message");
    const callbackError = hashParams.get("error_description") ?? searchParams.get("error_description");
    const hasCallback = Boolean(callbackMessage || callbackError || hashParams.has("access_token") || searchParams.has("code"));
    if (!hasCallback) return;

    void (async () => {
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      if (!active) return;

      const latestEmail = data.user?.email ?? initialEmail;
      const latestPending =
        typeof data.user?.new_email === "string" && data.user.new_email.trim() && data.user.new_email.toLowerCase() !== latestEmail.toLowerCase()
          ? data.user.new_email.trim()
          : null;

      if (latestEmail !== initialEmail) {
        setSavedEmail(latestEmail);
        setEmail(latestEmail);
        setPendingEmail(latestPending);
        setEmailStatus({ tone: "success", text: "Email updated." });
        router.refresh();
      } else {
        setPendingEmail(latestPending);
        if (callbackError) {
          setEmailStatus({ tone: "error", text: callbackError });
        } else if (callbackMessage) {
          setEmailStatus({ tone: "info", text: callbackMessage });
        }
      }
      window.history.replaceState(null, "", window.location.pathname);
    })();

    return () => {
      active = false;
    };
  }, [initialEmail, router]);

  async function saveDisplayName(event: FormEvent) {
    event.preventDefault();
    const nextName = displayName.trim();
    if (!nextName) {
      setNameStatus({ tone: "error", text: "Enter a display name." });
      return;
    }
    if (nextName === savedName) return;

    setSavingName(true);
    setNameStatus(null);

    const supabase = createClient();
    const { error: profileError } = await supabase.from("studio_profiles").update({ full_name: nextName }).eq("id", userId);
    if (profileError) {
      setSavingName(false);
      setNameStatus({ tone: "error", text: profileError.message });
      return;
    }

    const { error: authError } = await supabase.auth.updateUser({
      data: { full_name: nextName, display_name: nextName, name: nextName },
    });
    if (authError) {
      setSavingName(false);
      setNameStatus({ tone: "error", text: authError.message });
      return;
    }

    setSavedName(nextName);
    setDisplayName(nextName);
    setSavingName(false);
    setNameStatus({ tone: "success", text: "Display name updated." });
    router.refresh();
  }

  async function saveEmail(event: FormEvent) {
    event.preventDefault();
    const nextEmail = email.trim();
    if (!EMAIL_PATTERN.test(nextEmail)) {
      setEmailStatus({ tone: "error", text: "Enter a valid email address." });
      return;
    }
    if (nextEmail.toLowerCase() === savedEmail.toLowerCase()) return;

    setSavingEmail(true);
    setEmailStatus(null);

    const supabase = createClient();
    const { data, error } = await supabase.auth.updateUser(
      { email: nextEmail },
      { emailRedirectTo: `${window.location.origin}/settings/account` },
    );

    if (error) {
      setSavingEmail(false);
      setEmailStatus({ tone: "error", text: error.message });
      return;
    }

    const updatedEmail = data.user?.email ?? savedEmail;
    const nextPending =
      typeof data.user?.new_email === "string" && data.user.new_email.trim() && data.user.new_email.toLowerCase() !== updatedEmail.toLowerCase()
        ? data.user.new_email.trim()
        : null;

    if (updatedEmail.toLowerCase() === nextEmail.toLowerCase() && !nextPending) {
      setSavedEmail(updatedEmail);
      setEmail(updatedEmail);
      setPendingEmail(null);
      setEmailStatus({ tone: "success", text: "Email updated." });
    } else {
      const target = nextPending ?? nextEmail;
      setSavedEmail(updatedEmail);
      setEmail(updatedEmail);
      setPendingEmail(target);
      setEmailStatus({
        tone: "info",
        text: `Confirmation sent. Check your inbox to confirm switching to ${target}.`,
      });
    }

    setSavingEmail(false);
    router.refresh();
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (!currentPassword) {
      setPasswordStatus({ tone: "error", text: "Enter your current password." });
      return;
    }
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordStatus({ tone: "error", text: `New password must be at least ${MIN_PASSWORD_LENGTH} characters.` });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordStatus({ tone: "error", text: "New passwords do not match." });
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordStatus({ tone: "error", text: "New password must be different from your current password." });
      return;
    }

    setSavingPassword(true);
    setPasswordStatus(null);

    const supabase = createClient();
    if (savedEmail) {
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: savedEmail,
        password: currentPassword,
      });
      if (verifyError) {
        setSavingPassword(false);
        setPasswordStatus({
          tone: "error",
          text: verifyError.message.toLowerCase().includes("invalid") ? "Current password is incorrect." : verifyError.message,
        });
        return;
      }
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      setSavingPassword(false);
      setPasswordStatus({ tone: "error", text: error.message });
      return;
    }

    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setSavingPassword(false);
    setPasswordStatus({ tone: "success", text: "Password updated." });
  }

  const nameChanged = displayName.trim().length > 0 && displayName.trim() !== savedName;
  const emailChanged = email.trim().length > 0 && email.trim().toLowerCase() !== savedEmail.toLowerCase();
  const passwordReady = currentPassword.length > 0 && newPassword.length > 0 && confirmPassword.length > 0;

  return (
    <div className={embedded ? "px-6 py-5 pb-8" : "mx-auto max-w-3xl px-8 pt-10 pb-20"}>
      {!embedded ? (
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight">Account</h2>
            <p className="mt-2 max-w-xl text-sm leading-6 text-muted">
              View and update your display name, sign-in email, and password.
            </p>
          </div>
        </header>
      ) : null}

      <div className={`${embedded ? "" : "mt-6"} flex items-center gap-3.5 rounded-2xl border border-line bg-panel px-5 py-4 shadow-soft`}>
        <span
          aria-hidden="true"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent-soft text-sm font-semibold text-accent"
        >
          {initialsFor(savedName, savedEmail)}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold text-ink">{savedName || "No display name set"}</p>
            {role ? (
              <span className="rounded-full bg-raised px-2 py-0.5 text-[11px] font-medium text-muted capitalize">{role}</span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted">{savedEmail}</p>
        </div>
      </div>

      <div className="mt-6 space-y-4">
        <section aria-labelledby="account-name-heading" className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
          <form onSubmit={(event) => void saveDisplayName(event)}>
            <div className="px-5 pt-5 pb-5">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">
                  <UserRound size={16} strokeWidth={1.9} aria-hidden="true" />
                </span>
                <div>
                  <h3 id="account-name-heading" className="text-sm font-semibold">
                    Display name
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">Shown in the studio and on your profile.</p>
                </div>
              </div>

              <label htmlFor="account-display-name" className="mt-4 block text-xs font-medium text-muted">
                Display name
                <input
                  id="account-display-name"
                  type="text"
                  maxLength={120}
                  autoComplete="name"
                  placeholder="Your name"
                  value={displayName}
                  disabled={savingName}
                  onChange={(event) => {
                    setDisplayName(event.target.value);
                    setNameStatus(null);
                  }}
                  className="field mt-1.5"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
              <StatusNotice status={nameStatus} />
              <button type="submit" disabled={savingName || !nameChanged} className="btn btn-primary">
                {savingName ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                {savingName ? "Saving…" : "Save name"}
              </button>
            </div>
          </form>
        </section>

        <section aria-labelledby="account-email-heading" className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
          <form onSubmit={(event) => void saveEmail(event)}>
            <div className="px-5 pt-5 pb-5">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">
                  <Mail size={16} strokeWidth={1.9} aria-hidden="true" />
                </span>
                <div>
                  <h3 id="account-email-heading" className="text-sm font-semibold">
                    Email
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">Used to sign in to the studio. Changing it sends a confirmation link.</p>
                </div>
              </div>

              <label htmlFor="account-email" className="mt-4 block text-xs font-medium text-muted">
                Email address
                <input
                  id="account-email"
                  type="email"
                  autoComplete="email"
                  placeholder="name@company.com"
                  value={email}
                  disabled={savingEmail}
                  onChange={(event) => {
                    setEmail(event.target.value);
                    setEmailStatus(null);
                  }}
                  className="field mt-1.5"
                />
              </label>

              {pendingEmail ? (
                <p className="mt-3 rounded-lg border border-accent-line bg-accent-soft px-3 py-2 text-xs text-ink">
                  Pending change to <span className="font-medium">{pendingEmail}</span>. Confirm the link in your inbox to finish updating your email.
                </p>
              ) : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
              <StatusNotice status={emailStatus} />
              <button type="submit" disabled={savingEmail || !emailChanged} className="btn btn-primary">
                {savingEmail ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                {savingEmail ? "Updating…" : "Update email"}
              </button>
            </div>
          </form>
        </section>

        <section aria-labelledby="account-password-heading" className="overflow-hidden rounded-2xl border border-line bg-panel shadow-soft">
          <form onSubmit={(event) => void savePassword(event)}>
            <div className="px-5 pt-5 pb-5">
              <div className="flex items-start gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-raised text-muted">
                  <KeyRound size={16} strokeWidth={1.9} aria-hidden="true" />
                </span>
                <div>
                  <h3 id="account-password-heading" className="text-sm font-semibold">
                    Password
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">Verify your current password before setting a new one.</p>
                </div>
              </div>

              <div className="mt-4 space-y-4">
                <PasswordField
                  id="account-current-password"
                  label="Current password"
                  value={currentPassword}
                  onChange={(value) => {
                    setCurrentPassword(value);
                    setPasswordStatus(null);
                  }}
                  autoComplete="current-password"
                  placeholder="Enter current password"
                  disabled={savingPassword}
                />

                <div className="grid gap-4 sm:grid-cols-2">
                  <PasswordField
                    id="account-new-password"
                    label="New password"
                    value={newPassword}
                    onChange={(value) => {
                      setNewPassword(value);
                      setPasswordStatus(null);
                    }}
                    autoComplete="new-password"
                    placeholder={`At least ${MIN_PASSWORD_LENGTH} characters`}
                    disabled={savingPassword}
                  />

                  <PasswordField
                    id="account-confirm-password"
                    label="Confirm new password"
                    value={confirmPassword}
                    onChange={(value) => {
                      setConfirmPassword(value);
                      setPasswordStatus(null);
                    }}
                    autoComplete="new-password"
                    placeholder="Repeat new password"
                    disabled={savingPassword}
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3">
              <StatusNotice status={passwordStatus} />
              <button type="submit" disabled={savingPassword || !passwordReady} className="btn btn-primary">
                {savingPassword ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : null}
                {savingPassword ? "Updating…" : "Update password"}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
