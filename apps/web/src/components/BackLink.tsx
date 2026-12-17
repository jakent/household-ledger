import { useCanGoBack, useNavigate, useRouter } from "@tanstack/react-router";

/** Goes back to wherever the Person came from; `fallback` (Activity) when the page was opened directly. */
export function BackLink({ fallback = "/activity" }: { fallback?: "/activity" | "/schedules" }) {
  const router = useRouter();
  const navigate = useNavigate();
  const canGoBack = useCanGoBack();
  return (
    <p>
      <button type="button" className="link back" onClick={() => (canGoBack ? router.history.back() : navigate({ to: fallback }))}>← Back</button>
    </p>
  );
}
