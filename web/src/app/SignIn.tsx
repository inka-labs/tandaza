import { type FormEvent, useEffect, useRef, useState } from "react";
import { BrandBar } from "@/app/BrandBar";
import { useSessionContext } from "@/lib";
import { Button, Field, Form, FormActions, PasswordInput, TextInput } from "@/ui";

// The company's short name is not a secret and saves typing it every morning. Nothing else is kept.
const COMPANY_KEY = "tandaza.company";

function remembered(): string {
  try {
    return window.localStorage.getItem(COMPANY_KEY) ?? "";
  } catch {
    return ""; // a browser that refuses storage: the field just starts empty
  }
}

function remember(company: string): void {
  try {
    window.localStorage.setItem(COMPANY_KEY, company);
  } catch {
    // nothing to do: remembering is a convenience
  }
}

export function SignIn() {
  const { signIn, ended } = useSessionContext();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [company] = useState(remembered);
  const first = useRef<HTMLInputElement>(null);
  const second = useRef<HTMLInputElement>(null);

  useEffect(() => {
    document.title = "Sign in · Tandaza";
    // Start in the first field that still needs filling.
    (company ? second : first).current?.focus();
  }, [company]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    const data = new FormData(event.currentTarget);
    const tenant = String(data.get("tenant") ?? "")
      .trim()
      .toLowerCase();
    setBusy(true);
    setError(null);
    try {
      await signIn({
        tenant,
        email: String(data.get("email") ?? "").trim(),
        password: String(data.get("password") ?? ""),
      });
      remember(tenant);
    } catch (problem) {
      setError(problem);
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh">
      <BrandBar />
      <main className="mx-auto w-full max-w-sm px-4 pt-12 pb-16 sm:pt-20">
        <h1 className="text-2xl font-bold tracking-[-0.01em]">Sign in</h1>
        <p className="mt-1 mb-6 text-ink-2">
          {ended === "password-changed"
            ? "Your password has been changed. Sign in with the new one."
            : ended === "expired"
              ? "Your sign-in ran out. Sign in again to carry on where you were."
              : "The day's sales, collections and stock, in one book."}
        </p>
        {/* A white page with the ledger's double rule across its head: the one device of the book this
            page carries. */}
        <Form
          error={error}
          onSubmit={submit}
          className="rounded-lg border border-rule bg-page p-5 before:block before:border-t-[3px] before:border-double before:border-ink"
        >
          <Field label="Company" name="tenant" hint="The short name your administrator gave you." required>
            <TextInput
              ref={first}
              name="tenant"
              defaultValue={company}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="organization"
            />
          </Field>
          <Field label="Email" name="email" required>
            <TextInput ref={second} name="email" type="email" autoComplete="username" />
          </Field>
          <Field label="Password" name="password" required>
            <PasswordInput name="password" autoComplete="current-password" />
          </Field>
          <FormActions>
            <Button type="submit" variant="primary" loading={busy} className="w-full">
              Sign in
            </Button>
          </FormActions>
        </Form>
        <p className="mt-4 text-sm text-ink-2">
          Forgotten your password? Ask your company's administrator to set a new one.
        </p>
      </main>
    </div>
  );
}
