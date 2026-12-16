// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LoginForm } from "@/components/LoginForm";
import { RegisterForm } from "@/components/RegisterForm";
import ForgotPasswordPage from "@/app/forgot-password/page";
import ResetPasswordPage from "@/app/reset-password/page";
import VerifyEmailPage from "@/app/verify-email/page";
import { AccountCredentials } from "@/app/profile/components/account-credentials";
import { ProfileCard } from "@/app/profile/components/profile-card";

import { AuthProvider, useAuth } from "@/hooks/use-auth";
import ConsentPage from "@/app/auth/mcp/consent/page";
import { afterLoginPath, consentPath } from "@/lib/mcp/auth-return";
import { pendingShareToken, resumeSharePath, saveShareContinuation, shareAuthQuery } from "@/lib/share-continuation";

vi.mock("@/lib/mcp/auth-consent", () => ({ loadConsent: async () => ({ state: "signedOut" }) }));

const { push, replace } = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
  useRouter: () => ({ push, replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

let container: HTMLDivElement;
let root: Root;
const transport = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", transport);
  vi.resetAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  sessionStorage.clear();
  history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});

const providerUser = { $id: "reader", name: "Original name", email: "reader@example.test" };
const signedIn = { authenticated: true, user: providerUser, profile: { displayName: "Lee Rivera" } };

function SessionDetails() {
  const { user, displayName } = useAuth();
  return <output>{JSON.stringify({ user, displayName })}</output>;
}

async function renderWithSession(children: ReactNode, session: object = { authenticated: false }) {
  transport.mockResolvedValueOnce(Response.json(session));
  await act(async () => root.render(
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>{children}<SessionDetails /></AuthProvider>
    </QueryClientProvider>,
  ));
}

function expectSignedInName() {
  expect(JSON.parse(container.querySelector("output")!.textContent!))
    .toEqual({ user: providerUser, displayName: "Lee Rivera" });
}

const consentParams = {
  client_id: "preview-client",
  redirect_uri: "https://client.example/callback?a=1&b=2",
  state: "abc+123/=",
  resource: "https://parrot.example/api/mcp",
};
const consentRequest = `${consentPath}?${new URLSearchParams(consentParams)}`;

async function followColdConsentLink(params: Record<string, string | string[]> = consentParams) {
  const page = await ConsentPage({ searchParams: Promise.resolve(params) });
  const html = new DOMParser().parseFromString(renderToStaticMarkup(page), "text/html");
  const href = html.querySelector("a")!.getAttribute("href")!;
  expect(new URL(href, location.origin).pathname).toBe("/login");
  // A browser can follow the server-rendered href before React attaches any handlers.
  history.replaceState(null, "", href);
}

function setField(name: string, value: string) {
  const field = container.querySelector<HTMLInputElement>(`input[name="${name}"], input[id="${name}"]`)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(values: Record<string, string>) {
  await act(async () => {
    for (const [name, value] of Object.entries(values)) setField(name, value);
  });
  const form = container.querySelector("form")!;
  expect(form.checkValidity()).toBe(true);
  await act(async () => form.requestSubmit());
}

it.each(["missing", "expired"])("points an unverified reader to Profile for a %s verification link", async (reason) => {
  history.replaceState(null, "", reason === "expired" ? "/verify-email?userId=reader&secret=fixture" : "/verify-email");
  await renderWithSession(<VerifyEmailPage />, { ...signedIn, user: { ...providerUser, emailVerification: false } });
  if (reason === "expired") {
    transport.mockResolvedValueOnce(Response.json({ error: "The link is no longer valid." }, { status: 400 }));
    await submit({});
  }
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("This verification link is invalid or has expired.");
  expect(container.querySelector('a[href="/profile"]')?.textContent).toBe("Request a new link in Profile");
  expect(container.querySelector("form")).toBeNull();
  expect(transport.mock.calls.filter(([url]) => url === "/api/auth/verification")).toHaveLength(reason === "expired" ? 1 : 0);
});

it("keeps verification available after an outage and confirms success after retry", async () => {
  history.replaceState(null, "", "/verify-email?userId=reader&secret=fixture");
  await renderWithSession(<VerifyEmailPage />);
  transport.mockResolvedValueOnce(Response.json({ error: "Try again later." }, { status: 503 }));
  await submit({});
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Try again later.");
  transport.mockResolvedValueOnce(Response.json({ message: "Verified." })).mockResolvedValueOnce(Response.json(signedIn));
  await submit({});
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Your email has been verified.");
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.querySelector('a[href="/profile"]')?.textContent).toBe("Go to Profile");
});

it("registers with exactly the five labeled identity and credential fields", async () => {
  await followColdConsentLink({ grant_id: "fixture" });
  await renderWithSession(<LoginForm />);
  const signUp = container.querySelector('a[href^="/register"]')!;
  expect(new URL(signUp.getAttribute("href")!, location.origin).searchParams.get("mcpConsent")).toBe("grant_id=fixture");
  history.replaceState(null, "", signUp.getAttribute("href")!);
  await act(async () => root.render(null));
  await renderWithSession(<RegisterForm />);
  const inputs = Array.from(container.querySelectorAll("input"));
  expect(inputs.map((input) => input.labels?.[0].textContent)).toEqual([
    "Username", "First name", "Last name", "Email", "Password",
  ]);
  expect(inputs.every((input) => input.required)).toBe(true);
  expect(container.textContent).toContain("Sign up with Google");

  const fields = {
    username: "New_Reader", firstName: "Lee", lastName: "Rivera",
    email: "reader@example.test", password: "test-password",
  };
  transport.mockResolvedValueOnce(Response.json({ ...signedIn, verificationEmailSent: true }));
  await submit(fields);
  expect(transport).toHaveBeenCalledWith("/api/auth/register", expect.objectContaining({
    method: "POST", body: JSON.stringify(fields),
  }));
  expect(container.textContent).toContain("Your account is ready");
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Check reader@example.test");
  expect(transport.mock.calls.some(([url]) => url === "/api/auth/verification")).toBe(false);
  expect(push).not.toHaveBeenCalled();
  transport.mockResolvedValueOnce(Response.json({ message: "Verification email sent. Check your inbox.", verificationEmailSent: true }));
  const buttons = Array.from(container.querySelectorAll("button"));
  await act(async () => buttons.find((button) => button.textContent === "Resend verification email")!.click());
  expect(transport).toHaveBeenLastCalledWith("/api/auth/verification", { method: "POST" });
  expect(container.querySelector('[role="status"]')?.textContent).toContain("Verification email sent");
  await act(async () => buttons.find((button) => button.textContent === "Continue to Parrot")!.click());
  expect(push).toHaveBeenCalledWith(consentPath + "?grant_id=fixture");
  expectSignedInName();
});

it("keeps signup usable after mail fails and offers the first send", async () => {
  await renderWithSession(<RegisterForm />);
  transport.mockResolvedValueOnce(Response.json({ ...signedIn, verificationEmailSent: false }));
  await submit({
    username: "new_reader", firstName: "Lee", lastName: "Rivera",
    email: providerUser.email, password: "test-password",
  });
  expect(container.textContent).toContain("We couldn’t send a verification link");
  const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text);
  expect(button("Resend verification email")).toBeUndefined();
  transport.mockResolvedValueOnce(Response.json({ message: "Verification email sent.", verificationEmailSent: true }));
  await act(async () => button("Send verification email")!.click());
  expect(button("Resend verification email")).toBeDefined();
  await act(async () => button("Continue to Parrot")!.click());
  expect(push).toHaveBeenCalledWith("/");
});

it.each([["New_Reader", consentRequest], ["reader@example.test", "/"]])("signs in %s and returns to %s", async (identifier, destination) => {
  if (destination === consentRequest) await followColdConsentLink();
  await renderWithSession(<LoginForm />);
  expect(Array.from(container.querySelectorAll("label"), (label) => label.textContent))
    .toEqual(["Email or username", "Password"]);
  expect(container.textContent).toContain("Continue with Google");
  const credentials = { identifier, password: "test-password" };
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await submit(credentials);
  expect(transport).toHaveBeenCalledWith("/api/auth/login", expect.objectContaining({
    method: "POST", body: JSON.stringify(credentials),
  }));
  expect(push).toHaveBeenCalledWith(destination);
  expectSignedInName();
});

it("remembers the cold consent request across the Google round trip and consumes it once", async () => {
  await followColdConsentLink();
  await renderWithSession(<LoginForm />);
  history.replaceState(null, "", "/auth/complete");
  expect(afterLoginPath()).toBe(consentRequest);
  expect(afterLoginPath()).toBe("/");
});

it("returns to previous answers after login even without tab storage", async () => {
  history.replaceState(null, "", "/login?continue=answers");
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Unavailable"); });
  try {
    await renderWithSession(<LoginForm />);
    expect(container.textContent).toContain("Your Previous Questions");
    transport.mockResolvedValueOnce(Response.json(signedIn));
    await submit({ identifier: "reader", password: "test-password" });
    expect(replace).toHaveBeenCalledWith("/profile#previous-questions");
  } finally {
    blocked.mockRestore();
  }
});

it("remembers the answers destination once across Google sign-in and cancels it for an ordinary login", async () => {
  history.replaceState(null, "", "/login?continue=answers");
  await renderWithSession(<LoginForm />);
  history.replaceState(null, "", "/auth/complete");
  expect(afterLoginPath()).toBe("/profile#previous-questions");
  expect(afterLoginPath()).toBe("/");

  history.replaceState(null, "", "/login?continue=answers");
  await renderWithSession(<LoginForm />);
  history.replaceState(null, "", "/login");
  await renderWithSession(<LoginForm />);
  expect(afterLoginPath()).toBe("/");
});

it.each(["forgot-password", "register"])("keeps the archive destination through %s and back to login", async page => {
  history.replaceState(null, "", "/login?continue=answers");
  await renderWithSession(<LoginForm />);
  const next = container.querySelector(`a[href^="/${page}"]`)!.getAttribute("href")!;
  expect(next).toBe(`/${page}?continue=answers`);
  history.replaceState(null, "", next);
  if (page === "register") await renderWithSession(<RegisterForm />);
  else {
    const forgot = await ForgotPasswordPage({ searchParams: Promise.resolve({ continue: "answers" }) });
    await act(async () => root.render(forgot));
  }
  const login = container.querySelector('a[href^="/login"]')!.getAttribute("href")!;
  expect(login).toBe("/login?continue=answers");
  history.replaceState(null, "", login);
  await renderWithSession(<LoginForm />);
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await submit({ identifier: "reader", password: "test-password" });
  expect(replace).toHaveBeenCalledWith("/profile#previous-questions");
});

it("carries the share return through registration, login and the OAuth callback without a token in any auth link", async () => {
  const token = "A".repeat(43);
  saveShareContinuation(token);
  history.replaceState(null, "", "/register" + shareAuthQuery);
  await renderWithSession(<RegisterForm />);
  const login = container.querySelector<HTMLAnchorElement>('a[href^="/login"]')!;
  expect(login.getAttribute("href")).toBe("/login" + shareAuthQuery);
  history.replaceState(null, "", login.getAttribute("href")!);
  await act(async () => root.render(null));
  await renderWithSession(<LoginForm />);
  expect(container.querySelector('a[href^="/register"]')?.getAttribute("href")).toBe("/register" + shareAuthQuery);
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await submit({ identifier: providerUser.email, password: "test-password" });
  expect(push).toHaveBeenCalledWith(resumeSharePath);
  // Google sign-in returns to this page without the original form query.
  history.replaceState(null, "", "/auth/complete");
  expect(afterLoginPath()).toBe(resumeSharePath);
  expect(pendingShareToken()).toBe(token);
});

it("does not resume an abandoned share when a separate login starts in the same tab", async () => {
  saveShareContinuation("A".repeat(43));
  history.replaceState(null, "", "/login");
  await renderWithSession(<LoginForm />);
  expect(pendingShareToken()).toBeNull();
  expect(afterLoginPath()).toBe("/");
});

it("preserves a shared conversation when the reader returns from the recovery form to sign in", async () => {
  const token = "A".repeat(43);
  saveShareContinuation(token);
  history.replaceState(null, "", "/login" + shareAuthQuery);
  await renderWithSession(<LoginForm />);
  const forgotHref = container.querySelector('a[href^="/forgot-password"]')!.getAttribute("href")!;
  expect(forgotHref).toBe("/forgot-password" + shareAuthQuery);
  history.replaceState(null, "", forgotHref);
  const page = await ForgotPasswordPage({ searchParams: Promise.resolve(Object.fromEntries(new URLSearchParams(location.search))) });
  await act(async () => root.render(page));
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await submit({ email: providerUser.email });
  expect(transport).toHaveBeenLastCalledWith("/api/auth/password/recovery", expect.objectContaining({
    body: JSON.stringify({ email: providerUser.email }),
  }));
  expect(container.querySelector('[role="status"]')?.textContent).toContain("return here to sign in");
  const loginHref = container.querySelector('a[href^="/login"]')!.getAttribute("href")!;
  expect(loginHref).toBe("/login" + shareAuthQuery);
  history.replaceState(null, "", loginHref);
  await renderWithSession(<LoginForm />);
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await submit({ identifier: providerUser.email, password: "new-password" });
  expect(push).toHaveBeenCalledWith(resumeSharePath);
  expect(pendingShareToken()).toBe(token);
});

it.each(["original", "independent", "archive"])("resets a password from the email link in an %s tab", async tab => {
  const originalTab = tab === "original";
  if (originalTab) saveShareContinuation("A".repeat(43));
  if (tab === "archive") {
    history.replaceState(null, "", "/login?continue=answers");
    await renderWithSession(<LoginForm />);
  }
  history.replaceState(null, "", "/reset-password?userId=reader&secret=reset-credential");
  await act(async () => root.render(<ResetPasswordPage />));
  const marker = originalTab ? shareAuthQuery : tab === "archive" ? "?continue=answers" : "";
  expect(container.querySelector("a")?.getAttribute("href")).toBe("/forgot-password" + marker);
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  vi.useFakeTimers();
  try {
    await submit({ password: "new-password", "confirm-password": "new-password" });
    expect(transport).toHaveBeenLastCalledWith("/api/auth/password/reset", expect.objectContaining({
      body: JSON.stringify({ userId: "reader", secret: "reset-credential", password: "new-password" }),
    }));
    await act(async () => vi.advanceTimersByTime(1200));
  } finally {
    vi.useRealTimers();
  }
  expect(replace).toHaveBeenCalledWith("/login" + marker);
  history.replaceState(null, "", replace.mock.calls[0][0]);
  await renderWithSession(<LoginForm />);
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await submit({ identifier: providerUser.email, password: "new-password" });
  if (tab === "archive") expect(replace).toHaveBeenLastCalledWith("/profile#previous-questions");
  else expect(push).toHaveBeenCalledWith(originalTab ? resumeSharePath : "/");
});

it("distinguishes a failed identity lookup from a confirmed guest before restoring drafts", async () => {
  function Identity() {
    const { user, loading, identityUnavailable, refresh } = useAuth();
    return <button onClick={() => void refresh()}>
      {loading ? "Loading" : identityUnavailable ? "Unavailable" : user?.$id ?? "Guest"}
    </button>;
  }
  transport.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}>
    <AuthProvider><Identity /></AuthProvider>
  </QueryClientProvider>));
  const button = container.querySelector("button")!;
  expect(button.textContent).toBe("Unavailable");
  transport.mockResolvedValueOnce(Response.json({ authenticated: false }));
  await act(async () => button.click());
  expect(button.textContent).toBe("Guest");
  transport.mockResolvedValueOnce(Response.json({}));
  await act(async () => button.click());
  expect(button.textContent).toBe("Unavailable");
  transport.mockResolvedValueOnce(Response.json({ authenticated: false, user: providerUser }));
  await act(async () => button.click());
  expect(button.textContent).toBe("Unavailable");
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await act(async () => button.click());
  expect(button.textContent).toBe(providerUser.$id);
});

it("ignores an older session refresh that finishes after a credential or profile update", async () => {
  function Actions() {
    const { refresh, updateCredentials, updateProfile } = useAuth();
    return <>
      <button onClick={() => void refresh()}>Refresh</button>
      <button onClick={() => {
        updateCredentials(providerUser.$id, { account: { email: "new@example.test", emailVerification: true, passwordUpdate: "" } });
        updateProfile(providerUser.$id, { displayName: "Edited Name" });
      }}>Apply changes</button>
    </>;
  }
  await renderWithSession(<Actions />, signedIn);
  let finish!: (response: Response) => void;
  transport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const buttons = container.querySelectorAll("button");
  await act(async () => buttons[0].click());
  await act(async () => buttons[1].click());
  await act(async () => finish(Response.json(signedIn)));
  expect(JSON.parse(container.querySelector("output")!.textContent!)).toMatchObject({
    user: { email: "new@example.test", emailVerification: true }, displayName: "Edited Name",
  });
});

it("keeps a successful sign-in when a previous guest session read finishes later", async () => {
  let finish!: (response: Response) => void;
  transport.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await act(async () => root.render(<QueryClientProvider client={new QueryClient()}>
    <AuthProvider><LoginForm /><SessionDetails /></AuthProvider>
  </QueryClientProvider>));
  transport.mockResolvedValueOnce(Response.json(signedIn));
  await submit({ identifier: providerUser.email, password: "test-password" });
  await act(async () => finish(Response.json({ authenticated: false })));
  expectSignedInName();
});

it("restores the saved display name and provider identity from /api/auth/me", async () => {
  await renderWithSession(null, signedIn);
  expect(transport).toHaveBeenCalledWith("/api/auth/me", expect.objectContaining({ method: "GET" }));
  expectSignedInName();
});

it("lets a legacy user retry a handle claim without entering or overwriting their names", async () => {
  const onUpdate = vi.fn().mockResolvedValue(undefined);
  await act(async () => root.render(
    <ProfileCard profile={{ username: null, firstName: null, lastName: null }}
      name="Lee van der Meer" labels={[]} onUpdate={onUpdate} onLogout={vi.fn()} />,
  ));
  expect(container.textContent).toContain("Lee van der Meer");
  await act(async () => container.querySelector("button")!.click());
  expect(container.querySelector<HTMLInputElement>("#firstName")!.value).toBe("");
  expect(container.querySelector<HTMLInputElement>("#lastName")!.value).toBe("");
  transport.mockResolvedValueOnce(Response.json({ error: "Username unavailable." }, { status: 409 }));
  await submit({ username: "taken" });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Username unavailable.");
  expect(onUpdate).not.toHaveBeenCalled();

  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await submit({ username: "Reader_22" });
  expect(transport).toHaveBeenLastCalledWith("/api/user-profile", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ username: "Reader_22" }),
  }));
  expect(onUpdate).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Profile saved.");
});

it("edits a saved name independently of the other name and username", async () => {
  const onUpdate = vi.fn().mockResolvedValue(undefined);
  await act(async () => root.render(
    <ProfileCard profile={{ username: "reader", firstName: "Lee", lastName: "Rivera" }}
      name="Lee Rivera" labels={[]} onUpdate={onUpdate} onLogout={vi.fn()} />,
  ));
  await act(async () => container.querySelector("button")!.click());
  expect(container.querySelector<HTMLInputElement>("#username")!.value).toBe("reader");
  expect(container.querySelector<HTMLInputElement>("#lastName")!.value).toBe("Rivera");
  transport.mockResolvedValueOnce(Response.json({ success: true }));
  await submit({ firstName: "Leigh" });
  expect(transport).toHaveBeenCalledWith("/api/user-profile", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ firstName: "Leigh" }),
  }));
  expect(onUpdate).toHaveBeenCalledOnce();
});

it("sets a first password, then requires that password to change the email and shows the new verification status", async () => {
  const account = { ...providerUser, emailVerification: true, passwordUpdate: "" };
  await renderWithSession(<AccountCredentials />, { ...signedIn, user: account });
  const button = (text: string) => Array.from(container.querySelectorAll("button")).find(item => item.textContent === text)!;
  expect(container.textContent).toContain("Email verified");
  expect(button("Change email")).toBeUndefined();
  await act(async () => button("Set password").click());
  expect(container.querySelector("input[name=currentPassword]")).toBeNull();

  const withPassword = { ...account, passwordUpdate: "2026-11-26T00:00:00.000Z" };
  transport.mockResolvedValueOnce(Response.json({ account: withPassword, message: "Password set." }));
  await submit({ password: "synthetic-password" });
  expect(transport).toHaveBeenLastCalledWith("/api/auth/account", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ field: "password", password: "synthetic-password" }),
  }));

  await act(async () => button("Change email").click());
  const changes = { email: "new@example.test", currentPassword: "synthetic-password" };
  expect(container.querySelector<HTMLInputElement>("input[name=currentPassword]")?.required).toBe(true);
  transport.mockResolvedValueOnce(Response.json({
    account: { ...withPassword, email: changes.email, emailVerification: false },
    message: "Email changed.", verificationEmailSent: false,
  }));
  await submit(changes);
  expect(transport).toHaveBeenLastCalledWith("/api/auth/account", expect.objectContaining({
    method: "PATCH", body: JSON.stringify({ field: "email", ...changes }),
  }));
  expect(container.textContent).toContain(changes.email);
  expect(container.textContent).toContain("Email unverified");
  expect(button("Resend verification email")).toBeUndefined();
  transport.mockResolvedValueOnce(Response.json({ message: "Verification email sent.", verificationEmailSent: true }));
  await act(async () => button("Send verification email").click());
  expect(transport).toHaveBeenLastCalledWith("/api/auth/verification", { method: "POST" });
  expect(container.querySelector('[role="status"]')?.textContent).toBe("Verification email sent.");
  expect(button("Resend verification email")).toBeDefined();
});
