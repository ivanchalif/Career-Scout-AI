import { useEffect, useRef, lazy, Suspense } from "react";
import { ClerkProvider, SignIn, SignUp, Show, useClerk, useAuth } from "@clerk/react";
import { shadcn } from "@clerk/themes";
import { Switch, Route, Redirect, useLocation, Router as WouterRouter } from "wouter";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { DismissalDialogProvider } from "@/components/dismissal-dialog-provider";
import { ThemeProvider, useTheme, type Theme } from "@/lib/theme";
import LandingPage from "@/pages/landing";
const DashboardPage = lazy(() => import("@/pages/dashboard"));
const PostingDetailPage = lazy(() => import("@/pages/posting-detail"));
const ProfilePage = lazy(() => import("@/pages/profile"));
const InboxPage = lazy(() => import("@/pages/inbox"));
const MetricsPage = lazy(() => import("@/pages/metrics"));
const FilteredPage = lazy(() => import("@/pages/filtered"));
const OnboardingPage = lazy(() => import("@/pages/onboarding"));
import NotFound from "@/pages/not-found";
import { setAuthTokenGetter } from "@workspace/api-client-react";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: 1, staleTime: 30_000 },
  },
});

const clerkPubKey = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string;
const clerkProxyUrl = (import.meta.env.VITE_CLERK_PROXY_URL as string) || undefined;
const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");

if (!clerkPubKey) {
  throw new Error("Missing VITE_CLERK_PUBLISHABLE_KEY");
}

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || "/"
    : path;
}

function buildClerkAppearance(theme: Theme) {
  const isDark = theme === "dark";
  return {
    theme: shadcn,
    cssLayerName: "clerk",
    options: {
      logoPlacement: "inside" as const,
      logoLinkUrl: basePath || "/",
      logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
    },
    variables: isDark
      ? {
          colorPrimary: "#6366f1",
          colorForeground: "#e2e8f0",
          colorMutedForeground: "#64748b",
          colorDanger: "#ef4444",
          colorBackground: "#0f172a",
          colorInput: "#1e2a3a",
          colorInputForeground: "#e2e8f0",
          colorNeutral: "#334155",
          fontFamily: "Inter, sans-serif",
          borderRadius: "0.5rem",
        }
      : {
          colorPrimary: "#4f46e5",
          colorForeground: "#0f172a",
          colorMutedForeground: "#64748b",
          colorDanger: "#dc2626",
          colorBackground: "#ffffff",
          colorInput: "#f8fafc",
          colorInputForeground: "#0f172a",
          colorNeutral: "#cbd5e1",
          fontFamily: "Inter, sans-serif",
          borderRadius: "0.5rem",
        },
    elements: {
      rootBox: "w-full",
      cardBox: isDark
        ? "bg-[#0f1929] rounded-2xl w-[440px] max-w-full overflow-hidden border border-[#1e2a3a] shadow-2xl"
        : "bg-card rounded-2xl w-[440px] max-w-full overflow-hidden border border-border shadow-xl",
      card: "!shadow-none !border-0 !bg-transparent !rounded-none",
      footer: "!shadow-none !border-0 !bg-transparent !rounded-none",
      headerTitle: isDark ? "text-white font-semibold text-xl" : "text-foreground font-semibold text-xl",
      headerSubtitle: isDark ? "text-slate-400" : "text-muted-foreground",
      socialButtonsBlockButtonText: isDark ? "text-slate-200" : "text-foreground",
      formFieldLabel: isDark ? "text-slate-300 text-sm" : "text-foreground text-sm",
      footerActionLink: isDark ? "text-indigo-400 hover:text-indigo-300" : "text-indigo-600 hover:text-indigo-500",
      footerActionText: isDark ? "text-slate-400" : "text-muted-foreground",
      dividerText: isDark ? "text-slate-500" : "text-muted-foreground",
      identityPreviewEditButton: isDark ? "text-indigo-400" : "text-indigo-600",
      formFieldSuccessText: isDark ? "text-emerald-400" : "text-emerald-600",
      alertText: isDark ? "text-red-400" : "text-red-600",
      logoBox: "h-10",
      logoImage: "h-8 w-8",
      socialButtonsBlockButton: isDark
        ? "border-[#1e2a3a] bg-[#1a2744] hover:bg-[#1e2f55] text-slate-200"
        : "border-border bg-secondary hover:bg-muted text-foreground",
      formButtonPrimary: "bg-indigo-600 hover:bg-indigo-500 text-white",
      formFieldInput: isDark
        ? "bg-[#1e2a3a] border-[#334155] text-slate-100"
        : "bg-background border-input text-foreground",
      footerAction: "bg-transparent",
      dividerLine: isDark ? "bg-[#1e2a3a]" : "bg-border",
      alert: isDark ? "bg-red-950/40 border-red-800" : "bg-red-50 border-red-200",
      otpCodeFieldInput: isDark
        ? "bg-[#1e2a3a] border-[#334155] text-slate-100"
        : "bg-background border-input text-foreground",
      formFieldRow: "",
      main: "",
    },
  };
}

function SignInPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignIn
        routing="path"
        path={`${basePath}/sign-in`}
        signUpUrl={`${basePath}/sign-up`}
      />
    </div>
  );
}

function SignUpPage() {
  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-background px-4">
      <SignUp
        routing="path"
        path={`${basePath}/sign-up`}
        signInUrl={`${basePath}/sign-in`}
      />
    </div>
  );
}

/**
 * Wires Clerk's getToken into the shared API fetch client so every
 * React-Query hook automatically sends an Authorization: Bearer header.
 * Must be rendered inside <ClerkProvider>.
 */
function ApiAuthBridge() {
  const { getToken } = useAuth();

  useEffect(() => {
    setAuthTokenGetter(getToken);
    return () => setAuthTokenGetter(null);
  }, [getToken]);

  return null;
}

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) {
        qc.clear();
      }
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, qc]);

  return null;
}

function HomeRoute() {
  return (
    <>
      <Show when="signed-in">
        <Redirect to="/dashboard" />
      </Show>
      <Show when="signed-out">
        <LandingPage />
      </Show>
    </>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  return (
    <>
      <Show when="signed-in">{children}</Show>
      <Show when="signed-out">
        <Redirect to="/" />
      </Show>
    </>
  );
}

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  const { theme } = useTheme();
  const clerkAppearance = buildClerkAppearance(theme);

  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      signInFallbackRedirectUrl={`${basePath}/dashboard`}
      signUpFallbackRedirectUrl={`${basePath}/profile`}
      localization={{
        signIn: {
          start: {
            title: "Welcome back to Career Scout",
            subtitle: "Sign in to view your job matches",
          },
        },
        signUp: {
          start: {
            title: "Join Career Scout",
            subtitle: "Monitor and score job opportunities with AI",
          },
        },
      }}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ApiAuthBridge />
        <ClerkQueryClientCacheInvalidator />
        <DismissalDialogProvider>
        <Suspense fallback={<div className="p-6 text-muted-foreground" role="status">Loading page…</div>}>
        <Switch>
          <Route path="/" component={HomeRoute} />
          <Route path="/sign-in/*?" component={SignInPage} />
          <Route path="/sign-up/*?" component={SignUpPage} />
          <Route path="/dashboard">
            <ProtectedRoute>
              <DashboardPage />
            </ProtectedRoute>
          </Route>
          <Route path="/postings/:id">
            {(params) => (
              <ProtectedRoute>
                <PostingDetailPage id={Number(params.id)} />
              </ProtectedRoute>
            )}
          </Route>
          <Route path="/profile">
            <ProtectedRoute>
              <ProfilePage />
            </ProtectedRoute>
          </Route>
          <Route path="/inbox">
            <ProtectedRoute>
              <InboxPage />
            </ProtectedRoute>
          </Route>
          <Route path="/metrics">
            <ProtectedRoute>
              <MetricsPage />
            </ProtectedRoute>
          </Route>
          <Route path="/filtered">
            <ProtectedRoute>
              <FilteredPage />
            </ProtectedRoute>
          </Route>
          <Route path="/onboarding">
            <ProtectedRoute>
              <OnboardingPage />
            </ProtectedRoute>
          </Route>
          <Route component={NotFound} />
        </Switch>
        </Suspense>
        </DismissalDialogProvider>
        <Toaster />
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <ThemeProvider>
      <WouterRouter base={basePath}>
        <ClerkProviderWithRoutes />
      </WouterRouter>
    </ThemeProvider>
  );
}

export default App;
