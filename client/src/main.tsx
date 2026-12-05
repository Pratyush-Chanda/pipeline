import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./index.css";
import { getRuntimeApiOrigin, getTrpcUrl, isGitHubPagesBuild } from "./lib/apiOrigin";
import { directFallbackLink } from "./lib/directFallbackLink";
import { trpc } from "./lib/trpc";

const queryClient = new QueryClient();
const trpcUrl = getTrpcUrl(getRuntimeApiOrigin(), isGitHubPagesBuild);

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    console.error("[API Query Error]", event.query.state.error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    console.error("[API Mutation Error]", event.mutation.state.error);
  }
});

const trpcClient = trpc.createClient({
  links: [directFallbackLink({ url: trpcUrl })],
});

createRoot(document.getElementById("root")!).render(
  <trpc.Provider client={trpcClient} queryClient={queryClient}>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </trpc.Provider>
);
